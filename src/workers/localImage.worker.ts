/// <reference lib="WebWorker" />
import {
  detectCapabilities,
  generateImage,
  listBackends,
  listSupportedModels,
  loadModel,
  purgeAllCaches,
  purgeModelCache,
  unloadModel,
  type GenerateParams,
  type LoadOptions,
  type ModelId,
} from 'web-txt2img';
import {
  DownloadSessionTracker,
  extractAssetLabel,
  getRequiredModelAssets,
} from '../lib/downloadProgress';

const CHUNK_DB_NAME = 'ababel-hf-chunk-cache';
const CHUNK_DB_VERSION = 1;
const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks for smooth progress & fast resume
const MAX_GLOBAL_CHUNK_CONCURRENCY = 6;
const CHUNK_STALL_TIMEOUT_MS = 25_000;
const MAX_CHUNK_RETRIES = 4;

const originalFetch = self.fetch.bind(self);

interface WorkerJob {
  id: string;
  controller: AbortController;
  params: GenerateParams & { model?: ModelId };
}

interface ChunkMeta {
  totalBytes: number;
  chunkSize: number;
  numChunks: number;
  updatedAt: number;
}

let currentJob: WorkerJob | null = null;
let loadedModel: ModelId | null = null;
let loadInFlight = false;
let activeLoadId: string | null = null;
let activeLoadAbort: AbortController | null = null;
let activeTracker: DownloadSessionTracker | null = null;
let lastProgressPostMs = 0;

// Persistent worker-lifetime IndexedDB connection so concurrent reads/writes/aborts
// never hit "Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing."
let chunkDbPromise: Promise<IDBDatabase> | null = null;

// Deduplicate concurrent fetches for the exact same file URL
interface PreparedChunkDownload {
  totalBytes: number;
  memoryChunks: Map<number, ArrayBuffer>;
}
const inFlightFileDownloads = new Map<string, Promise<PreparedChunkDownload>>();

// Global concurrency semaphore so parallel ONNX files don't open dozens of connections
let activeChunkSlots = 0;
const slotWaiters: Array<() => void> = [];

async function acquireChunkSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw new DOMException('Download cancelled.', 'AbortError');
  }
  if (activeChunkSlots < MAX_GLOBAL_CHUNK_CONCURRENCY) {
    activeChunkSlots++;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      const idx = slotWaiters.indexOf(grant);
      if (idx >= 0) slotWaiters.splice(idx, 1);
      reject(new DOMException('Download cancelled.', 'AbortError'));
    };
    const grant = () => {
      signal?.removeEventListener('abort', onAbort);
      activeChunkSlots++;
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    slotWaiters.push(grant);
  });
}

function releaseChunkSlot(): void {
  activeChunkSlots = Math.max(0, activeChunkSlots - 1);
  const next = slotWaiters.shift();
  if (next) {
    next();
  }
}

function post(msg: unknown) {
  self.postMessage(msg);
}

function emitTrackerProgress(force = false) {
  if (!activeLoadId || !activeTracker) return;
  const now = Date.now();
  if (!force && now - lastProgressPostMs < 180) return;
  lastProgressPostMs = now;
  const snapshot = activeTracker.getSnapshot(now);
  post({
    id: activeLoadId,
    type: 'progress',
    event: snapshot,
  });
}

function isDbClosingError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? `${err.name}: ${err.message}`
      : typeof err === 'string'
        ? err
        : String(err || '');
  return /InvalidStateError|closing|closed/i.test(msg);
}

function getChunkDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this browser context.'));
  }
  if (chunkDbPromise) {
    return chunkDbPromise;
  }

  chunkDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(CHUNK_DB_NAME, CHUNK_DB_VERSION);
    } catch (err) {
      chunkDbPromise = null;
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('chunks')) {
        db.createObjectStore('chunks');
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta');
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        chunkDbPromise = null;
      };
      db.onversionchange = () => {
        chunkDbPromise = null;
        try {
          db.close();
        } catch {
          // Ignore close errors
        }
      };
      resolve(db);
    };

    req.onerror = () => {
      chunkDbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB cache.'));
    };

    req.onblocked = () => {
      chunkDbPromise = null;
      reject(new Error('IndexedDB cache is blocked by another open tab.'));
    };
  });

  return chunkDbPromise;
}

async function runIdbTx<T>(
  storeNames: string | string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction) => Promise<T>
): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const db = await getChunkDb();
    try {
      const tx = db.transaction(storeNames, mode);
      return await executor(tx);
    } catch (err) {
      if (attempt === 0 && isDbClosingError(err)) {
        chunkDbPromise = null;
        continue;
      }
      throw err;
    }
  }
  throw new Error('Failed to execute IndexedDB transaction.');
}

function wrapRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed.'));
  });
}

function waitForTxComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

async function idbGet<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  return runIdbTx(store, 'readonly', (tx) => wrapRequest<T | undefined>(tx.objectStore(store).get(key)));
}

async function idbPut(store: string, key: IDBValidKey, value: unknown): Promise<void> {
  return runIdbTx(store, 'readwrite', async (tx) => {
    const done = waitForTxComplete(tx);
    tx.objectStore(store).put(value, key);
    await done;
  });
}

async function idbGetChunkKeysForUrl(url: string, maxIdx: number): Promise<Set<number>> {
  return runIdbTx('chunks', 'readonly', async (tx) => {
    const keys = await wrapRequest(
      tx.objectStore('chunks').getAllKeys(IDBKeyRange.bound([url, 0], [url, maxIdx]))
    );
    const set = new Set<number>();
    for (const k of keys || []) {
      if (Array.isArray(k) && typeof k[1] === 'number') {
        set.add(k[1]);
      }
    }
    return set;
  });
}

async function idbResetUrlWithMeta(url: string, meta: ChunkMeta): Promise<void> {
  return runIdbTx(['chunks', 'meta'], 'readwrite', async (tx) => {
    const done = waitForTxComplete(tx);
    tx.objectStore('chunks').delete(IDBKeyRange.bound([url, 0], [url, Number.MAX_SAFE_INTEGER]));
    tx.objectStore('meta').put(meta, url);
    await done;
  });
}

async function clearAllChunkDb(): Promise<void> {
  try {
    await runIdbTx(['chunks', 'meta'], 'readwrite', async (tx) => {
      const done = waitForTxComplete(tx);
      tx.objectStore('chunks').clear();
      tx.objectStore('meta').clear();
      await done;
    });
  } catch {
    // Ignore IndexedDB cleanup errors
  }
}

async function detectWebGpuFp16(): Promise<boolean> {
  try {
    const gpu = (
      navigator as unknown as {
        gpu?: { requestAdapter?: () => Promise<{ features?: Set<string> } | null> };
      }
    ).gpu;
    const adapter = await gpu?.requestAdapter?.();
    return Boolean(adapter?.features?.has?.('shader-f16'));
  } catch {
    return false;
  }
}

async function checkBrowserCacheComplete(
  cacheName: string,
  url: string,
  expectedTotalBytes?: number
): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(url);
    if (!cached) return false;
    const cl = Number(cached.headers.get('content-length') || '0');
    if (expectedTotalBytes && expectedTotalBytes > 0) {
      if (cl > 0) return cl === expectedTotalBytes;
      const blob = await cached.clone().blob();
      return blob.size === expectedTotalBytes;
    }
    return cl > 0;
  } catch {
    return false;
  }
}

async function inspectUrlIdbProgress(
  url: string,
  totalBytes: number
): Promise<{ verifiedCachedBytes: number; complete: boolean }> {
  const numChunks = Math.ceil(totalBytes / CHUNK_SIZE);
  const meta = await idbGet<ChunkMeta>('meta', url);
  if (
    !meta ||
    meta.totalBytes !== totalBytes ||
    meta.chunkSize !== CHUNK_SIZE ||
    meta.numChunks !== numChunks
  ) {
    return { verifiedCachedBytes: 0, complete: false };
  }

  const existingKeys = await idbGetChunkKeysForUrl(url, Math.max(0, numChunks - 1));
  let cachedBytes = 0;
  let allPresent = numChunks > 0;
  for (let i = 0; i < numChunks; i++) {
    if (existingKeys.has(i)) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(totalBytes - 1, start + CHUNK_SIZE - 1);
      cachedBytes += end - start + 1;
    } else {
      allPresent = false;
    }
  }
  return { verifiedCachedBytes: cachedBytes, complete: allPresent };
}

async function isModelFullyVerifiedLocally(modelId: ModelId): Promise<boolean> {
  const fp16 = modelId === 'janus-pro-1b' ? await detectWebGpuFp16() : true;
  const assets = getRequiredModelAssets(modelId, fp16);
  const browserCacheName = modelId === 'sd-turbo' ? 'web-txt2img-v1' : 'transformers-cache';

  try {
    for (const asset of assets) {
      const meta = await idbGet<ChunkMeta>('meta', asset.url).catch(() => undefined);
      let assetVerified = false;
      if (meta && meta.totalBytes > 0 && meta.chunkSize === CHUNK_SIZE && meta.numChunks > 0) {
        const keys = await idbGetChunkKeysForUrl(asset.url, meta.numChunks - 1).catch(
          () => new Set<number>()
        );
        if (keys.size === meta.numChunks) {
          assetVerified = true;
        }
      }
      if (!assetVerified) {
        assetVerified = await checkBrowserCacheComplete(
          browserCacheName,
          asset.url,
          meta?.totalBytes
        );
      }
      if (!assetVerified) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function probeRemoteFile(
  url: string,
  signal?: AbortSignal
): Promise<{ totalBytes: number; supportsRange: boolean }> {
  const probeCtrl = new AbortController();
  const onOuterAbort = () => probeCtrl.abort(signal?.reason);
  signal?.addEventListener('abort', onOuterAbort, { once: true });
  const timer = setTimeout(() => probeCtrl.abort(new Error('Metadata probe timeout')), 15_000);

  try {
    const res = await originalFetch(url, {
      headers: { Range: 'bytes=0-0' },
      cache: 'no-store',
      redirect: 'follow',
      signal: probeCtrl.signal,
    });
    if (res.status === 206) {
      const cr = res.headers.get('content-range') || '';
      const match = cr.match(/\/(\d+)$/);
      const total = match ? Number(match[1]) : 0;
      await res.body?.cancel().catch(() => {});
      if (Number.isFinite(total) && total > 0) {
        return { totalBytes: total, supportsRange: true };
      }
    }
    const linkedSize = Number(res.headers.get('x-linked-size') || '0');
    const len = Number(res.headers.get('content-length') || '0');
    const acceptRanges = (res.headers.get('accept-ranges') || '').toLowerCase() === 'bytes';
    await res.body?.cancel().catch(() => {});
    if (Number.isFinite(linkedSize) && linkedSize > 0) {
      return { totalBytes: linkedSize, supportsRange: acceptRanges };
    }
    if (Number.isFinite(len) && len > 0) {
      return { totalBytes: len, supportsRange: false };
    }

    const headRes = await originalFetch(url, {
      method: 'HEAD',
      cache: 'no-store',
      redirect: 'follow',
      signal: probeCtrl.signal,
    });
    const headLinked = Number(headRes.headers.get('x-linked-size') || '0');
    const headLen = Number(headRes.headers.get('content-length') || '0');
    const resolvedLen = Number.isFinite(headLinked) && headLinked > 0 ? headLinked : headLen;
    return {
      totalBytes: Number.isFinite(resolvedLen) && resolvedLen > 0 ? resolvedLen : 0,
      supportsRange: (headRes.headers.get('accept-ranges') || '').toLowerCase() === 'bytes',
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return { totalBytes: 0, supportsRange: false };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onOuterAbort);
  }
}

async function initializeSessionManifest(
  modelId: ModelId,
  signal: AbortSignal,
  tracker: DownloadSessionTracker
): Promise<void> {
  const fp16 = modelId === 'janus-pro-1b' ? await detectWebGpuFp16() : true;
  const assets = getRequiredModelAssets(modelId, fp16);
  const browserCacheName = modelId === 'sd-turbo' ? 'web-txt2img-v1' : 'transformers-cache';

  tracker.setPhase(
    'probing',
    `Checking ${modelId === 'sd-turbo' ? 'SD-Turbo' : 'Janus-Pro 1B'} file sizes...`
  );
  emitTrackerProgress(true);

  const probed = await Promise.all(
    assets.map(async (asset) => {
      const meta = await probeRemoteFile(asset.url, signal);
      let verified = false;
      let cachedBytes = 0;

      if (meta.totalBytes > 0) {
        const idbState = await inspectUrlIdbProgress(asset.url, meta.totalBytes).catch(() => ({
          verifiedCachedBytes: 0,
          complete: false,
        }));
        if (idbState.complete) {
          verified = true;
          cachedBytes = meta.totalBytes;
        } else {
          const cacheHit = await checkBrowserCacheComplete(
            browserCacheName,
            asset.url,
            meta.totalBytes
          );
          if (cacheHit) {
            verified = true;
            cachedBytes = meta.totalBytes;
          } else {
            cachedBytes = idbState.verifiedCachedBytes;
          }
        }
      }

      return {
        asset,
        totalBytes: meta.totalBytes,
        cachedBytes,
        verified,
      };
    })
  );

  for (const item of probed) {
    if (item.totalBytes > 0) {
      tracker.registerFile({
        url: item.asset.url,
        label: item.asset.label,
        totalBytes: item.totalBytes,
        verifiedCachedBytes: item.cachedBytes,
        verified: item.verified,
      });
    }
  }

  tracker.setPhase(tracker.areAllFilesVerified() ? 'initializing' : 'downloading');
  emitTrackerProgress(true);
}

async function downloadSingleChunkWithTimeout(
  url: string,
  chunkIdx: number,
  start: number,
  end: number,
  totalBytes: number,
  outerSignal: AbortSignal | undefined
): Promise<ArrayBuffer> {
  let attempt = 0;
  let lastErr: unknown;
  const expectedLen = end - start + 1;

  while (attempt <= MAX_CHUNK_RETRIES) {
    if (outerSignal?.aborted) {
      throw new DOMException('Download cancelled.', 'AbortError');
    }

    await acquireChunkSlot(outerSignal);

    const chunkCtrl = new AbortController();
    const onAbort = () => chunkCtrl.abort(outerSignal?.reason);
    outerSignal?.addEventListener('abort', onAbort, { once: true });

    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    const resetStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        chunkCtrl.abort(new Error('Download stalled (no data received for 25s).'));
      }, CHUNK_STALL_TIMEOUT_MS);
    };

    let receivedThisAttempt = 0;
    try {
      resetStallTimer();
      const res = await originalFetch(url, {
        headers: { Range: `bytes=${start}-${end}` },
        redirect: 'follow',
        signal: chunkCtrl.signal,
      });

      const isSingleFullRange = start === 0 && end === totalBytes - 1 && res.status === 200;
      if (res.status !== 206 && !isSingleFullRange) {
        throw new Error(`HTTP ${res.status} downloading chunk ${chunkIdx}`);
      }

      if (!res.body) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength !== expectedLen) {
          throw new Error(`Incomplete chunk (${buf.byteLength}/${expectedLen} bytes)`);
        }
        activeTracker?.updateChunkInFlight(url, chunkIdx, buf.byteLength, buf.byteLength);
        emitTrackerProgress(false);
        return buf;
      }

      const reader = res.body.getReader();
      const parts: Uint8Array[] = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          resetStallTimer();
          parts.push(value);
          const prev = receivedThisAttempt;
          receivedThisAttempt = Math.min(expectedLen, receivedThisAttempt + value.byteLength);
          const delta = Math.max(0, receivedThisAttempt - prev);
          activeTracker?.updateChunkInFlight(url, chunkIdx, receivedThisAttempt, delta);
          emitTrackerProgress(false);
        }
      }

      if (receivedThisAttempt !== expectedLen) {
        throw new Error(`Truncated chunk (${receivedThisAttempt}/${expectedLen} bytes)`);
      }

      const merged = new Uint8Array(receivedThisAttempt);
      let offset = 0;
      for (const p of parts) {
        const slice =
          offset + p.byteLength > receivedThisAttempt
            ? p.subarray(0, receivedThisAttempt - offset)
            : p;
        merged.set(slice, offset);
        offset += slice.byteLength;
      }
      return merged.buffer;
    } catch (err) {
      activeTracker?.updateChunkInFlight(url, chunkIdx, 0, 0);
      emitTrackerProgress(false);
      if (outerSignal?.aborted) {
        throw new DOMException('Download cancelled.', 'AbortError');
      }
      lastErr = err;
      attempt++;
      if (attempt <= MAX_CHUNK_RETRIES) {
        await new Promise((r) => setTimeout(r, Math.min(5000, 600 * attempt)));
      }
    } finally {
      if (stallTimer) clearTimeout(stallTimer);
      outerSignal?.removeEventListener('abort', onAbort);
      releaseChunkSlot();
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Failed to download model chunk.');
}

async function ensureUrlCachedInIdb(
  url: string,
  outerSignal?: AbortSignal
): Promise<PreparedChunkDownload> {
  const existingPromise = inFlightFileDownloads.get(url);
  if (existingPromise) {
    return existingPromise;
  }

  const run = (async (): Promise<PreparedChunkDownload> => {
    const memoryChunks = new Map<number, ArrayBuffer>();
    const { totalBytes, supportsRange } = await probeRemoteFile(url, outerSignal);
    if (totalBytes <= 0 || !supportsRange || totalBytes < CHUNK_SIZE) {
      return { totalBytes: 0, memoryChunks };
    }

    const numChunks = Math.ceil(totalBytes / CHUNK_SIZE);
    let idbAvailable = typeof indexedDB !== 'undefined';
    let existingKeys = new Set<number>();

    if (idbAvailable) {
      try {
        const meta = await idbGet<ChunkMeta>('meta', url);
        if (
          !meta ||
          meta.totalBytes !== totalBytes ||
          meta.chunkSize !== CHUNK_SIZE ||
          meta.numChunks !== numChunks
        ) {
          await idbResetUrlWithMeta(url, {
            totalBytes,
            chunkSize: CHUNK_SIZE,
            numChunks,
            updatedAt: Date.now(),
          });
        }
        existingKeys = await idbGetChunkKeysForUrl(url, Math.max(0, numChunks - 1));
      } catch {
        idbAvailable = false;
        existingKeys = new Set<number>();
      }
    }

    const missingIndices: number[] = [];
    let cachedBytes = 0;

    for (let i = 0; i < numChunks; i++) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(totalBytes - 1, start + CHUNK_SIZE - 1);
      const len = end - start + 1;
      if (existingKeys.has(i)) {
        cachedBytes += len;
      } else {
        missingIndices.push(i);
      }
    }

    if (activeTracker && !activeTracker.hasFile(url)) {
      activeTracker.registerFile({
        url,
        label: extractAssetLabel(url),
        totalBytes,
        verifiedCachedBytes: cachedBytes,
        verified: missingIndices.length === 0,
      });
    }

    if (missingIndices.length > 0) {
      activeTracker?.markFileDownloading(url);
      emitTrackerProgress(true);

      let queueCursor = 0;
      const workerTask = async () => {
        while (queueCursor < missingIndices.length) {
          if (outerSignal?.aborted) {
            throw new DOMException('Download cancelled.', 'AbortError');
          }
          const chunkIdx = missingIndices[queueCursor++];
          const start = chunkIdx * CHUNK_SIZE;
          const end = Math.min(totalBytes - 1, start + CHUNK_SIZE - 1);
          const chunkLen = end - start + 1;

          const buf = await downloadSingleChunkWithTimeout(
            url,
            chunkIdx,
            start,
            end,
            totalBytes,
            outerSignal
          );
          if (outerSignal?.aborted) {
            throw new DOMException('Download cancelled.', 'AbortError');
          }

          // Always keep in memoryChunks for the active stream so IDB quota/eviction never loses a chunk
          memoryChunks.set(chunkIdx, buf);

          if (idbAvailable) {
            try {
              await idbPut('chunks', [url, chunkIdx], buf);
            } catch {
              // Browser storage quota or eviction — continue streaming cleanly from memoryChunks
              idbAvailable = false;
            }
          }

          activeTracker?.markChunkSaved(url, chunkIdx, chunkLen);
          emitTrackerProgress(true);
        }
      };

      const workers = Array.from(
        { length: Math.min(MAX_GLOBAL_CHUNK_CONCURRENCY, missingIndices.length) },
        () => workerTask()
      );
      const settled = await Promise.allSettled(workers);
      const rejected = settled.find(
        (r): r is PromiseRejectedResult => r.status === 'rejected'
      );
      if (rejected) {
        throw rejected.reason;
      }
    }

    activeTracker?.markFileVerifying(url);
    activeTracker?.markFileVerified(url);
    if (activeTracker?.areAllFilesVerified()) {
      activeTracker.setPhase('initializing');
    }
    emitTrackerProgress(true);
    return { totalBytes, memoryChunks };
  })();

  inFlightFileDownloads.set(url, run);
  try {
    return await run;
  } finally {
    inFlightFileDownloads.delete(url);
  }
}

async function fetchOnnxWithResumableChunks(
  url: string,
  outerSignal?: AbortSignal
): Promise<Response> {
  let prepared: PreparedChunkDownload;
  try {
    prepared = await ensureUrlCachedInIdb(url, outerSignal);
  } catch (err) {
    if (outerSignal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw err;
    }
    if (isDbClosingError(err) || /QuotaExceededError|IndexedDB/i.test(String(err))) {
      return originalFetch(url, { signal: outerSignal });
    }
    throw err;
  }

  const { totalBytes, memoryChunks } = prepared;
  if (totalBytes <= 0) {
    return originalFetch(url, { signal: outerSignal });
  }

  const numChunks = Math.ceil(totalBytes / CHUNK_SIZE);
  let nextIdx = 0;

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (outerSignal?.aborted) {
        memoryChunks.clear();
        controller.error(new DOMException('Download cancelled.', 'AbortError'));
        return;
      }
      if (nextIdx >= numChunks) {
        memoryChunks.clear();
        controller.close();
        return;
      }
      const chunkIdx = nextIdx++;
      try {
        let buf = memoryChunks.get(chunkIdx);
        if (buf) {
          memoryChunks.delete(chunkIdx);
        } else {
          buf = await idbGet<ArrayBuffer>('chunks', [url, chunkIdx]).catch(() => undefined);
        }

        // If IndexedDB evicted an older chunk under storage pressure, transparently re-fetch just that chunk
        if (!buf) {
          const start = chunkIdx * CHUNK_SIZE;
          const end = Math.min(totalBytes - 1, start + CHUNK_SIZE - 1);
          buf = await downloadSingleChunkWithTimeout(
            url,
            chunkIdx,
            start,
            end,
            totalBytes,
            outerSignal
          );
        }

        controller.enqueue(new Uint8Array(buf));
      } catch (err) {
        memoryChunks.clear();
        controller.error(err instanceof Error ? err : new Error(String(err)));
      }
    },
    cancel() {
      memoryChunks.clear();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(totalBytes),
    },
  });
}

function hasExplicitRangeHeader(input: RequestInfo | URL, init?: RequestInit): boolean {
  const merged = new Headers(input instanceof Request ? input.headers : undefined);
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => merged.set(key, value));
  }
  return merged.has('range');
}

// Intercept full HuggingFace ONNX binary downloads inside worker (never intercept Range probes!)
self.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url =
    typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();

  if (
    method === 'GET' &&
    !hasExplicitRangeHeader(input, init) &&
    url.startsWith('https://huggingface.co/') &&
    /\.onnx(?:_data)?(?:[?#]|$)/i.test(url)
  ) {
    const mergedSignal = activeLoadAbort?.signal || init?.signal || undefined;
    return fetchOnnxWithResumableChunks(url, mergedSignal);
  }

  return originalFetch(input, init);
}) as typeof fetch;

const ORT_VERSION = '1.31.1';
const ORT_CDN_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
const ORT_MODULE_URL = `${ORT_CDN_BASE}ort.webgpu.bundle.min.mjs`;
const TRANSFORMERS_VERSION = '4.3.2';
const TRANSFORMERS_MODULE_URL = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${TRANSFORMERS_VERSION}/dist/transformers.min.js`;
const TRANSFORMERS_ORT_CDN_BASE =
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/';

type TransformersModuleLike = {
  AutoTokenizer: {
    from_pretrained: (
      model: string,
      options?: Record<string, unknown>
    ) => Promise<unknown>;
  };
  env?: {
    allowLocalModels?: boolean;
    allowRemoteModels?: boolean;
    remoteHost?: string;
    remotePathTemplate?: string;
    backends?: { onnx?: { wasm?: { wasmPaths?: string; numThreads?: number } } };
  };
};

let transformersModulePromise: Promise<TransformersModuleLike> | null = null;
let ortModulePromise: Promise<OrtModuleLike> | null = null;

async function loadTransformersModule(): Promise<TransformersModuleLike> {
  if (!transformersModulePromise) {
    transformersModulePromise = (async () => {
      const mod = (await import(
        /* @vite-ignore */ TRANSFORMERS_MODULE_URL
      )) as unknown as TransformersModuleLike;
      const g = globalThis as unknown as { transformers?: TransformersModuleLike };
      g.transformers = mod;
      return mod;
    })().catch((err) => {
      transformersModulePromise = null;
      throw err;
    });
  }
  return transformersModulePromise;
}

function getOrtWasmBaseUrl(): string {
  return ORT_CDN_BASE;
}

function createClipTokenizerProvider(): NonNullable<LoadOptions['tokenizerProvider']> {
  let cached: ((text: string, opts?: Record<string, unknown>) => Promise<{ input_ids: number[] }>) | null =
    null;
  return async () => {
    if (cached) return cached;
    const hf = await loadTransformersModule();
    if (hf.env) {
      hf.env.allowLocalModels = false;
      hf.env.allowRemoteModels = true;
      hf.env.remoteHost = 'https://huggingface.co/';
      hf.env.remotePathTemplate = '{model}/resolve/{revision}/';
    }
    const tok = await hf.AutoTokenizer.from_pretrained('Xenova/clip-vit-base-patch16', {
      revision: 'main',
    });
    const tokMeta = tok as unknown as { pad_token_id?: number; eos_token_id?: number };
    const eosId = typeof tokMeta.eos_token_id === 'number' ? tokMeta.eos_token_id : 49407;
    const padId = typeof tokMeta.pad_token_id === 'number' ? tokMeta.pad_token_id : eosId;
    tokMeta.pad_token_id = padId;

    cached = async (text: string, opts?: Record<string, unknown>) => {
      const targetLen =
        typeof opts?.max_length === 'number' && opts.max_length > 0 ? opts.max_length : 77;
      const out = await (
        tok as unknown as (
          t: string,
          o?: Record<string, unknown>
        ) => Promise<{ input_ids?: Iterable<number | bigint> }>
      )(text, {
        ...opts,
        padding: 'max_length',
        max_length: targetLen,
        truncation: true,
        return_tensor: false,
      });

      const raw = Array.from<number | bigint, number>(out?.input_ids ?? [], (v) => Number(v));
      let normalized: number[];
      if (raw.length > targetLen) {
        normalized = [...raw.slice(0, targetLen - 1), eosId];
      } else {
        normalized = raw.slice();
        while (normalized.length < targetLen) {
          normalized.push(padId);
        }
      }
      return { input_ids: normalized };
    };
    return cached;
  };
}

const SD_TURBO_MODEL_BASE = 'https://huggingface.co/schmuell/sd-turbo-ort-web/resolve/main';

interface OrtTensorLike {
  dims: readonly number[];
  data: Float32Array | Int32Array | BigInt64Array | Uint16Array | ArrayLike<number>;
  type?: string;
  dispose?: () => void;
}

interface OrtSessionLike {
  run: (feeds: Record<string, OrtTensorLike>) => Promise<Record<string, OrtTensorLike>>;
  release?: () => Promise<void> | void;
}

interface OrtModuleLike {
  Tensor: new (
    typeOrData: string | Float32Array | Int32Array | BigInt64Array,
    dataOrDims: Float32Array | Int32Array | BigInt64Array | readonly number[],
    dims?: readonly number[]
  ) => OrtTensorLike;
  InferenceSession: {
    create: (
      buffer: Uint8Array | ArrayBuffer,
      options: Record<string, unknown>
    ) => Promise<OrtSessionLike>;
  };
  env?: {
    wasm?: { wasmPaths?: string; numThreads?: number; proxy?: boolean };
    webgpu?: { powerPreference?: string };
  };
}

interface SdTurboRuntime {
  ort: OrtModuleLike;
  sessions: {
    text_encoder: OrtSessionLike;
    unet: OrtSessionLike;
    vae_decoder: OrtSessionLike;
  };
  backends: {
    text_encoder: 'webgpu' | 'wasm';
    unet: 'webgpu' | 'wasm';
    vae_decoder: 'webgpu' | 'wasm';
  };
  tokenizerFn: (text: string, opts?: Record<string, unknown>) => Promise<{ input_ids: number[] }>;
}

let sdTurboRuntime: SdTurboRuntime | null = null;

function isWorkerDeviceLostError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /\[?device\]?\s+is\s+lost|device\s*lost|mapasync|gpubuffer|buffer_manager|out of memory|\boom\b|allocation failed/i.test(
    msg
  );
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function randnLatents(shape: readonly number[], noiseSigma: number, seed?: number): Float32Array {
  const rand = seed !== undefined ? mulberry32(seed) : Math.random;
  let size = 1;
  for (const s of shape) size *= s;
  const data = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const u = Math.max(1e-7, rand());
    const v = rand();
    data[i] = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * noiseSigma;
  }
  return data;
}

function scaleModelInputs(ort: OrtModuleLike, latent: OrtTensorLike, sigma: number): OrtTensorLike {
  const src = latent.data as Float32Array;
  const out = new Float32Array(src.length);
  const denom = Math.sqrt(sigma * sigma + 1);
  for (let i = 0; i < src.length; i++) {
    out[i] = src[i] / denom;
  }
  return new ort.Tensor(out, latent.dims);
}

function sdTurboEulerStep(
  ort: OrtModuleLike,
  modelOutput: OrtTensorLike,
  sample: OrtTensorLike,
  sigma: number,
  vaeScalingFactor: number
): OrtTensorLike {
  const mData = modelOutput.data;
  const sData = sample.data;
  const out = new Float32Array(mData.length);
  for (let i = 0; i < mData.length; i++) {
    const m = Number(mData[i]);
    const s = Number(sData[i]);
    const predOrig = s - sigma * m;
    const derivative = (s - predOrig) / sigma;
    out[i] = (s + derivative * -sigma) / vaeScalingFactor;
  }
  return new ort.Tensor(out, modelOutput.dims);
}

async function tensorToPngBlob(t: OrtTensorLike): Promise<Blob> {
  const [, , h, w] = t.dims;
  const data = t.data;
  const out = new Uint8ClampedArray(w * h * 4);
  const plane = h * w;
  let idx = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const toByte = (val: number) => {
        const n = val / 2 + 0.5;
        return Math.round((n < 0 ? 0 : n > 1 ? 1 : n) * 255);
      };
      out[idx++] = toByte(Number(data[p]));
      out[idx++] = toByte(Number(data[plane + p]));
      out[idx++] = toByte(Number(data[2 * plane + p]));
      out[idx++] = 255;
    }
  }
  const imageData = new ImageData(out, w, h);
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.putImageData(imageData, 0, 0);
    return await canvas.convertToBlob({ type: 'image/png' });
  }
  throw new Error('OffscreenCanvas is unavailable in this browser worker.');
}

async function loadOrtForSdTurbo(wasmPaths: string): Promise<OrtModuleLike> {
  if (!ortModulePromise) {
    ortModulePromise = (async () => {
      const ortMod = await import(/* @vite-ignore */ ORT_MODULE_URL);
      return ((ortMod as { default?: unknown }).default ?? ortMod) as OrtModuleLike;
    })().catch((err) => {
      ortModulePromise = null;
      throw err;
    });
  }
  const ort = await ortModulePromise;
  if (ort?.env?.wasm) {
    ort.env.wasm.wasmPaths = wasmPaths;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
  }
  if (ort?.env?.webgpu) {
    ort.env.webgpu.powerPreference = 'high-performance';
  }
  return ort;
}

async function fetchModelBytesWithCache(url: string, signal?: AbortSignal): Promise<Uint8Array> {
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open('web-txt2img-v1');
      const hit = await cache.match(url);
      if (hit) {
        const buf = await hit.arrayBuffer();
        if (buf.byteLength > 0) {
          return new Uint8Array(buf);
        }
      }
    } catch {
      // Fall through to resumable chunk streamer
    }
  }
  const res = await fetchOnnxWithResumableChunks(url, signal);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${extractAssetLabel(url)}`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

async function createSdTurboSession(params: {
  ort: OrtModuleLike;
  bytes: Uint8Array;
  label: string;
  freeDimensionOverrides: Record<string, number>;
  preferredEps: Array<'webgpu' | 'wasm'>;
}): Promise<{ session: OrtSessionLike; epUsed: 'webgpu' | 'wasm' }> {
  let lastErr: unknown;
  for (const ep of params.preferredEps) {
    try {
      // Omit preferredOutputLocation: 'gpu-buffer' and use_device_allocator_for_initializers
      // to prevent BufferManager::Download [Device] is lost crashes on integrated/tight-VRAM GPUs.
      const options: Record<string, unknown> = {
        executionProviders: [ep],
        enableMemPattern: false,
        enableCpuMemArena: false,
        freeDimensionOverrides: params.freeDimensionOverrides,
        extra: {
          session: {
            disable_prepacking: '1',
          },
        },
      };
      const session = await params.ort.InferenceSession.create(params.bytes, options);
      return { session, epUsed: ep };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error(`Failed to initialize ${params.label} session.`);
}

async function releaseSdTurboRuntime(): Promise<void> {
  if (!sdTurboRuntime) return;
  const { sessions } = sdTurboRuntime;
  sdTurboRuntime = null;
  for (const sess of [sessions.text_encoder, sessions.unet, sessions.vae_decoder]) {
    try {
      await sess?.release?.();
    } catch {
      // Ignore release errors on lost GPU devices
    }
  }
}

async function loadSdTurboSafe(params: {
  wasmPaths: string;
  safeMode: boolean;
  signal: AbortSignal;
  tracker: DownloadSessionTracker;
}): Promise<{ ok: true; backendUsed: 'webgpu' | 'wasm' } | { ok: false; reason: string; message: string }> {
  try {
    await releaseSdTurboRuntime();
    const ort = await loadOrtForSdTurbo(params.wasmPaths);
    const tokenizerProvider = createClipTokenizerProvider();

    await initializeSessionManifest('sd-turbo', params.signal, params.tracker);

    const modelConfigs: Array<{
      key: 'text_encoder' | 'vae_decoder' | 'unet';
      relPath: string;
      freeDimensionOverrides: Record<string, number>;
      preferredEps: Array<'webgpu' | 'wasm'>;
    }> = [
      // Run text_encoder on CPU/WASM first: zero GPU VRAM spike & immune to BufferManager::Download [Device] is lost
      {
        key: 'text_encoder',
        relPath: 'text_encoder/model.onnx',
        freeDimensionOverrides: { batch_size: 1 },
        preferredEps: ['wasm', 'webgpu'],
      },
      {
        key: 'vae_decoder',
        relPath: 'vae_decoder/model.onnx',
        freeDimensionOverrides: {
          batch_size: 1,
          num_channels_latent: 4,
          height_latent: 64,
          width_latent: 64,
        },
        preferredEps: params.safeMode ? ['wasm', 'webgpu'] : ['webgpu', 'wasm'],
      },
      {
        key: 'unet',
        relPath: 'unet/model.onnx',
        freeDimensionOverrides: {
          batch_size: 1,
          num_channels: 4,
          height: 64,
          width: 64,
          sequence_length: 77,
        },
        preferredEps: ['webgpu', 'wasm'],
      },
    ];

    const created: Partial<SdTurboRuntime['sessions']> = {};
    const backends: Partial<SdTurboRuntime['backends']> = {};

    for (const cfg of modelConfigs) {
      if (params.signal.aborted) {
        for (const s of Object.values(created)) {
          try {
            await s?.release?.();
          } catch {
            // Ignore
          }
        }
        return { ok: false, reason: 'cancelled', message: 'Model download was cancelled.' };
      }

      const url = `${SD_TURBO_MODEL_BASE}/${cfg.relPath}`;
      let bytes: Uint8Array | null = await fetchModelBytesWithCache(url, params.signal);

      params.tracker.setPhase(
        params.tracker.areAllFilesVerified() ? 'initializing' : 'downloading',
        `Initializing ${cfg.relPath}...`
      );
      emitTrackerProgress(true);

      const { session, epUsed } = await createSdTurboSession({
        ort,
        bytes,
        label: cfg.relPath,
        freeDimensionOverrides: cfg.freeDimensionOverrides,
        preferredEps: cfg.preferredEps,
      });

      // Drop JS reference immediately so GC can reclaim large raw model bytes
      bytes = null;
      created[cfg.key] = session;
      backends[cfg.key] = epUsed;

      params.tracker.markFileVerified(url);
      if (params.tracker.areAllFilesVerified()) {
        params.tracker.setPhase(
          'initializing',
          `${cfg.relPath} ready (${epUsed.toUpperCase()})...`
        );
      }
      emitTrackerProgress(true);
    }

    const tokenizerFn = await tokenizerProvider();
    sdTurboRuntime = {
      ort,
      sessions: {
        text_encoder: created.text_encoder!,
        unet: created.unet!,
        vae_decoder: created.vae_decoder!,
      },
      backends: {
        text_encoder: backends.text_encoder!,
        unet: backends.unet!,
        vae_decoder: backends.vae_decoder!,
      },
      tokenizerFn,
    };

    params.tracker.setPhase('ready');
    emitTrackerProgress(true);

    const anyGpu = Object.values(sdTurboRuntime.backends).some((b) => b === 'webgpu');
    return { ok: true, backendUsed: anyGpu ? 'webgpu' : 'wasm' };
  } catch (err) {
    await releaseSdTurboRuntime();
    const isAbort = params.signal.aborted || (err instanceof Error && err.name === 'AbortError');
    if (isAbort) {
      return { ok: false, reason: 'cancelled', message: 'Model download was cancelled.' };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      reason: isWorkerDeviceLostError(err) ? 'webgpu_device_lost' : 'internal_error',
      message: msg,
    };
  }
}

function firstTensorValue(out: Record<string, OrtTensorLike>, preferredKey: string): OrtTensorLike {
  if (out[preferredKey]) return out[preferredKey];
  const firstKey = Object.keys(out)[0];
  if (firstKey && out[firstKey]) return out[firstKey];
  throw new Error(`Model returned empty output (expected "${preferredKey}").`);
}

async function generateSdTurboSafe(job: WorkerJob): Promise<void> {
  if (!sdTurboRuntime) {
    post({
      id: job.id,
      type: 'result',
      ok: false,
      reason: 'model_not_loaded',
      message: 'Local SD-Turbo model is not loaded yet.',
    });
    return;
  }

  const { ort, sessions, tokenizerFn } = sdTurboRuntime;
  const { prompt, seed, signal: _ignored, width = 512, height = 512 } = job.params;
  const signal = job.controller.signal;
  const emit = (phase: string, pct: number) =>
    post({ id: job.id, type: 'progress', event: { phase, pct } });

  if (!prompt || !prompt.trim()) {
    post({ id: job.id, type: 'result', ok: false, reason: 'unsupported_option', message: 'Prompt is required.' });
    return;
  }
  if (width !== 512 || height !== 512) {
    post({ id: job.id, type: 'result', ok: false, reason: 'unsupported_option', message: 'Only 512x512 is supported.' });
    return;
  }

  const startMs = performance.now();
  const toDispose: OrtTensorLike[] = [];

  try {
    emit('tokenizing', 10);
    const { input_ids } = await tokenizerFn(prompt.trim(), {
      padding: 'max_length',
      max_length: 77,
      truncation: true,
      return_tensor: false,
    });
    if (signal.aborted) {
      post({ id: job.id, type: 'result', ok: false, reason: 'cancelled', message: 'Image generation was cancelled.' });
      return;
    }

    emit('encoding', 25);
    const inputIdsTensor = new ort.Tensor('int32', Int32Array.from(input_ids), [1, 77]);
    toDispose.push(inputIdsTensor);
    const encOut = await sessions.text_encoder.run({ input_ids: inputIdsTensor });
    const lastHiddenState = firstTensorValue(encOut, 'last_hidden_state');
    toDispose.push(lastHiddenState);
    if (signal.aborted) {
      post({ id: job.id, type: 'result', ok: false, reason: 'cancelled', message: 'Image generation was cancelled.' });
      return;
    }

    emit('denoising', 60);
    const latentShape = [1, 4, 64, 64] as const;
    const sigma = 14.6146;
    const vaeScalingFactor = 0.18215;
    const latent = new ort.Tensor(randnLatents(latentShape, sigma, seed), latentShape);
    const latentModelInput = scaleModelInputs(ort, latent, sigma);
    const timestepTensor = new ort.Tensor('int64', BigInt64Array.from([BigInt(999)]), [1]);
    toDispose.push(latent, latentModelInput, timestepTensor);

    const unetOut = await sessions.unet.run({
      sample: latentModelInput,
      timestep: timestepTensor,
      encoder_hidden_states: lastHiddenState,
    });
    const outSample = firstTensorValue(unetOut, 'out_sample');
    toDispose.push(outSample);
    if (signal.aborted) {
      post({ id: job.id, type: 'result', ok: false, reason: 'cancelled', message: 'Image generation was cancelled.' });
      return;
    }

    emit('decoding', 90);
    const newLatents = sdTurboEulerStep(ort, outSample, latent, sigma, vaeScalingFactor);
    toDispose.push(newLatents);

    const vaeOut = await sessions.vae_decoder.run({ latent_sample: newLatents });
    const sample = firstTensorValue(vaeOut, 'sample');
    toDispose.push(sample);
    if (signal.aborted) {
      post({ id: job.id, type: 'result', ok: false, reason: 'cancelled', message: 'Image generation was cancelled.' });
      return;
    }

    const blob = await tensorToPngBlob(sample);
    const timeMs = performance.now() - startMs;
    emit('complete', 100);
    post({ id: job.id, type: 'result', ok: true, blob, timeMs });
  } catch (err) {
    if (signal.aborted) {
      post({ id: job.id, type: 'result', ok: false, reason: 'cancelled', message: 'Image generation was cancelled.' });
      return;
    }
    const lost = isWorkerDeviceLostError(err);
    if (lost) {
      await releaseSdTurboRuntime();
      loadedModel = null;
    }
    post({
      id: job.id,
      type: 'result',
      ok: false,
      reason: lost ? 'webgpu_device_lost' : 'internal_error',
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    for (const tensor of toDispose) {
      try {
        tensor?.dispose?.();
      } catch {
        // Ignore disposal errors
      }
    }
  }
}

async function prepareRuntimeDependencies(
  modelId: ModelId,
  wasmPaths: string
): Promise<Pick<LoadOptions, 'ort' | 'tokenizerProvider' | 'wasmPaths'>> {
  if (modelId === 'sd-turbo') {
    const ort = await loadOrtForSdTurbo(wasmPaths);
    return {
      ort,
      wasmPaths,
      tokenizerProvider: createClipTokenizerProvider(),
    };
  }

  // Load @huggingface/transformers from CDN and point its ONNX WASM backend to matching CDN binaries
  const hf = await loadTransformersModule();
  const onnxEnv = hf.env?.backends?.onnx?.wasm;
  if (onnxEnv) {
    onnxEnv.wasmPaths = TRANSFORMERS_ORT_CDN_BASE;
    onnxEnv.numThreads = 1;
  }
  return { wasmPaths: TRANSFORMERS_ORT_CDN_BASE };
}

function normPct(e: Record<string, unknown> | undefined) {
  if (typeof e?.pct === 'number') return e.pct;
  if (typeof e?.progress === 'number') return Math.round(e.progress * 100);
  return undefined;
}

async function runJob(job: WorkerJob) {
  const targetModel = (job.params.model ?? loadedModel ?? 'sd-turbo') as ModelId;
  if (targetModel === 'sd-turbo' && sdTurboRuntime) {
    try {
      await generateSdTurboSafe(job);
    } finally {
      if (currentJob && currentJob.id === job.id) {
        currentJob = null;
      }
    }
    return;
  }

  const res = await generateImage({
    ...job.params,
    model: targetModel,
    signal: job.controller.signal,
    onProgress: (event) => {
      const evtObj = (event ?? {}) as Record<string, unknown>;
      post({ id: job.id, type: 'progress', event: { ...evtObj, pct: normPct(evtObj) } });
    },
  });

  if (!currentJob || currentJob.id !== job.id) {
    return;
  }
  currentJob = null;

  if (res.ok) {
    post({ id: job.id, type: 'result', ok: true, blob: res.blob, timeMs: res.timeMs });
  } else {
    const lost = isWorkerDeviceLostError(res.message);
    if (lost) {
      loadedModel = null;
    }
    post({
      id: job.id,
      type: 'result',
      ok: false,
      reason: lost ? 'webgpu_device_lost' : res.reason,
      message: res.message,
    });
  }
}

self.addEventListener('message', (ev: MessageEvent) => {
  const msg = ev.data as {
    id: string;
    kind: string;
    model?: ModelId;
    options?: Record<string, unknown>;
    params?: GenerateParams & { model?: ModelId };
  };
  if (!msg || typeof msg !== 'object' || !('kind' in msg)) return;

  switch (msg.kind) {
    case 'detect': {
      detectCapabilities()
        .then((v) => post({ id: msg.id, type: 'result', ok: true, data: v }))
        .catch((e) =>
          post({
            id: msg.id,
            type: 'result',
            ok: false,
            reason: 'internal_error',
            message: String(e),
          })
        );
      break;
    }
    case 'checkDownloaded': {
      Promise.all([
        isModelFullyVerifiedLocally('sd-turbo'),
        isModelFullyVerifiedLocally('janus-pro-1b'),
      ])
        .then(([sdTurbo, janus]) => {
          post({
            id: msg.id,
            type: 'checkDownloadedResult',
            data: { 'sd-turbo': sdTurbo, 'janus-pro-1b': janus },
          });
        })
        .catch(() => {
          post({
            id: msg.id,
            type: 'checkDownloadedResult',
            data: { 'sd-turbo': false, 'janus-pro-1b': false },
          });
        });
      break;
    }
    case 'listModels': {
      try {
        post({ id: msg.id, type: 'result', ok: true, data: listSupportedModels() });
      } catch (e) {
        post({
          id: msg.id,
          type: 'result',
          ok: false,
          reason: 'internal_error',
          message: String(e),
        });
      }
      break;
    }
    case 'listBackends': {
      try {
        post({ id: msg.id, type: 'result', ok: true, data: listBackends() });
      } catch (e) {
        post({
          id: msg.id,
          type: 'result',
          ok: false,
          reason: 'internal_error',
          message: String(e),
        });
      }
      break;
    }
    case 'load': {
      if (loadedModel || loadInFlight) {
        const message = loadedModel
          ? `Model "${loadedModel}" already loaded. Unload before loading another.`
          : 'Another model download/load is in progress.';
        post({ id: msg.id, type: 'result', ok: false, reason: 'busy', message });
        break;
      }

      const targetModel = (msg.model ?? 'sd-turbo') as ModelId;
      loadInFlight = true;
      activeLoadId = msg.id;
      activeLoadAbort = new AbortController();
      const tracker = new DownloadSessionTracker(targetModel);
      activeTracker = tracker;
      lastProgressPostMs = 0;

      (async () => {
        const wasmPaths = getOrtWasmBaseUrl();
        const safeMode = Boolean(msg.options?.safeMode);

        if (targetModel === 'sd-turbo') {
          const r = await loadSdTurboSafe({
            wasmPaths,
            safeMode,
            signal: activeLoadAbort.signal,
            tracker,
          });
          if (r.ok) {
            loadedModel = targetModel;
            post({ id: msg.id, type: 'result', ok: true, data: r });
          } else {
            post({
              id: msg.id,
              type: 'result',
              ok: false,
              reason: r.reason,
              message: r.message,
            });
          }
          return;
        }

        const runtimeOpts = await prepareRuntimeDependencies(targetModel, wasmPaths);
        await initializeSessionManifest(targetModel, activeLoadAbort.signal, tracker);

        const r = await loadModel(targetModel, {
          ...msg.options,
          ...runtimeOpts,
          wasmNumThreads: 1,
          onProgress: (p) => {
            // Keep our DownloadSessionTracker authoritative at all times; only update shader/init text once files are verified.
            if (!activeTracker || !activeTracker.areAllFilesVerified()) {
              return;
            }
            const evt = (p ?? {}) as unknown as Record<string, unknown>;
            const rawMsg = typeof evt.message === 'string' ? evt.message : '';
            if (rawMsg && /ready in/i.test(rawMsg)) {
              activeTracker.setPhase('initializing', `Compiling WebGPU shaders (${rawMsg})...`);
              emitTrackerProgress(true);
            }
          },
        });

        if (activeLoadAbort?.signal.aborted) {
          post({
            id: msg.id,
            type: 'result',
            ok: false,
            reason: 'cancelled',
            message: 'Model download was cancelled.',
          });
          return;
        }

        if (r.ok) {
          const fp16 = targetModel === 'janus-pro-1b' ? await detectWebGpuFp16() : true;
          for (const asset of getRequiredModelAssets(targetModel, fp16)) {
            tracker.markFileVerified(asset.url);
          }
          tracker.setPhase('ready');
          emitTrackerProgress(true);
          loadedModel = targetModel;
          post({ id: msg.id, type: 'result', ok: true, data: r });
        } else {
          const rr = r as { reason?: string; message?: string };
          post({
            id: msg.id,
            type: 'result',
            ok: false,
            reason: rr.reason ?? 'internal_error',
            message: rr.message,
          });
        }
      })()
        .catch((e) => {
          const isAbort =
            activeLoadAbort?.signal.aborted || (e instanceof Error && e.name === 'AbortError');
          post({
            id: msg.id,
            type: 'result',
            ok: false,
            reason: isAbort ? 'cancelled' : 'internal_error',
            message: isAbort
              ? 'Model download was cancelled.'
              : e instanceof Error
                ? e.message
                : String(e),
          });
        })
        .finally(() => {
          loadInFlight = false;
          activeLoadId = null;
          activeLoadAbort = null;
          activeTracker = null;
        });
      break;
    }
    case 'unload': {
      const target = (msg.model ?? loadedModel) ?? null;
      if (!target) {
        post({
          id: msg.id,
          type: 'result',
          ok: false,
          reason: 'model_not_loaded',
          message: 'No model loaded to unload.',
        });
        break;
      }
      const unloadPromise =
        target === 'sd-turbo' ? releaseSdTurboRuntime() : unloadModel(target);
      unloadPromise
        .then(() => {
          if (loadedModel === target) loadedModel = null;
          post({ id: msg.id, type: 'result', ok: true });
        })
        .catch((e) =>
          post({
            id: msg.id,
            type: 'result',
            ok: false,
            reason: 'internal_error',
            message: String(e),
          })
        );
      break;
    }
    case 'purge': {
      const target = (msg.model ?? loadedModel) ?? null;
      Promise.all([
        target ? purgeModelCache(target).catch(() => {}) : Promise.resolve(),
        clearAllChunkDb(),
      ])
        .then(() => post({ id: msg.id, type: 'result', ok: true }))
        .catch((e) =>
          post({
            id: msg.id,
            type: 'result',
            ok: false,
            reason: 'internal_error',
            message: String(e),
          })
        );
      break;
    }
    case 'purgeAll': {
      Promise.all([purgeAllCaches().catch(() => {}), clearAllChunkDb()])
        .then(() => post({ id: msg.id, type: 'result', ok: true }))
        .catch((e) =>
          post({
            id: msg.id,
            type: 'result',
            ok: false,
            reason: 'internal_error',
            message: String(e),
          })
        );
      break;
    }
    case 'generate': {
      const reqModel = msg.params?.model ?? loadedModel;
      if (!loadedModel || !reqModel || loadedModel !== reqModel) {
        post({
          id: msg.id,
          type: 'result',
          ok: false,
          reason: 'model_not_loaded',
          message: 'Local image model is not loaded yet.',
        });
        break;
      }
      if (currentJob) {
        post({
          id: msg.id,
          type: 'result',
          ok: false,
          reason: 'busy',
          message: 'Another generation is already running.',
        });
        break;
      }
      const controller = new AbortController();
      currentJob = {
        id: msg.id,
        controller,
        params: { ...msg.params!, model: reqModel },
      };
      void runJob(currentJob);
      break;
    }
    case 'abort': {
      if (loadInFlight && activeLoadAbort) {
        activeLoadAbort.abort(new DOMException('Model download cancelled.', 'AbortError'));
      }
      if (currentJob) {
        currentJob.controller.abort();
      }
      post({ id: msg.id, type: 'result', ok: true });
      break;
    }
  }
});
