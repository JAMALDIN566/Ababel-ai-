import React, { useState } from 'react';
import {
  Download,
  Image as ImageIcon,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { formatRelativeTime } from '../lib/formatters';
import type { GeneratedImageRecord } from '../types/ababel';

interface LibraryViewProps {
  images: GeneratedImageRecord[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onDeleteImage: (record: GeneratedImageRecord) => Promise<void>;
  onOpenImageStudio: (prompt?: string) => void;
}

export function LibraryView({
  images,
  loading,
  error,
  onRefresh,
  onDeleteImage,
  onOpenImageStudio,
}: LibraryViewProps) {
  const [filter, setFilter] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const filtered = filter.trim()
    ? images.filter(
        (img) =>
          img.prompt.toLowerCase().includes(filter.trim().toLowerCase()) ||
          img.model_name.toLowerCase().includes(filter.trim().toLowerCase())
      )
    : images;

  const handleDelete = async (record: GeneratedImageRecord) => {
    setDeletingId(record.id);
    setActionError(null);
    try {
      await onDeleteImage(record);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete image.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Library
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Private generated images saved to your ABABEL AI account.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenImageStudio()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-[#311B92] to-[#5B4BFF] text-white text-xs font-semibold shadow-sm hover:brightness-110 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Generate Image</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter saved images by prompt or model..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#181526] pl-10 pr-4 py-2 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/30"
            />
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#181526] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Refresh
          </button>
        </div>

        {(error || actionError) && (
          <div className="rounded-2xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/40 p-4 text-xs text-red-700 dark:text-red-300">
            {actionError || error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((item) => (
              <div
                key={item}
                className="h-72 rounded-2xl bg-white/80 dark:bg-slate-800/40 animate-pulse border border-slate-200/70 dark:border-slate-800"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#181526]/80 p-10 text-center">
            <div className="w-12 h-12 rounded-2xl bg-violet-100 dark:bg-violet-950/60 text-violet-600 dark:text-violet-300 flex items-center justify-center mx-auto mb-3">
              <ImageIcon className="w-6 h-6" />
            </div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {filter.trim() ? 'No matching images found' : 'Your Library is empty'}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              {filter.trim()
                ? 'Try clearing your search query to view all saved creations.'
                : 'Generate images locally with WebGPU and save your favorites privately to your account.'}
            </p>
            {!filter.trim() && (
              <button
                type="button"
                onClick={() => onOpenImageStudio()}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#6D28D9] to-[#3B82F6] text-white text-xs font-semibold cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Open Image Studio</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map((item) => (
              <article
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
                    <ImageIcon className="w-7 h-7 text-slate-400" />
                  )}
                </div>
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 line-clamp-2 leading-relaxed">
                      {item.prompt}
                    </p>
                    <div className="mt-2 text-[11px] text-slate-400 tabular-nums">
                      {item.model_name} · {item.width}×{item.height} ·{' '}
                      {formatRelativeTime(item.created_at)}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {item.signedUrl && (
                        <a
                          href={item.signedUrl}
                          download={`ababel-${item.id}.png`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                        >
                          <Download className="w-3 h-3" />
                          <span>Download</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenImageStudio(item.prompt)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-violet-600 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-950/40 cursor-pointer"
                      >
                        Remix
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={deletingId === item.id}
                      onClick={() => void handleDelete(item)}
                      aria-label="Delete image"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
