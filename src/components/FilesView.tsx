import React, { useRef, useState } from 'react';
import {
  Download,
  FileCode2,
  FileImage,
  FileText,
  FolderOpen,
  Loader2,
  MessageSquarePlus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { getSignedFileUrl, uploadUserFile } from '../lib/database';
import { formatBytes, formatRelativeTime } from '../lib/formatters';
import type { UserFileRecord } from '../types/ababel';

interface FilesViewProps {
  userId: string;
  files: UserFileRecord[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onFileAdded: (file: UserFileRecord) => void;
  onDeleteFile: (record: UserFileRecord) => Promise<void>;
  onAskAboutFile: (promptText: string) => void;
}

export function FilesView({
  userId,
  files,
  loading,
  error,
  onRefresh,
  onFileAdded,
  onDeleteFile,
  onAskAboutFile,
}: FilesViewProps) {
  const [filter, setFilter] = useState('');
  const [uploading, setUploading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filtered = filter.trim()
    ? files.filter(
        (f) =>
          f.file_name.toLowerCase().includes(filter.trim().toLowerCase()) ||
          f.mime_type.toLowerCase().includes(filter.trim().toLowerCase())
      )
    : files;

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploading(true);
    setActionError(null);
    try {
      const record = await uploadUserFile(userId, file);
      onFileAdded(record);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (record: UserFileRecord) => {
    setBusyId(record.id);
    setActionError(null);
    try {
      const signedUrl = await getSignedFileUrl(record.storage_path);
      const link = document.createElement('a');
      link.href = signedUrl;
      link.download = record.file_name;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to download file.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (record: UserFileRecord) => {
    setBusyId(record.id);
    setActionError(null);
    try {
      await onDeleteFile(record);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete file.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAsk = async (record: UserFileRecord) => {
    setBusyId(record.id);
    setActionError(null);
    try {
      if (record.mime_type.startsWith('text/') || record.mime_type === 'application/json') {
        const signedUrl = await getSignedFileUrl(record.storage_path);
        const res = await fetch(signedUrl);
        const text = await res.text();
        onAskAboutFile(
          `Please review and summarize the following file (${record.file_name}):\n\n${text.slice(
            0,
            6000
          )}`
        );
      } else {
        onAskAboutFile(
          `Let's work on my uploaded file "${record.file_name}" (${record.mime_type}, ${formatBytes(
            record.size_bytes
          )}).`
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to load file content.');
    } finally {
      setBusyId(null);
    }
  };

  const renderIcon = (mime: string) => {
    if (mime.startsWith('image/')) return <FileImage className="w-4 h-4 text-violet-500" />;
    if (mime === 'application/json' || mime === 'text/csv')
      return <FileCode2 className="w-4 h-4 text-sky-500" />;
    return <FileText className="w-4 h-4 text-indigo-500" />;
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Files
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Private documents, datasets, and assets stored securely in your Supabase bucket (max 10
              MB per file).
            </p>
          </div>
          <div>
            <input
              ref={inputRef}
              type="file"
              accept=".txt,.md,.csv,.json,.pdf,.png,.jpg,.jpeg,.webp"
              onChange={(e) => void handleUpload(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-[#311B92] to-[#5B4BFF] text-white text-xs font-semibold shadow-sm hover:brightness-110 cursor-pointer disabled:opacity-60"
            >
              {uploading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              <span>{uploading ? 'Uploading...' : 'Upload File'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search uploaded files..."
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
          <div className="space-y-2.5">
            {[1, 2, 3].map((row) => (
              <div
                key={row}
                className="h-14 rounded-2xl bg-white/80 dark:bg-slate-800/40 animate-pulse border border-slate-200/70 dark:border-slate-800"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#181526]/80 p-10 text-center">
            <div className="w-12 h-12 rounded-2xl bg-violet-100 dark:bg-violet-950/60 text-violet-600 dark:text-violet-300 flex items-center justify-center mx-auto mb-3">
              <FolderOpen className="w-6 h-6" />
            </div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {filter.trim() ? 'No matching files' : 'No files uploaded yet'}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              Upload TXT, Markdown, CSV, JSON, PDF, or image files to manage them here or attach
              them directly inside chat.
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#181526] overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">File name</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4 text-right">Size</th>
                    <th className="py-3 px-4 text-right">Uploaded</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {filtered.map((file) => (
                    <tr
                      key={file.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                        <div className="flex items-center gap-2.5 max-w-[260px]">
                          {renderIcon(file.mime_type)}
                          <span className="truncate">{file.file_name}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-500 dark:text-slate-400 font-mono text-[11px]">
                        {file.mime_type}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {formatBytes(file.size_bytes)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {formatRelativeTime(file.created_at)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === file.id}
                            onClick={() => void handleAsk(file)}
                            title="Discuss in Chat"
                            className="p-1.5 rounded-lg text-violet-600 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-950/40 cursor-pointer disabled:opacity-50"
                          >
                            <MessageSquarePlus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === file.id}
                            onClick={() => void handleDownload(file)}
                            title="Download"
                            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === file.id}
                            onClick={() => void handleDelete(file)}
                            title="Delete"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
