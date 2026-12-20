import React, { useState } from 'react';
import { ExternalLink, Eye, EyeOff, KeyRound, Loader2, Mail, RefreshCw, ShieldCheck, User } from 'lucide-react';
import {
  isSupabaseConfigured,
  resolvedSupabasePublishableKey,
  resolvedSupabaseUrl,
  supabase,
} from '../lib/supabase';
import { AbabelLogo, HeroOrb } from './BrandMark';
import { CreatorsModal } from './CreatorsModal';

type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset';

interface AuthScreenProps {
  initialMode?: AuthMode;
  initialError?: string | null;
  onPasswordResetComplete?: () => void;
}

export function AuthScreen({
  initialMode = 'signin',
  initialError = null,
  onPasswordResetComplete,
}: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [isNetworkError, setIsNetworkError] = useState(false);
  const [resendingEmail, setResendingEmail] = useState(false);
  const [canResendConfirmation, setCanResendConfirmation] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(null);
  const [creatorsOpen, setCreatorsOpen] = useState(false);

  if (!isSupabaseConfigured || !supabase) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-gradient-to-br from-[#F4F1FD] via-[#FAF9FF] to-[#EEF4FF] dark:from-[#0C0A14] dark:via-[#120F1F] dark:to-[#0E1322]">
        <div className="w-full max-w-xl rounded-3xl bg-white/90 dark:bg-[#171424]/90 backdrop-blur-xl border border-violet-100 dark:border-violet-900/40 p-8 shadow-[0_24px_60px_-15px_rgba(79,70,229,0.16)]">
          <div className="flex items-center gap-3 mb-6">
            <AbabelLogo size={36} />
            <div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">ABABEL AI</h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Supabase environment configuration required
              </p>
            </div>
          </div>

          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-5">
            Connect your Supabase project to activate authentication, conversation history, file
            storage, and protected AI chat endpoints.
          </p>

          <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 p-4 text-xs font-mono space-y-1.5 text-slate-700 dark:text-slate-300 mb-6">
            <div>VITE_SUPABASE_URL=https://your-project.supabase.co</div>
            <div>VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...</div>
            <div>SUPABASE_URL=https://your-project.supabase.co</div>
            <div>SUPABASE_PUBLISHABLE_KEY=sb_publishable_...</div>
            <div>GROQ_API_KEY=gsk_...</div>
          </div>

          <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
            <span>
              Run <code className="font-mono">supabase/schema.sql</code> in the Supabase SQL Editor
              to create the database tables, RLS policies, profile trigger, and private storage
              buckets.
            </span>
          </div>
        </div>
      </div>
    );
  }

  const formatAuthError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : 'Authentication request failed.';
    if (/failed to fetch|networkerror|load failed/i.test(raw)) {
      setIsNetworkError(true);
      return `Unable to reach Supabase (${resolvedSupabaseUrl || 'unconfigured URL'}). Confirm your Supabase project is active (not paused), and check if your browser, ISP DNS, VPN, or ad-blocker is blocking *.supabase.co.`;
    }
    setIsNetworkError(false);
    return raw;
  };

  const handleTestConnection = async () => {
    if (!resolvedSupabaseUrl) return;
    setTestingConn(true);
    setNotice(null);
    try {
      const res = await fetch(`${resolvedSupabaseUrl}/auth/v1/health`, {
        method: 'GET',
      });
      if (res.ok) {
        setIsNetworkError(false);
        setError(null);
        setNotice(`Connected to ${resolvedSupabaseUrl} (HTTP ${res.status}). Try signing up again.`);
      } else {
        setError(`Supabase responded with HTTP ${res.status} at ${resolvedSupabaseUrl}. Check your project status and API key.`);
      }
    } catch {
      setError(
        `Browser network request to ${resolvedSupabaseUrl} was blocked or failed DNS resolution. Try enabling Secure DNS (1.1.1.1 or 8.8.8.8) in Chrome settings, disabling ad-blockers for this preview, or verifying your Supabase project URL.`
      );
    } finally {
      setTestingConn(false);
    }
  };

  const handleResendConfirmation = async () => {
    if (!supabase || !email.trim()) return;
    setResendingEmail(true);
    setError(null);
    try {
      const { error: resendErr } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim(),
        options: {
          emailRedirectTo: window.location.origin,
        },
      });
      if (resendErr) throw resendErr;
      setNotice('A fresh confirmation link has been sent to your email.');
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setResendingEmail(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCanResendConfirmation(false);

    if (!supabase) return;

    setLoading(true);
    try {
      if (mode === 'signin') {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInErr) {
          if (/email not confirmed/i.test(signInErr.message)) {
            setCanResendConfirmation(true);
          }
          throw signInErr;
        }
      } else if (mode === 'signup') {
        const trimmedName = fullName.trim();
        if (!trimmedName) {
          throw new Error('Please enter your full name.');
        }
        if (password.length < 8) {
          throw new Error('Password must be at least 8 characters long.');
        }

        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: trimmedName },
            emailRedirectTo: window.location.origin,
          },
        });
        if (signUpErr) throw signUpErr;

        if (!data.session) {
          setCanResendConfirmation(true);
          setNotice(
            'Account created! Check your email inbox to confirm your address before signing in.'
          );
          setMode('signin');
        }
      } else if (mode === 'forgot') {
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin,
        });
        if (resetErr) throw resetErr;
        setNotice('Password reset instructions have been sent to your email address.');
      } else if (mode === 'reset') {
        if (password.length < 8) {
          throw new Error('New password must be at least 8 characters long.');
        }
        if (password !== confirmPassword) {
          throw new Error('Passwords do not match.');
        }
        const { error: updateErr } = await supabase.auth.updateUser({ password });
        if (updateErr) throw updateErr;
        setNotice('Your password has been updated.');
        onPasswordResetComplete?.();
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!supabase) return;
    setError(null);
    setNotice(null);
    setGoogleLoading(true);
    try {
      // Pre-check whether Google OAuth is enabled in Supabase so users never get redirected to a raw JSON error page.
      if (resolvedSupabaseUrl && resolvedSupabasePublishableKey) {
        try {
          const settingsRes = await fetch(`${resolvedSupabaseUrl}/auth/v1/settings`, {
            method: 'GET',
            headers: { apikey: resolvedSupabasePublishableKey },
          });
          if (settingsRes.ok) {
            const settings = (await settingsRes.json()) as {
              external?: { google?: boolean };
            };
            if (settings?.external && settings.external.google === false) {
              setIsNetworkError(false);
              setError(
                'Google sign-in is not enabled in your Supabase project yet. Enable it under Supabase Dashboard → Authentication → Sign In / Providers → Google (add your Google OAuth Client ID & Secret), or sign in with Email & Password below.'
              );
              setGoogleLoading(false);
              return;
            }
          }
        } catch {
          // If settings pre-check cannot complete, continue to standard OAuth call
        }
      }

      const { data, error: oauthErr } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
          skipBrowserRedirect: true,
        },
      });
      if (oauthErr) throw oauthErr;
      if (!data?.url) {
        throw new Error('Could not start Google sign-in. Please use Email & Password.');
      }
      window.location.assign(data.url);
    } catch (err) {
      setError(formatAuthError(err));
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 sm:p-6 bg-gradient-to-br from-[#F4F1FD] via-[#FAF9FF] to-[#EEF3FF] dark:from-[#0C0A14] dark:via-[#120F1F] dark:to-[#0E1322]">
      <div className="w-full max-w-[440px] rounded-3xl bg-white/95 dark:bg-[#171425]/95 backdrop-blur-xl border border-violet-100/90 dark:border-violet-900/40 p-7 sm:p-9 shadow-[0_24px_65px_-16px_rgba(79,70,229,0.18)]">
        <div className="flex items-center justify-center gap-2.5 mb-5">
          <AbabelLogo size={32} />
          <span className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            ABABEL AI
          </span>
        </div>

        <div className="mb-5 scale-90">
          <HeroOrb />
        </div>

        <div className="text-center mb-6">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white mb-1.5">
            {mode === 'signin' && 'Welcome back'}
            {mode === 'signup' && 'Create your account'}
            {mode === 'forgot' && 'Reset your password'}
            {mode === 'reset' && 'Set a new password'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {mode === 'signin' && 'Sign in to access your chats, files, and local image studio.'}
            {mode === 'signup' && 'Start building, writing, and analyzing with ABABEL AI.'}
            {mode === 'forgot' && 'Enter your email to receive a secure recovery link.'}
            {mode === 'reset' && 'Choose a strong password for your ABABEL AI account.'}
          </p>
        </div>

        {(mode === 'signin' || mode === 'signup') && (
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
                setNotice(null);
              }}
              className={`py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mode === 'signin'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
                setNotice(null);
              }}
              className={`py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mode === 'signup'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Create account
            </button>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 space-y-2">
            <div>{error}</div>
            {canResendConfirmation && email.trim() && (
              <button
                type="button"
                onClick={() => void handleResendConfirmation()}
                disabled={resendingEmail}
                className="inline-flex items-center gap-1.5 font-semibold text-red-800 dark:text-red-200 underline cursor-pointer disabled:opacity-60"
              >
                {resendingEmail && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>Resend confirmation email</span>
              </button>
            )}
            {isNetworkError && resolvedSupabaseUrl && (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => void handleTestConnection()}
                  disabled={testingConn}
                  className="inline-flex items-center gap-1.5 font-semibold text-red-800 dark:text-red-200 underline cursor-pointer disabled:opacity-60"
                >
                  {testingConn ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3 h-3" />
                  )}
                  <span>Test connection</span>
                </button>
                <a
                  href={`${resolvedSupabaseUrl}/auth/v1/health`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-red-700 dark:text-red-300 underline"
                >
                  <span>Open health URL</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
          </div>
        )}

        {notice && (
          <div className="mb-4 rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 space-y-1.5">
            <div>{notice}</div>
            {canResendConfirmation && email.trim() && (
              <button
                type="button"
                onClick={() => void handleResendConfirmation()}
                disabled={resendingEmail}
                className="inline-flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-200 underline cursor-pointer disabled:opacity-60"
              >
                {resendingEmail && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>Resend confirmation email</span>
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'signup' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Full name
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Alex Carter"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/70 pl-10 pr-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/40 focus:border-violet-500"
                />
              </div>
            </div>
          )}

          {mode !== 'reset' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Email address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/70 pl-10 pr-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/40 focus:border-violet-500"
                />
              </div>
            </div>
          )}

          {mode !== 'forgot' && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {mode === 'reset' ? 'New password' : 'Password'}
                </label>
                {mode === 'signin' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setError(null);
                      setNotice(null);
                    }}
                    className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/70 pl-10 pr-10 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/40 focus:border-violet-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}

          {mode === 'reset' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Confirm new password
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/70 pl-10 pr-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/40 focus:border-violet-500"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#311B92] via-[#4F46E5] to-[#6366F1] text-white text-sm font-semibold shadow-sm hover:opacity-95 transition-opacity disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === 'signin' && 'Sign in'}
            {mode === 'signup' && 'Create account'}
            {mode === 'forgot' && 'Send reset link'}
            {mode === 'reset' && 'Update password'}
          </button>
        </form>

        {(mode === 'signin' || mode === 'signup') && (
          <>
            <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
              <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
              <span>or</span>
              <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
            </div>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={googleLoading}
              className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/60 hover:bg-slate-50 dark:hover:bg-slate-800/80 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
            >
              {googleLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
              )}
              <span>Continue with Google</span>
            </button>
          </>
        )}

        {(mode === 'forgot' || mode === 'reset') && (
          <div className="mt-5 text-center">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
                setNotice(null);
              }}
              className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline"
            >
              Back to sign in
            </button>
          </div>
        )}
      </div>

      <div className="mt-5 text-center">
        <button
          type="button"
          onClick={() => setCreatorsOpen(true)}
          className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-violet-600 dark:hover:text-violet-300 underline-offset-4 hover:underline transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40 rounded px-1 py-0.5"
        >
          Meet the Creators
        </button>
      </div>

      <CreatorsModal open={creatorsOpen} onClose={() => setCreatorsOpen(false)} />
    </div>
  );
}
