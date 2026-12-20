import React, { useEffect, useState } from 'react';
import type { ModelId } from 'web-txt2img';
import {
  AlertTriangle,
  BookmarkCheck,
  CloudUpload,
  Cpu,
  Download,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Shuffle,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { saveGeneratedImageToAccount } from '../lib/database';
import { formatBytes, formatRelativeTime } from '../lib/formatters';
import {
  MODEL_SPECS,
  sharedImageEngine,
  type ImageEngineState,
} from '../lib/imageEngine';
import type { GeneratedImageRecord } from '../types/ababel';

interface ImageStudioProps {
  userId: string;
  initialPrompt?: string;
  savedImages: GeneratedImageRecord[];
  onImageSaved: (record: GeneratedImageRecord) => void;
  onDeleteSavedImage: (record: GeneratedImageRecord) => Promise<void>;
  onBackToChat: () => void;
}

interface LocalResult {
  blob: Blob;
  objectUrl: string;
  prompt: string;
  model: ModelId;
  seed: number;
  width: number;
  height: number;
  timeMs: number;
  savedRecord: GeneratedImageRecord | null;
}

export function ImageStudio({
  userId,
  initialPrompt = '',
  savedImages,
  onImageSaved,
  onDeleteSavedImage,
  onBackToChat,
}: ImageStudioProps) {
  const [engineState, setEngineState] = useState<ImageEngineState>(() =>
    sharedImageEngine.getState()
  );
  const [selectedModel, setSelectedModel] = useState<ModelId>(
    () => sharedImageEngine.getState().loadedModel ?? 'sd-turbo'
  );

  const [prompt, setPrompt] = useState(initialPrompt);
  const [seed, setSeed] = useState<string>(() => String(Math.floor(Math.random() * 1_000_000)));

  const [error, setError] = useState<string | null>(null);
  const [localResult, setLocalResult] = useState<LocalResult | null>(null);
  const [isSavingToAccount, setIsSavingToAccount] = useState(false);
  const [saveConsentDismissed, setSaveConsentDismissed] = useState(false);

  const { capabilities, loadedModel, isLoadingModel, loadProgress, isGenerating, genProgress } =
    engineState;

  useEffect(() => {
    if (initialPrompt) {
      setPrompt(initialPrompt);
    }
  }, [initialPrompt]);

  useEffect(() => {
    const unsubscribe = sharedImageEngine.subscribe(() => {
      setEngineState(sharedImageEngine.getState());
    });
    void sharedImageEngine.detectCapabilities();
    return unsubscribe;
  }, []);

  useEffect(() => {
    return () => {
      if (localResult?.objectUrl) {
        URL.revokeObjectURL(localResult.objectUrl);
      }
    };
  }, [localResult?.objectUrl]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt || isGenerating || isLoadingModel) return;

    setError(null);
    setSaveConsentDismissed(false);

    const parsedSeed = Number.parseInt(seed, 10);
    const activeSeed = Number.isFinite(parsedSeed)
      ? Math.abs(parsedSeed)
      : Math.floor(Math.random() * 1_000_000);

    try {
      const result = await sharedImageEngine.generateImage({
        prompt: trimmedPrompt,
        model: selectedModel,
        seed: activeSeed,
        context: 'studio',
      });

      if (localResult?.objectUrl) {
        URL.revokeObjectURL(localResult.objectUrl);
      }

      setLocalResult({
        blob: result.blob,
        objectUrl: result.objectUrl,
        prompt: result.prompt,
        model: result.model,
        seed: result.seed,
        width: result.width,
        height: result.height,
        timeMs: result.timeMs,
        savedRecord: null,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred during local inference.'
      );
    }
  };

  const handleAbort = async () => {
    await sharedImageEngine.abort();
  };

  const handleDownloadLocal = () => {
    if (!localResult) return;
    const link = document.createElement('a');
    link.href = localResult.objectUrl;
    link.download = `ababel-${localResult.model}-${localResult.seed}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleSaveToAccount = async () => {
    if (!localResult || localResult.savedRecord || isSavingToAccount) return;
    setIsSavingToAccount(true);
    setError(null);
    try {
      const record = await saveGeneratedImageToAccount({
        userId,
        blob: localResult.blob,
        prompt: localResult.prompt,
        modelName: localResult.model,
        width: localResult.width,
        height: localResult.height,
        seed: localResult.seed,
      });
      setLocalResult((prev) => (prev ? { ...prev, savedRecord: record } : null));
      onImageSaved(record);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to save image to your private Supabase storage.'
      );
    } finally {
      setIsSavingToAccount(false);
    }
  };

  const handlePurgeCache = async () => {
    try {
      await sharedImageEngine.purgeCache();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clear browser model cache.');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Local WebGPU Image Studio
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Runs 100% locally in your browser using WebGPU and a background Web Worker. Nothing
              is uploaded unless you choose to save it.
            </p>
          </div>
          <button
            type="button"
            onClick={onBackToChat}
            className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#191627] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Back to Chat
          </button>
        </div>

        {/* Device & WebGPU Compatibility Banner */}
        {capabilities.checked && !capabilities.webgpu && (
          <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/90 dark:bg-amber-950/30 p-4 sm:p-5 flex items-start gap-3.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm text-amber-900 dark:text-amber-200 space-y-1">
              <div className="font-semibold">
                WebGPU is not available on this browser or device
              </div>
              <p className="text-amber-800/90 dark:text-amber-300/90 leading-relaxed">
                ABABEL AI runs image generation strictly on your own hardware and never falls back
                to external paid image APIs. To generate images locally, open this workspace in a
                WebGPU-enabled browser (Chrome/Edge 113+ on desktop with hardware acceleration, or
                Safari/Firefox Nightly with WebGPU enabled).
              </p>
              {capabilities.error && (
                <div className="font-mono text-[11px] text-amber-700 dark:text-amber-400">
                  Details: {capabilities.error}
                </div>
              )}
            </div>
          </div>
        )}

        {/* First-use model download notice */}
        <div className="rounded-2xl border border-violet-100 dark:border-violet-900/50 bg-white/85 dark:bg-[#181526]/90 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
            <div className="w-9 h-9 rounded-xl bg-violet-50 dark:bg-violet-950/70 text-violet-600 dark:text-violet-300 flex items-center justify-center shrink-0">
              <Cpu className="w-4 h-4" />
            </div>
            <div>
              <div className="font-semibold text-slate-900 dark:text-white">
                {capabilities.checked
                  ? capabilities.webgpu
                    ? `WebGPU ready${capabilities.shaderF16 ? ' (FP16 supported)' : ''}`
                    : 'WebGPU unavailable on current device'
                  : 'Checking browser WebGPU capabilities...'}
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                First-time generation downloads open-weights model files (~2.2–2.3 GB) and caches
                them locally in your browser.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handlePurgeCache()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>Clear model cache</span>
          </button>
        </div>

        {/* Main Studio Split */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Controls Column */}
          <form
            onSubmit={(e) => void handleGenerate(e)}
            className="lg:col-span-5 rounded-3xl bg-white dark:bg-[#181526] border border-slate-200/80 dark:border-slate-800 p-5 sm:p-6 shadow-xs space-y-5"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                Image prompt
              </label>
              <textarea
                rows={4}
                required
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe the image you want to create locally, e.g. A sunlit architectural studio with warm timber and indoor plants..."
                className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 p-3.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/35"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                Local model
              </label>
              <div className="space-y-2">
                {(Object.keys(MODEL_SPECS) as ModelId[]).map((modelKey) => {
                  const spec = MODEL_SPECS[modelKey];
                  const active = selectedModel === modelKey;
                  return (
                    <button
                      key={modelKey}
                      type="button"
                      disabled={isLoadingModel || isGenerating}
                      onClick={() => setSelectedModel(modelKey)}
                      className={`w-full text-left p-3 rounded-2xl border transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                        active
                          ? 'border-violet-400 bg-violet-50/70 dark:bg-violet-950/40'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">
                          {spec.name}
                        </span>
                        <span className="text-[11px] font-mono text-violet-600 dark:text-violet-400 tabular-nums">
                          {spec.width}×{spec.height}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {spec.summary} · {spec.sizeLabel}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                Seed
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  value={seed}
                  onChange={(e) => setSeed(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/60 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500/35"
                />
                <button
                  type="button"
                  onClick={() => setSeed(String(Math.floor(Math.random() * 1_000_000)))}
                  title="Randomize seed"
                  aria-label="Randomize seed"
                  className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Shuffle className="w-4 h-4" />
                </button>
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300 flex items-start justify-between gap-2">
                <span>{error}</span>
                <button type="button" onClick={() => setError(null)} className="shrink-0">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={
                  !capabilities.webgpu ||
                  isLoadingModel ||
                  isGenerating ||
                  !prompt.trim()
                }
                className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#311B92] via-[#5B4BFF] to-[#3B82F6] text-white text-sm font-semibold shadow-sm hover:brightness-110 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {isLoadingModel || isGenerating ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>
                  {isLoadingModel
                    ? 'Downloading model...'
                    : isGenerating
                      ? 'Generating locally...'
                      : loadedModel === selectedModel
                        ? 'Generate image'
                        : 'Load model & generate'}
                </span>
              </button>

              {(isLoadingModel || isGenerating) && (
                <button
                  type="button"
                  onClick={() => void handleAbort()}
                  title={isLoadingModel ? 'Cancel model download' : 'Cancel generation'}
                  className="px-3 py-2.5 rounded-xl border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  <Square className="w-4 h-4" />
                </button>
              )}
            </div>
          </form>

          {/* Preview & Progress Column */}
          <div className="lg:col-span-7 rounded-3xl bg-white dark:bg-[#181526] border border-slate-200/80 dark:border-slate-800 p-5 sm:p-6 shadow-xs flex flex-col">
            {/* Progress bars */}
            {isLoadingModel && loadProgress && (
              <div className="mb-5 rounded-2xl bg-violet-50/70 dark:bg-violet-950/30 border border-violet-100 dark:border-violet-900/50 p-4 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-violet-900 dark:text-violet-200">
                  <span className="truncate">{loadProgress.message}</span>
                  <span className="font-mono tabular-nums shrink-0">{loadProgress.pct}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-violet-200/70 dark:bg-violet-900/50 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-violet-600 to-blue-500 transition-all duration-200"
                    style={{ width: `${Math.min(100, Math.max(2, loadProgress.pct))}%` }}
                  />
                </div>
                {typeof loadProgress.bytesDownloaded === 'number' &&
                  typeof loadProgress.totalBytesExpected === 'number' && (
                    <div className="text-[11px] font-mono tabular-nums text-violet-700/80 dark:text-violet-300/80">
                      {formatBytes(loadProgress.bytesDownloaded)} /{' '}
                      {formatBytes(loadProgress.totalBytesExpected)}
                    </div>
                  )}
              </div>
            )}

            {isGenerating && genProgress && (
              <div className="mb-5 rounded-2xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-100 dark:border-sky-900/50 p-4 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-sky-900 dark:text-sky-200">
                  <span className="capitalize">Phase: {genProgress.phase.replace(/_/g, ' ')}</span>
                  <span className="font-mono tabular-nums">{genProgress.pct}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-sky-200/70 dark:bg-sky-900/50 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-indigo-500 to-sky-500 transition-all duration-200"
                    style={{ width: `${Math.min(100, Math.max(4, genProgress.pct))}%` }}
                  />
                </div>
              </div>
            )}

            {/* Canvas / Image Output */}
            {localResult ? (
              <div className="space-y-4">
                <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 flex items-center justify-center">
                  <img
                    src={localResult.objectUrl}
                    alt={localResult.prompt}
                    referrerPolicy="no-referrer"
                    className="w-full max-h-[460px] object-contain"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <div>
                    Model: <span className="font-medium text-slate-800 dark:text-slate-200">{localResult.model}</span>
                    {' · '}
                    Seed: <span className="font-mono tabular-nums">{localResult.seed}</span>
                    {localResult.timeMs > 0 && (
                      <>
                        {' · '}
                        <span className="font-mono tabular-nums">
                          {(localResult.timeMs / 1000).toFixed(1)}s
                        </span>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleDownloadLocal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download PNG</span>
                  </button>
                </div>

                {/* Explicit Consent Prompt for Saving to Private Supabase Storage */}
                {!localResult.savedRecord && !saveConsentDismissed && (
                  <div className="rounded-2xl border border-violet-200 dark:border-violet-800/70 bg-violet-50/70 dark:bg-violet-950/35 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-slate-700 dark:text-slate-200">
                      <div className="font-semibold">
                        Save this image to your ABABEL AI account?
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                        Images stay strictly on your device unless you choose to store them in your
                        private Supabase library.
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSaveConsentDismissed(true)}
                        className="px-3 py-1.5 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Keep local only
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveToAccount()}
                        disabled={isSavingToAccount}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#311B92] to-[#5B4BFF] text-white text-xs font-semibold hover:brightness-110 cursor-pointer disabled:opacity-60"
                      >
                        {isSavingToAccount ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CloudUpload className="w-3.5 h-3.5" />
                        )}
                        <span>Save to Account</span>
                      </button>
                    </div>
                  </div>
                )}

                {localResult.savedRecord && (
                  <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/80 dark:bg-emerald-950/30 px-4 py-3 flex items-center gap-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                    <BookmarkCheck className="w-4 h-4 shrink-0" />
                    <span>Saved privately to your ABABEL AI Library.</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="min-h-[340px] rounded-2xl border border-dashed border-slate-200 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-900/40 flex flex-col items-center justify-center p-8 text-center">
                <div className="w-12 h-12 rounded-2xl bg-violet-100/80 dark:bg-violet-950/60 text-violet-600 dark:text-violet-300 flex items-center justify-center mb-3">
                  <ImageIcon className="w-6 h-6" />
                </div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Ready for local generation
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm leading-relaxed">
                  Enter a prompt on the left and click Generate. Inference runs locally inside your
                  browser worker on WebGPU.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Saved Image Generation History */}
        <section className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Saved Image History
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {savedImages.length} saved
            </span>
          </div>

          {savedImages.length === 0 ? (
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/75 dark:bg-[#181526]/75 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No saved images yet. When you generate an image and click &ldquo;Save to
              Account&rdquo;, it will appear here and in your Library.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {savedImages.slice(0, 6).map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#181526] overflow-hidden shadow-xs flex flex-col"
                >
                  <div className="aspect-square bg-slate-100 dark:bg-slate-900 flex items-center justify-center overflow-hidden">
                    {item.signedUrl ? (
                      <img
                        src={item.signedUrl}
                        alt={item.prompt}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ImageIcon className="w-6 h-6 text-slate-400" />
                    )}
                  </div>
                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-100 line-clamp-2">
                        {item.prompt}
                      </p>
                      <div className="mt-1.5 text-[11px] text-slate-400 tabular-nums">
                        {item.model_name} · {formatRelativeTime(item.created_at)}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setPrompt(item.prompt)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Reuse prompt</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void onDeleteSavedImage(item).catch((err) =>
                            setError(
                              err instanceof Error ? err.message : 'Unable to delete saved image.'
                            )
                          );
                        }}
                        aria-label="Delete saved image"
                        className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
