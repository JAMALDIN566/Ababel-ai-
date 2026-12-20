import { Txt2ImgWorkerClient, type ModelId } from 'web-txt2img';
import type { FileDownloadProgress, LoadProgressState } from './downloadProgress';

export type { FileDownloadProgress, LoadProgressState };

export interface CapabilitiesState {
  checked: boolean;
  webgpu: boolean;
  shaderF16: boolean;
  wasm: boolean;
  error?: string;
}

export interface GenProgressState {
  phase: string;
  pct: number;
}

export interface ImageEngineState {
  capabilities: CapabilitiesState;
  loadedModel: ModelId | null;
  downloadedModels: Record<ModelId, boolean>;
  isLoadingModel: boolean;
  loadProgress: LoadProgressState | null;
  isGenerating: boolean;
  genProgress: GenProgressState | null;
  activeContext: 'chat' | 'studio' | null;
  lastError: string | null;
}

export interface GeneratedImageOutput {
  blob: Blob;
  objectUrl: string;
  prompt: string;
  model: ModelId;
  seed: number;
  width: number;
  height: number;
  timeMs: number;
}

export const MODEL_SPECS: Record<
  ModelId,
  {
    name: string;
    sizeLabel: string;
    summary: string;
    width: number;
    height: number;
  }
> = {
  'sd-turbo': {
    name: 'SD-Turbo (Fast Diffusion)',
    sizeLabel: '~2.3 GB first download',
    summary: 'Single-step 512×512 local diffusion via ONNX WebGPU.',
    width: 512,
    height: 512,
  },
  'janus-pro-1b': {
    name: 'Janus-Pro 1B (Detailed)',
    sizeLabel: '~2.2 GB first download',
    summary: 'Autoregressive multimodal generation via Transformers.js WebGPU.',
    width: 384,
    height: 384,
  },
};

function isDeviceLostError(msg: string): boolean {
  return /\[?device\]?\s+is\s+lost|device\s*lost|mapasync|gpubuffer|buffer_manager|ortrun/i.test(
    msg
  );
}

function isOutOfMemoryError(msg: string): boolean {
  return /out of memory|\boom\b|allocation failed|buffer.*too large|insufficient.*memory/i.test(
    msg
  );
}

function formatEngineError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : fallback;
  const msg = raw || fallback;

  if (
    msg.startsWith('Model download or generation was cancelled.') ||
    msg.startsWith('Your GPU ran out of memory') ||
    msg.startsWith('Insufficient GPU or browser memory') ||
    msg.startsWith('WebGPU is unavailable') ||
    msg.startsWith('Download interrupted (')
  ) {
    return msg;
  }

  if (/cancel/i.test(msg)) {
    return 'Model download or generation was cancelled.';
  }
  // Check WebGPU device loss & OOM BEFORE download regex because ORT's BufferManager::Download contains the word "download".
  if (isDeviceLostError(msg)) {
    return 'Your GPU ran out of memory or reset during local image generation. Close heavy browser tabs and try again.';
  }
  if (isOutOfMemoryError(msg)) {
    return 'Insufficient GPU or browser memory to run local image generation. Close heavy browser tabs and try again.';
  }
  if (/webgpu|adapter|gpu/i.test(msg) && /not|unavailable|unsupported|failed to find/i.test(msg)) {
    return 'WebGPU is unavailable on this browser or device. Local image generation requires Chrome/Edge 113+ with hardware acceleration (no paid cloud fallback is used).';
  }
  if (
    !/buffer_manager|mapasync|gpubuffer|download data from buffer/i.test(msg) &&
    /network|fetch|download|failed to load|stall|chunk/i.test(msg)
  ) {
    return `Download interrupted (${msg}). Click Retry to resume from cached chunks.`;
  }
  return msg;
}

class SharedImageEngine {
  private worker: Worker | null = null;
  private client: Txt2ImgWorkerClient | null = null;
  private abortFn: (() => Promise<void>) | null = null;
  private detectPromise: Promise<CapabilitiesState> | null = null;
  private safeModeForSdTurbo = false;
  private listeners = new Set<() => void>();

  private state: ImageEngineState = {
    capabilities: {
      checked: false,
      webgpu: false,
      shaderF16: false,
      wasm: false,
    },
    loadedModel: null,
    downloadedModels: {
      'sd-turbo': false,
      'janus-pro-1b': false,
    },
    isLoadingModel: false,
    loadProgress: null,
    isGenerating: false,
    genProgress: null,
    activeContext: null,
    lastError: null,
  };

  private emit() {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private setState(patch: Partial<ImageEngineState>) {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  getState(): ImageEngineState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  clearError() {
    if (this.state.lastError !== null) {
      this.setState({ lastError: null });
    }
  }

  private resetWorker(reason?: string) {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore termination errors
      }
      this.worker = null;
    }
    this.client = null;
    this.abortFn = null;
    if (reason) {
      this.setState({
        loadedModel: null,
        isLoadingModel: false,
        loadProgress: null,
        isGenerating: false,
        genProgress: null,
        activeContext: null,
        lastError: reason,
      });
    }
  }

  private getOrCreateClient(): Txt2ImgWorkerClient {
    if (!this.client || !this.worker) {
      const worker = new Worker(new URL('../workers/localImage.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.addEventListener('message', (ev: MessageEvent) => {
        const msg = ev.data as { type?: string; data?: Record<ModelId, boolean> } | null;
        if (msg?.type === 'checkDownloadedResult' && msg.data) {
          this.setState({
            downloadedModels: {
              'sd-turbo': Boolean(msg.data['sd-turbo']),
              'janus-pro-1b': Boolean(msg.data['janus-pro-1b']),
            },
          });
        }
      });
      worker.addEventListener('error', (ev) => {
        const msg = ev.message || 'Local WebGPU worker crashed (possibly out of browser memory).';
        this.resetWorker(formatEngineError(msg, msg));
      });
      worker.addEventListener('messageerror', () => {
        this.resetWorker('Local WebGPU worker encountered a communication error.');
      });
      this.worker = worker;
      this.client = new Txt2ImgWorkerClient(worker);
      worker.postMessage({ id: `check-dl-${Date.now()}`, kind: 'checkDownloaded' });
    }
    return this.client;
  }

  async detectCapabilities(): Promise<CapabilitiesState> {
    if (this.state.capabilities.checked) {
      return this.state.capabilities;
    }
    if (this.detectPromise) {
      return this.detectPromise;
    }

    this.detectPromise = (async () => {
      try {
        const client = this.getOrCreateClient();
        const caps = await client.detect();
        const nextCaps: CapabilitiesState = {
          checked: true,
          webgpu: Boolean(caps.webgpu),
          shaderF16: Boolean(caps.shaderF16),
          wasm: Boolean(caps.wasm),
        };
        this.setState({ capabilities: nextCaps });
        return nextCaps;
      } catch (err) {
        const nextCaps: CapabilitiesState = {
          checked: true,
          webgpu: false,
          shaderF16: false,
          wasm: false,
          error: err instanceof Error ? err.message : 'Unable to probe WebGPU worker.',
        };
        this.setState({ capabilities: nextCaps });
        return nextCaps;
      } finally {
        this.detectPromise = null;
      }
    })();

    return this.detectPromise;
  }

  getPreferredModelForChat(): ModelId {
    return this.state.loadedModel ?? 'sd-turbo';
  }

  async ensureModelLoaded(modelId: ModelId, opts?: { safeMode?: boolean }): Promise<void> {
    const caps = await this.detectCapabilities();
    if (!caps.webgpu) {
      const msg =
        'WebGPU is unavailable on this browser or device. Local image generation requires a WebGPU-capable browser such as Chrome or Edge 113+ (no paid cloud fallback is used).';
      this.setState({ lastError: msg });
      throw new Error(msg);
    }

    if (this.state.loadedModel === modelId && !opts?.safeMode) {
      return;
    }

    const useSafeMode = modelId === 'sd-turbo' && Boolean(opts?.safeMode || this.safeModeForSdTurbo);
    const client = this.getOrCreateClient();
    this.setState({
      lastError: null,
      isLoadingModel: true,
      loadProgress: {
        pct: 0,
        phase: 'probing',
        message: useSafeMode
          ? `Restarting ${MODEL_SPECS[modelId].name} in low-VRAM safe mode...`
          : `Checking ${MODEL_SPECS[modelId].name} files...`,
      },
    });

    try {
      if (this.state.loadedModel && this.state.loadedModel !== modelId) {
        await client.unload(this.state.loadedModel);
        this.setState({ loadedModel: null });
      }

      const loadOptions = {
        backendPreference: ['webgpu' as const],
        ...(useSafeMode ? { safeMode: true } : {}),
      } as Parameters<Txt2ImgWorkerClient['load']>[1];

      const loadRes = await client.load(
        modelId,
        loadOptions,
        (progress) => {
          const evt = (progress ?? {}) as unknown as Partial<LoadProgressState>;
          const prev = this.state.loadProgress;

          // Only accept authoritative progress snapshots with consistent bytes/total
          const nextTotal =
            typeof evt.totalBytesExpected === 'number' && evt.totalBytesExpected > 0
              ? evt.totalBytesExpected
              : prev?.totalBytesExpected;
          const nextBytesRaw =
            typeof evt.bytesDownloaded === 'number' ? evt.bytesDownloaded : prev?.bytesDownloaded;
          const nextBytes =
            typeof nextBytesRaw === 'number' && typeof nextTotal === 'number'
              ? Math.min(nextTotal, Math.max(0, nextBytesRaw))
              : nextBytesRaw;

          // Keep progress monotonic for the same active load session
          const monotonicBytes =
            typeof nextBytes === 'number' &&
            typeof prev?.bytesDownloaded === 'number' &&
            prev.totalBytesExpected === nextTotal
              ? Math.max(prev.bytesDownloaded, nextBytes)
              : nextBytes;

          const phase = evt.phase ?? prev?.phase ?? 'downloading';
          const computedPct =
            typeof monotonicBytes === 'number' && typeof nextTotal === 'number' && nextTotal > 0
              ? phase === 'ready' && monotonicBytes >= nextTotal
                ? 100
                : Math.min(99, Math.floor((monotonicBytes / nextTotal) * 100))
              : typeof evt.pct === 'number'
                ? Math.min(phase === 'ready' ? 100 : 99, Math.max(0, evt.pct))
                : prev?.pct ?? 0;

          const monotonicPct =
            prev && prev.totalBytesExpected === nextTotal && phase !== 'ready'
              ? Math.max(prev.pct, computedPct)
              : computedPct;

          this.setState({
            loadProgress: {
              pct: monotonicPct,
              phase,
              message:
                typeof evt.message === 'string' && evt.message
                  ? evt.message
                  : prev?.message || 'Downloading model weights...',
              bytesDownloaded: monotonicBytes,
              totalBytesExpected: nextTotal,
              speedBps: typeof evt.speedBps === 'number' ? evt.speedBps : undefined,
              etaSeconds: typeof evt.etaSeconds === 'number' ? evt.etaSeconds : undefined,
              files: Array.isArray(evt.files) ? evt.files : prev?.files,
            },
          });
        }
      );

      if (!loadRes || loadRes.ok === false) {
        throw new Error(
          loadRes?.message ||
            'Failed to initialize the local WebGPU model. Your GPU may lack enough memory or shader support.'
        );
      }

      this.setState({
        loadedModel: modelId,
        downloadedModels: {
          ...this.state.downloadedModels,
          [modelId]: true,
        },
      });
    } catch (err) {
      const msg = formatEngineError(err, 'Unexpected error while loading the local image model.');
      this.setState({ lastError: msg });
      throw new Error(msg);
    } finally {
      this.setState({ isLoadingModel: false });
    }
  }

  async generateImage(params: {
    prompt: string;
    model?: ModelId;
    seed?: number;
    context: 'chat' | 'studio';
  }): Promise<GeneratedImageOutput> {
    const trimmedPrompt = params.prompt.trim();
    if (!trimmedPrompt) {
      throw new Error('Please enter an image prompt.');
    }

    if (this.state.isLoadingModel || this.state.isGenerating) {
      throw new Error('Another local image generation is already in progress. Please wait or cancel it first.');
    }

    const targetModel = params.model ?? this.getPreferredModelForChat();
    const activeSeed =
      typeof params.seed === 'number' && Number.isFinite(params.seed)
        ? Math.abs(Math.floor(params.seed))
        : Math.floor(Math.random() * 1_000_000);

    this.setState({ activeContext: params.context, lastError: null });

    const runAttempt = async (allowSafeModeRetry: boolean): Promise<GeneratedImageOutput> => {
      await this.ensureModelLoaded(targetModel, {
        safeMode: targetModel === 'sd-turbo' ? this.safeModeForSdTurbo : false,
      });

      const client = this.getOrCreateClient();
      const spec = MODEL_SPECS[targetModel];

      this.setState({
        isGenerating: true,
        genProgress: { phase: 'tokenizing', pct: 5 },
      });

      const { promise, abort } = client.generate(
        {
          model: targetModel,
          prompt: trimmedPrompt,
          seed: activeSeed,
          ...(targetModel === 'sd-turbo' ? { width: spec.width, height: spec.height } : {}),
        },
        (evt) => {
          this.setState({
            genProgress: {
              phase: String(evt?.phase || 'processing'),
              pct: typeof evt?.pct === 'number' ? evt.pct : 50,
            },
          });
        }
      );

      this.abortFn = abort;
      const result = await promise;
      this.abortFn = null;

      if (!result?.ok || !result?.blob) {
        if (result?.reason === 'cancelled') {
          throw new Error('Image generation was cancelled.');
        }
        const rawErr =
          result?.message ||
          'Local image generation failed on this device. Try closing other GPU-intensive tabs or simplifying the prompt.';
        const isGpuFatal =
          result?.reason === 'webgpu_device_lost' ||
          isDeviceLostError(rawErr) ||
          isOutOfMemoryError(rawErr);

        if (isGpuFatal) {
          // Tear down dead WebGPU worker so the next run gets a clean GPUDevice
          this.resetWorker();
          this.setState({ loadedModel: null, isGenerating: false, genProgress: null });
          if (targetModel === 'sd-turbo' && allowSafeModeRetry && !this.safeModeForSdTurbo) {
            this.safeModeForSdTurbo = true;
            return runAttempt(false);
          }
        }
        throw new Error(rawErr);
      }

      const objectUrl = URL.createObjectURL(result.blob);
      return {
        blob: result.blob,
        objectUrl,
        prompt: trimmedPrompt,
        model: targetModel,
        seed: activeSeed,
        width: spec.width,
        height: spec.height,
        timeMs: typeof result.timeMs === 'number' ? result.timeMs : 0,
      };
    };

    try {
      return await runAttempt(true);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err || '');
      if (isDeviceLostError(rawMsg) || isOutOfMemoryError(rawMsg)) {
        this.resetWorker();
        this.setState({ loadedModel: null });
      }
      const msg = formatEngineError(err, 'An unexpected error occurred during local image generation.');
      this.setState({ lastError: msg });
      throw new Error(msg);
    } finally {
      this.abortFn = null;
      this.setState({
        isGenerating: false,
        genProgress: null,
        activeContext: null,
      });
    }
  }

  async abort() {
    if (this.abortFn) {
      await this.abortFn();
      return;
    }
    if (this.worker && this.state.isLoadingModel) {
      this.worker.postMessage({ id: `abort-${Date.now()}`, kind: 'abort' });
    }
  }

  async purgeCache() {
    const client = this.getOrCreateClient();
    await client.purgeAll();
    this.setState({
      loadedModel: null,
      downloadedModels: {
        'sd-turbo': false,
        'janus-pro-1b': false,
      },
      loadProgress: null,
    });
  }
}

export const sharedImageEngine = new SharedImageEngine();
