import React, { useState } from 'react';
import { Check, Copy, Crown, Loader2, Shield, Sparkles, X } from 'lucide-react';
import { extractVisibleMessageText } from '../lib/chatContent';
import { supabase } from '../lib/supabase';
import type { ChatMessage, UserProfile } from '../types/ababel';

interface ProfileModalProps {
  profile: UserProfile | null;
  userId: string;
  userEmail: string;
  onClose: () => void;
  onProfileUpdated: (profile: UserProfile) => void;
  onUpdateProfile: (userId: string, fullName: string) => Promise<UserProfile>;
}

export function ProfileModal({
  profile,
  userId,
  userEmail,
  onClose,
  onProfileUpdated,
  onUpdateProfile,
}: ProfileModalProps) {
  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await onUpdateProfile(userId, fullName.trim() || 'User');
      onProfileUpdated(updated);

      if (newPassword.trim()) {
        if (newPassword.trim().length < 8) {
          throw new Error('New password must be at least 8 characters.');
        }
        if (supabase) {
          const { error: pwErr } = await supabase.auth.updateUser({
            password: newPassword.trim(),
          });
          if (pwErr) throw pwErr;
        }
        setNewPassword('');
      }
      setMessage('Account settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save account settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#191627] border border-slate-200 dark:border-slate-800 shadow-2xl p-6">
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Account & Profile
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
        {message && (
          <div className="mb-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/50 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            {message}
          </div>
        )}

        <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Display name
            </label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500/35"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Email address
            </label>
            <input
              type="email"
              disabled
              value={userEmail}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 px-3.5 py-2.5 text-sm text-slate-500 dark:text-slate-400"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Change password (optional)
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Leave blank to keep current password"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500/35"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#311B92] to-[#5B4BFF] text-white text-xs font-semibold hover:brightness-110 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Save changes</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ShareModal({
  title,
  messages,
  onClose,
}: {
  title: string;
  messages: ChatMessage[];
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const transcript =
    messages.length > 0
      ? `# ${title}\n\n${messages
          .map((m) => `**${m.role === 'user' ? 'You' : 'ABABEL AI'}:**\n${extractVisibleMessageText(m.content)}`)
          .join('\n\n---\n\n')}`
      : `ABABEL AI Workspace — ${window.location.origin}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(transcript);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-[#191627] border border-slate-200 dark:border-slate-800 shadow-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Share Conversation
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
          Your conversations are private by default with Row Level Security. Copy the formatted
          transcript below to share safely.
        </p>

        <textarea
          readOnly
          rows={7}
          value={transcript}
          className="w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-3.5 text-xs font-mono text-slate-700 dark:text-slate-200 focus:outline-none"
        />

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#6D28D9] to-[#3B82F6] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy transcript'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function UpgradeModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs">
      <div className="w-full max-w-2xl rounded-3xl bg-white dark:bg-[#191627] border border-slate-200 dark:border-slate-800 shadow-2xl p-6 sm:p-8">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-600 to-blue-500 text-white flex items-center justify-center">
              <Crown className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                ABABEL AI Plans
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Compare workspace capabilities
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-5">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              For individual builders
            </div>
            <div className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
              Starter Workspace
            </div>
            <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              $0 <span className="text-xs font-normal text-slate-500">/ month</span>
            </div>
            <ul className="mt-4 space-y-2 text-xs text-slate-600 dark:text-slate-300">
              <li className="flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-violet-500" />
                <span>Groq-powered Llama 3.3 & Mixtral chat</span>
              </li>
              <li className="flex items-center gap-2">
                <Shield className="w-3.5 h-3.5 text-violet-500" />
                <span>Private Supabase Auth & RLS storage</span>
              </li>
              <li className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-violet-500" />
                <span>Unlimited local WebGPU image generation</span>
              </li>
            </ul>
            <div className="mt-5 py-2 text-center rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
              Active Plan
            </div>
          </div>

          <div className="rounded-2xl border border-violet-300 dark:border-violet-700 bg-violet-50/40 dark:bg-violet-950/25 p-5">
            <div className="text-xs font-semibold text-violet-600 dark:text-violet-400">
              For scaling teams
            </div>
            <div className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
              ABABEL Studio Pro
            </div>
            <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              $19 <span className="text-xs font-normal text-slate-500">/ month</span>
            </div>
            <ul className="mt-4 space-y-2 text-xs text-slate-600 dark:text-slate-300">
              <li className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Higher API rate quotas & priority routing</span>
              </li>
              <li className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>100 GB private team file & asset vault</span>
              </li>
              <li className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Shared prompt libraries & workspace audit logs</span>
              </li>
            </ul>
            <button
              type="button"
              onClick={onClose}
              className="mt-5 w-full py-2 rounded-xl bg-gradient-to-r from-[#6D28D9] to-[#3B82F6] text-white text-xs font-semibold hover:brightness-110 cursor-pointer"
            >
              Billing Coming Soon
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
