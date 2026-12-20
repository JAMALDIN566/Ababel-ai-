import type { ModelId } from 'web-txt2img';

export type FileDownloadStatus = 'pending' | 'downloading' | 'verifying' | 'verified';

export type ModelLoadPhase = 'probing' | 'downloading' | 'initializing' | 'ready';

export interface FileDownloadProgress {
  url: string;
  label: string;
  bytesDownloaded: number;
  totalBytes: number;
  pct: number;
  status: FileDownloadStatus;
}

export interface LoadProgressState {
  pct: number;
  message: string;
  phase?: ModelLoadPhase;
  bytesDownloaded?: number;
  totalBytesExpected?: number;
  speedBps?: number;
  etaSeconds?: number;
  files?: FileDownloadProgress[];
}

export interface ModelAssetSpec {
  url: string;
  label: string;
}

const SD_TURBO_BASE = 'https://huggingface.co/schmuell/sd-turbo-ort-web/resolve/main';
const JANUS_PRO_BASE = 'https://huggingface.co/onnx-community/Janus-Pro-1B-ONNX/resolve/main';

export function getRequiredModelAssets(
  modelId: ModelId,
  fp16Supported = true
): ModelAssetSpec[] {
  if (modelId === 'sd-turbo') {
    return [
      { url: `${SD_TURBO_BASE}/unet/model.onnx`, label: 'unet/model.onnx' },
      { url: `${SD_TURBO_BASE}/text_encoder/model.onnx`, label: 'text_encoder/model.onnx' },
      { url: `${SD_TURBO_BASE}/vae_decoder/model.onnx`, label: 'vae_decoder/model.onnx' },
    ];
  }

  if (fp16Supported) {
    return [
      {
        url: `${JANUS_PRO_BASE}/onnx/prepare_inputs_embeds_q4.onnx`,
        label: 'prepare_inputs_embeds_q4.onnx',
      },
      {
        url: `${JANUS_PRO_BASE}/onnx/language_model_q4f16.onnx`,
        label: 'language_model_q4f16.onnx',
      },
      { url: `${JANUS_PRO_BASE}/onnx/lm_head_fp16.onnx`, label: 'lm_head_fp16.onnx' },
      { url: `${JANUS_PRO_BASE}/onnx/gen_head_fp16.onnx`, label: 'gen_head_fp16.onnx' },
      {
        url: `${JANUS_PRO_BASE}/onnx/gen_img_embeds_fp16.onnx`,
        label: 'gen_img_embeds_fp16.onnx',
      },
      { url: `${JANUS_PRO_BASE}/onnx/image_decode.onnx`, label: 'image_decode.onnx' },
    ];
  }

  return [
    {
      url: `${JANUS_PRO_BASE}/onnx/prepare_inputs_embeds.onnx`,
      label: 'prepare_inputs_embeds.onnx',
    },
    { url: `${JANUS_PRO_BASE}/onnx/language_model_q4.onnx`, label: 'language_model_q4.onnx' },
    { url: `${JANUS_PRO_BASE}/onnx/lm_head.onnx`, label: 'lm_head.onnx' },
    { url: `${JANUS_PRO_BASE}/onnx/gen_head.onnx`, label: 'gen_head.onnx' },
    { url: `${JANUS_PRO_BASE}/onnx/gen_img_embeds.onnx`, label: 'gen_img_embeds.onnx' },
    { url: `${JANUS_PRO_BASE}/onnx/image_decode.onnx`, label: 'image_decode.onnx' },
  ];
}

export function extractAssetLabel(url: string): string {
  try {
    const clean = url.split('?')[0].split('#')[0];
    const parts = clean.split('/').filter(Boolean);
    if (parts.length >= 2) {
      const last = parts[parts.length - 1];
      const parent = parts[parts.length - 2];
      return parent === 'onnx' ? last : `${parent}/${last}`;
    }
    return parts[parts.length - 1] || url;
  } catch {
    return url;
  }
}

export function computeExactPercentage(
  downloadedBytes: number,
  totalBytes: number,
  isVerifiedComplete: boolean
): number {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
    return isVerifiedComplete ? 100 : 0;
  }
  const safeDownloaded = Math.max(0, Math.min(totalBytes, downloadedBytes));
  if (isVerifiedComplete && safeDownloaded >= totalBytes) {
    return 100;
  }
  const raw = Math.floor((safeDownloaded / totalBytes) * 100);
  // Never show 100% until all chunks/files are verified; never jump to 99% prematurely.
  return Math.max(0, Math.min(99, raw));
}

interface TrackedFileState {
  url: string;
  label: string;
  totalBytes: number;
  verifiedCachedBytes: number;
  inFlightChunks: Map<number, number>;
  highWaterBytes: number;
  highWaterPct: number;
  status: FileDownloadStatus;
  verified: boolean;
}

export class DownloadSessionTracker {
  private readonly modelId: ModelId;
  private readonly files = new Map<string, TrackedFileState>();
  private overallHighWaterBytes = 0;
  private overallHighWaterPct = 0;
  private activeDownloadStartMs: number | null = null;
  private netSessionBytesDownloaded = 0;
  private phase: ModelLoadPhase = 'probing';
  private ready = false;
  private customStatusMessage: string | null = null;

  constructor(modelId: ModelId) {
    this.modelId = modelId;
  }

  registerFile(params: {
    url: string;
    label?: string;
    totalBytes: number;
    verifiedCachedBytes?: number;
    verified?: boolean;
  }): void {
    const totalBytes = Math.max(0, Math.floor(params.totalBytes));
    const existing = this.files.get(params.url);
    if (existing) {
      if (totalBytes > 0 && existing.totalBytes === 0) {
        existing.totalBytes = totalBytes;
      }
      if (params.verified) {
        existing.verified = true;
        existing.status = 'verified';
        existing.verifiedCachedBytes = existing.totalBytes;
        existing.inFlightChunks.clear();
        existing.highWaterBytes = existing.totalBytes;
        existing.highWaterPct = 100;
      }
      return;
    }

    const verified = Boolean(params.verified) && totalBytes > 0;
    const cached = verified
      ? totalBytes
      : Math.max(0, Math.min(totalBytes, Math.floor(params.verifiedCachedBytes ?? 0)));
    const initialPct = computeExactPercentage(cached, totalBytes, verified);

    this.files.set(params.url, {
      url: params.url,
      label: params.label || extractAssetLabel(params.url),
      totalBytes,
      verifiedCachedBytes: cached,
      inFlightChunks: new Map(),
      highWaterBytes: cached,
      highWaterPct: initialPct,
      status: verified ? 'verified' : 'pending',
      verified,
    });
  }

  hasFile(url: string): boolean {
    return this.files.has(url);
  }

  setPhase(phase: ModelLoadPhase, message?: string): void {
    this.phase = phase;
    if (message !== undefined) {
      this.customStatusMessage = message;
    }
    if (phase === 'ready') {
      this.ready = true;
    }
  }

  markFileDownloading(url: string): void {
    const file = this.files.get(url);
    if (!file || file.verified) return;
    if (this.activeDownloadStartMs === null) {
      this.activeDownloadStartMs = Date.now();
    }
    file.status = 'downloading';
  }

  updateChunkInFlight(
    url: string,
    chunkIdx: number,
    bytesReceivedInAttempt: number,
    deltaForSpeed: number
  ): void {
    const file = this.files.get(url);
    if (!file || file.verified) return;
    if (this.activeDownloadStartMs === null) {
      this.activeDownloadStartMs = Date.now();
    }
    file.status = 'downloading';
    if (bytesReceivedInAttempt <= 0) {
      file.inFlightChunks.delete(chunkIdx);
    } else {
      file.inFlightChunks.set(chunkIdx, bytesReceivedInAttempt);
    }
    if (deltaForSpeed > 0) {
      this.netSessionBytesDownloaded += deltaForSpeed;
    }
  }

  markChunkSaved(url: string, chunkIdx: number, chunkLength: number): void {
    const file = this.files.get(url);
    if (!file || file.verified) return;
    file.inFlightChunks.delete(chunkIdx);
    file.verifiedCachedBytes = Math.min(file.totalBytes, file.verifiedCachedBytes + chunkLength);
    file.highWaterBytes = Math.max(file.highWaterBytes, file.verifiedCachedBytes);
  }

  markFileVerifying(url: string): void {
    const file = this.files.get(url);
    if (!file || file.verified) return;
    file.status = 'verifying';
  }

  markFileVerified(url: string): void {
    const file = this.files.get(url);
    if (!file) return;
    file.inFlightChunks.clear();
    file.verifiedCachedBytes = file.totalBytes;
    file.highWaterBytes = file.totalBytes;
    file.highWaterPct = 100;
    file.verified = true;
    file.status = 'verified';
  }

  areAllFilesVerified(): boolean {
    if (this.files.size === 0) return false;
    for (const file of this.files.values()) {
      if (!file.verified) return false;
    }
    return true;
  }

  getSnapshot(nowMs = Date.now()): LoadProgressState {
    let totalExpectedBytes = 0;
    let rawDownloadedSum = 0;
    const fileSnapshots: FileDownloadProgress[] = [];
    const activeLabels: string[] = [];

    for (const file of this.files.values()) {
      totalExpectedBytes += file.totalBytes;

      let fileRaw = file.verifiedCachedBytes;
      for (const inFlight of file.inFlightChunks.values()) {
        fileRaw += inFlight;
      }
      const clampedFileBytes = file.verified
        ? file.totalBytes
        : Math.max(0, Math.min(file.totalBytes, fileRaw));

      // Per-file monotonic guard prevents a retried chunk reset from ticking backwards
      file.highWaterBytes = file.verified
        ? file.totalBytes
        : Math.max(file.highWaterBytes, clampedFileBytes);

      const filePct = computeExactPercentage(file.highWaterBytes, file.totalBytes, file.verified);
      file.highWaterPct = file.verified ? 100 : Math.max(file.highWaterPct, filePct);

      rawDownloadedSum += file.highWaterBytes;

      if (file.status === 'downloading' || file.status === 'verifying') {
        activeLabels.push(file.label);
      }

      fileSnapshots.push({
        url: file.url,
        label: file.label,
        bytesDownloaded: file.highWaterBytes,
        totalBytes: file.totalBytes,
        pct: file.highWaterPct,
        status: file.status,
      });
    }

    const allVerified = this.areAllFilesVerified();
    const clampedOverall = allVerified
      ? totalExpectedBytes
      : Math.max(0, Math.min(totalExpectedBytes, rawDownloadedSum));

    this.overallHighWaterBytes = allVerified
      ? totalExpectedBytes
      : Math.max(this.overallHighWaterBytes, clampedOverall);

    const isComplete = allVerified && this.ready;
    const computedPct = computeExactPercentage(
      this.overallHighWaterBytes,
      totalExpectedBytes,
      isComplete
    );
    this.overallHighWaterPct = isComplete
      ? 100
      : Math.max(this.overallHighWaterPct, computedPct);

    let speedBps: number | undefined;
    let etaSeconds: number | undefined;
    if (
      !allVerified &&
      this.activeDownloadStartMs !== null &&
      this.netSessionBytesDownloaded > 0
    ) {
      const elapsedSec = Math.max(0.5, (nowMs - this.activeDownloadStartMs) / 1000);
      speedBps = this.netSessionBytesDownloaded / elapsedSec;
      const remainingBytes = Math.max(0, totalExpectedBytes - this.overallHighWaterBytes);
      if (speedBps > 1024) {
        etaSeconds = Math.ceil(remainingBytes / speedBps);
      }
    }

    const modelName = this.modelId === 'sd-turbo' ? 'SD-Turbo' : 'Janus-Pro 1B';
    let message: string;
    if (isComplete) {
      message = `${modelName} downloaded and ready`;
    } else if (allVerified) {
      message = this.customStatusMessage || `Initializing ${modelName} on WebGPU...`;
    } else if (this.phase === 'probing') {
      message = this.customStatusMessage || `Checking ${modelName} files...`;
    } else if (activeLabels.length === 1) {
      const speedText =
        speedBps && speedBps >= 50 * 1024
          ? ` (${(speedBps / (1024 * 1024)).toFixed(1)} MB/s)`
          : '';
      message = `Downloading ${activeLabels[0]}${speedText}...`;
    } else if (activeLabels.length > 1) {
      const speedText =
        speedBps && speedBps >= 50 * 1024
          ? ` (${(speedBps / (1024 * 1024)).toFixed(1)} MB/s)`
          : '';
      message = `Downloading ${modelName} (${activeLabels.length} files)${speedText}...`;
    } else {
      message = this.customStatusMessage || `Downloading ${modelName}...`;
    }

    return {
      pct: this.overallHighWaterPct,
      message,
      phase: isComplete ? 'ready' : allVerified ? 'initializing' : this.phase,
      bytesDownloaded: this.overallHighWaterBytes,
      totalBytesExpected: totalExpectedBytes,
      speedBps,
      etaSeconds,
      files: fileSnapshots,
    };
  }
}
