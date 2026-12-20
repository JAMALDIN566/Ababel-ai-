import React, { useEffect, useState } from 'react';
import { ArrowLeft, Mail, Moon, Sun } from 'lucide-react';
import { AbabelLogo } from './BrandMark';

const EFFECTIVE_DATE = 'December 20, 2026';

interface PrivacyPolicyPageProps {
  onNavigateHome?: () => void;
}

const SECTION_LINKS = [
  { id: 'data-collected', label: 'Data Collected' },
  { id: 'supabase', label: 'Supabase' },
  { id: 'third-party-ai', label: 'AI Services' },
  { id: 'security-retention', label: 'Retention & Rights' },
  { id: 'contact', label: 'Contact' },
] as const;

export function PrivacyPolicyPage({ onNavigateHome }: PrivacyPolicyPageProps) {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light';
    return localStorage.getItem('ababel_theme') === 'dark' ? 'dark' : 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('ababel_theme', theme);
    } catch {
      // Ignore storage access errors in restricted browsing modes
    }
  }, [theme]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Privacy Policy — ABABEL AI';
    return () => {
      document.title = previousTitle;
    };
  }, []);

  const handleGoHome = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (onNavigateHome && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      onNavigateHome();
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#F4F1FD] via-[#FAF9FF] to-[#EEF3FF] dark:from-[#0C0A14] dark:via-[#120F1F] dark:to-[#0E1322] text-slate-900 dark:text-slate-100">
      {/* Top Bar — 3-zone contract */}
      <header className="sticky top-0 z-30 border-b border-violet-100/80 dark:border-white/10 bg-white/80 dark:bg-[#120F1F]/80 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            onClick={handleGoHome}
            className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40 rounded-md"
          >
            <AbabelLogo size={28} />
            <span>ABABEL AI</span>
          </a>

          <nav
            aria-label="Privacy Policy sections"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            {SECTION_LINKS.map((link) => (
              <a
                key={link.id}
                href={`#${link.id}`}
                className="hover:text-violet-700 dark:hover:text-violet-300 transition-colors whitespace-nowrap shrink-0"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white/80 dark:bg-slate-900/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <a
              href="/"
              onClick={handleGoHome}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-gradient-to-r from-[#311B92] via-[#4F46E5] to-[#6366F1] text-white text-xs font-semibold shadow-sm hover:opacity-95 transition-opacity whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Back to App</span>
            </a>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-4xl mx-auto px-5 sm:px-8 py-12 sm:py-16">
        {/* Hero Header */}
        <section className="mb-10 sm:mb-12">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400 mb-3">
            <span>Legal &amp; Privacy</span>
            <span aria-hidden="true">·</span>
            <span>Public Document</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">Effective {EFFECTIVE_DATE}</span>
          </div>

          <h1
            className="font-display font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12] mb-4"
            style={{ fontSize: 'clamp(2rem, 4vw, 3rem)', textWrap: 'balance' }}
          >
            Privacy Policy
          </h1>

          <p className="text-base sm:text-[17px] leading-relaxed text-slate-600 dark:text-slate-300 max-w-2xl">
            This Privacy Policy explains what information ABABEL AI collects, how it is stored and
            protected using Supabase, which third-party AI and external services receive data to
            fulfill your requests, and what controls you have over your account data. It is
            accessible without signing in.
          </p>
        </section>

        {/* Policy Body Card */}
        <article className="rounded-3xl bg-white/95 dark:bg-[#171425]/95 backdrop-blur-xl border border-violet-100/90 dark:border-violet-900/40 p-6 sm:p-10 shadow-[0_24px_65px_-16px_rgba(79,70,229,0.14)] space-y-10 text-[15px] leading-[1.7] text-slate-700 dark:text-slate-300">
          {/* Section 1: Data Collected */}
          <section id="data-collected" className="scroll-mt-24 space-y-5">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              1. Information We Collect
            </h2>
            <p>
              Based on the actual ABABEL AI application implementation, the following categories of
              data may be collected or processed when you sign up, sign in, and use the workspace:
            </p>

            <div className="space-y-4">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1">
                  Email &amp; Password Authentication
                </h3>
                <p>
                  When you register or sign in with email, ABABEL AI collects your email address,
                  full name, and password credentials (authentication and password handling are
                  performed by Supabase Auth). Password recovery and email confirmation flows also
                  use your email address.
                </p>
              </div>

              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1">
                  Google Sign-In (OAuth)
                </h3>
                <p>
                  When Google authentication is enabled and you choose to continue with Google,
                  Supabase Auth receives basic profile information provided by Google, including
                  your email address, display name (<code className="font-mono text-[13px]">full_name</code>{' '}
                  or <code className="font-mono text-[13px]">name</code>), and profile avatar URL (
                  <code className="font-mono text-[13px]">avatar_url</code> or{' '}
                  <code className="font-mono text-[13px]">picture</code>). This information is
                  saved to your ABABEL AI user profile.
                </p>
              </div>

              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1">
                  Chat History &amp; User Interactions
                </h3>
                <p>
                  When you start or continue conversations, we store conversation titles, selected
                  AI model identifiers, message roles (user or assistant), message text, timestamps,
                  attached file reference metadata, clickable web search source links returned with
                  answers, and metadata for locally generated images inserted into a chat. If you
                  edit and resend a user message, the updated text replaces that message and
                  subsequent messages in that turn are deleted.
                </p>
              </div>

              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1">
                  Uploaded Files &amp; Saved Generated Images
                </h3>
                <p>
                  When you upload files in chat or the Files workspace (supported types: PNG,
                  JPG/JPEG, WebP, TXT, Markdown, CSV, JSON, and PDF, up to{' '}
                  <span className="tabular-nums">10 MB</span> each), ABABEL AI stores the file
                  contents alongside the original file name, MIME type, file size, and upload
                  timestamp. Local WebGPU image generation runs directly inside your browser; images
                  are only uploaded to your account Library if you explicitly choose to save them,
                  along with their prompt, model name, dimensions, and seed.
                </p>
              </div>

              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1">
                  Voice Input
                </h3>
                <p>
                  If you use microphone voice input, recorded audio (up to{' '}
                  <span className="tabular-nums">10 MB</span> and approximately 3 minutes) is sent
                  to our server endpoint <code className="font-mono text-[13px]">/api/transcribe</code>{' '}
                  for speech-to-text transcription and forwarded directly to Groq&rsquo;s audio
                  transcription service. Raw voice audio files are not stored in the ABABEL AI
                  database schema; the resulting text transcript is placed into your chat input.
                </p>
              </div>

              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1">
                  Browser-Local Storage &amp; Preferences
                </h3>
                <p>
                  Your light/dark theme choice is saved in browser{' '}
                  <code className="font-mono text-[13px]">localStorage</code> (key{' '}
                  <code className="font-mono text-[13px]">ababel_theme</code>). Supabase stores
                  session tokens in browser storage to keep you signed in. If you use browser-local
                  WebGPU image generation, downloaded model files are cached locally in your browser
                  using IndexedDB and Cache Storage.
                </p>
              </div>
            </div>
          </section>

          <hr className="border-slate-200/80 dark:border-white/10" />

          {/* Section 2: Supabase Usage */}
          <section id="supabase" className="scroll-mt-24 space-y-4">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              2. How Supabase Is Used
            </h2>
            <p>
              ABABEL AI uses <strong>Supabase</strong> as its primary backend infrastructure for
              authentication, database storage, and private file storage:
            </p>
            <ul className="list-disc pl-5 space-y-2.5">
              <li>
                <strong>Authentication:</strong> Manages account registration, email/password
                sign-in, password reset, optional Google OAuth, and session JSON Web Tokens (JWTs).
                Protected API routes (<code className="font-mono text-[13px]">/api/chat</code> and{' '}
                <code className="font-mono text-[13px]">/api/transcribe</code>) verify your
                Supabase session token on the server before processing requests.
              </li>
              <li>
                <strong>Database:</strong> Stores account records in{' '}
                <code className="font-mono text-[13px]">profiles</code>,{' '}
                <code className="font-mono text-[13px]">conversations</code>,{' '}
                <code className="font-mono text-[13px]">messages</code>,{' '}
                <code className="font-mono text-[13px]">generated_images</code>, and{' '}
                <code className="font-mono text-[13px]">user_files</code>. All five tables have
                Row Level Security (RLS) enabled so authenticated users are restricted to rows tied
                to their own user ID.
              </li>
              <li>
                <strong>Private File Storage:</strong> Uploaded documents/images and saved
                generated images are stored in two private buckets (
                <code className="font-mono text-[13px]">user-files</code> and{' '}
                <code className="font-mono text-[13px]">generated-images</code>) with public
                access disabled (<code className="font-mono text-[13px]">public = false</code>) and
                folder-level policies scoped to each user&rsquo;s UUID. Files are accessed via
                temporary signed URLs (valid for <span className="tabular-nums">5</span> minutes for
                user files and <span className="tabular-nums">1</span> hour for saved generated
                images).
              </li>
            </ul>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Supabase processes this data as our infrastructure provider under its own security
              practices and privacy policy.
            </p>
          </section>

          <hr className="border-slate-200/80 dark:border-white/10" />

          {/* Section 3: Third-Party AI & External Services */}
          <section id="third-party-ai" className="scroll-mt-24 space-y-4">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              3. Third-Party AI &amp; External Services
            </h2>
            <p>
              To deliver responses, vision analysis, voice transcription, live web answers, and
              optional local model downloads, ABABEL AI sends relevant request data to the following
              external services. We do not claim that your prompts or inputs stay solely on ABABEL
              AI servers when these features are used:
            </p>
            <ul className="list-disc pl-5 space-y-2.5">
              <li>
                <strong>Groq API (AI Chat, Vision &amp; Voice Transcription):</strong> When you send
                a chat message, up to the 30 most recent conversation messages (plus up to 3 recent
                attached images as base64 data URLs for vision requests) are transmitted to Groq to
                generate a reply. Current configured models include{' '}
                <code className="font-mono text-[13px]">openai/gpt-oss-120b</code>,{' '}
                <code className="font-mono text-[13px]">openai/gpt-oss-20b</code>,{' '}
                <code className="font-mono text-[13px]">qwen/qwen3.8-27b</code>, and{' '}
                <code className="font-mono text-[13px]">allam-2-7b</code>. Voice recordings sent to{' '}
                <code className="font-mono text-[13px]">/api/transcribe</code> are forwarded to
                Groq&rsquo;s <code className="font-mono text-[13px]">whisper-large-v3-turbo</code>{' '}
                transcription endpoint. On supported models with web search active, Groq&rsquo;s{' '}
                <code className="font-mono text-[13px]">browser_search</code> tool may also be
                invoked.
              </li>
              <li>
                <strong>Web Search &amp; Live Data APIs:</strong> When Web Search is enabled or
                automatically triggered for current-information queries (such as news, weather,
                exchange rates, or cryptocurrency prices), your prompt text (truncated to search
                query length) may be sent to external sources including{' '}
                <strong>Tavily</strong> (if configured on the server),{' '}
                <strong>Google News RSS</strong>, <strong>Wikimedia / Wikipedia REST API</strong>,{' '}
                <strong>DuckDuckGo Instant Answer API</strong>, <strong>Open-Meteo</strong> (weather
                lookups), <strong>CoinGecko</strong> (crypto prices),{' '}
                <strong>ExchangeRate-API</strong> (currency rates), and{' '}
                <strong>Hacker News (Algolia)</strong> (technology queries).
              </li>
              <li>
                <strong>Hugging Face (Browser-Local Image Models):</strong> If you choose to run
                local WebGPU image generation, your browser downloads model weights and tokenizer
                files directly from Hugging Face. Image prompts entered for local WebGPU generation
                are processed on your own device unless you also send them through chat.
              </li>
              <li>
                <strong>Hosting &amp; Fonts:</strong> In production, the application and its{' '}
                <code className="font-mono text-[13px]">/api/*</code> endpoints run on Vercel
                infrastructure, which handles HTTP requests and logs according to Vercel&rsquo;s
                platform policies. Web fonts (<code className="font-mono text-[13px]">DM Sans</code>,{' '}
                <code className="font-mono text-[13px]">Plus Jakarta Sans</code>, and{' '}
                <code className="font-mono text-[13px]">JetBrains Mono</code>) are loaded from
                Google Fonts in your browser.
              </li>
            </ul>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Each third-party service handles data transmitted to it under its own terms, privacy
              policy, and retention practices. Avoid submitting highly sensitive personal, medical,
              financial, or confidential information in AI prompts or uploaded files.
            </p>
          </section>

          <hr className="border-slate-200/80 dark:border-white/10" />

          {/* Section 4: Storage, Security, Retention & Deletion Rights */}
          <section id="security-retention" className="scroll-mt-24 space-y-5">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              4. Storage, Security, Retention &amp; Deletion Rights
            </h2>

            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1.5">
                Security Practices Implemented
              </h3>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  Server-side Supabase JWT verification and conversation ownership checks before
                  invoking AI chat or voice transcription APIs.
                </li>
                <li>
                  Database Row Level Security (RLS) isolating profiles, conversations, messages,
                  files, and saved images per authenticated user.
                </li>
                <li>
                  Private Supabase Storage buckets restricted to each user&rsquo;s UUID directory,
                  served using short-lived signed URLs rather than public URLs.
                </li>
                <li>
                  File-type allowlists, upload size limits (10 MB for files/images/audio, 6 MB for
                  chat vision payloads), and per-user rate limiting (20 requests per minute on chat
                  and transcription routes).
                </li>
                <li>
                  Third-party API secrets (such as <code className="font-mono text-[13px]">GROQ_API_KEY</code>{' '}
                  and optional <code className="font-mono text-[13px]">TAVILY_API_KEY</code>) are
                  kept server-side and are not sent to the browser.
                </li>
              </ul>
              <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-400">
                No online service can guarantee absolute security. You are responsible for keeping
                your login credentials secure and signing out on shared devices.
              </p>
            </div>

            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1.5">
                Data Retention
              </h3>
              <p>
                Account profiles, conversations, messages, uploaded files, and saved generated
                images remain stored in Supabase until you delete them or your account is removed.
                Raw voice audio clips are forwarded for transcription and are not persisted in ABABEL
                AI&rsquo;s database tables. Rate-limit counters are held temporarily in server
                memory only. Cached local WebGPU model files remain in your browser until you purge
                them or clear browser site data. Third-party providers (such as Supabase, Groq,
                Vercel, and search APIs) may retain operational logs or processed data in accordance
                with their own retention policies.
              </p>
            </div>

            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1.5">
                Your Deletion &amp; Control Rights
              </h3>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Conversations &amp; Messages:</strong> You can delete individual
                  conversations inside the app. Deleting a conversation cascades and removes its
                  associated messages from the database.
                </li>
                <li>
                  <strong>Uploaded Files &amp; Saved Images:</strong> You can delete uploaded files
                  from the Files section and saved images from the Library, which removes both the
                  database record and the underlying object from private Supabase Storage.
                </li>
                <li>
                  <strong>Browser-Local Model Cache:</strong> You can clear downloaded local WebGPU
                  image model caches from the Image Studio or via your browser&rsquo;s site storage
                  settings.
                </li>
                <li>
                  <strong>Full Account Deletion:</strong> The database schema is configured with
                  cascading deletion from <code className="font-mono text-[13px]">auth.users</code>.
                  Because there is currently no self-service &ldquo;Delete Account&rdquo; button in
                  the user interface, please contact us using the support contact below to request
                  removal of your account and any remaining storage objects.
                </li>
              </ul>
            </div>
          </section>

          <hr className="border-slate-200/80 dark:border-white/10" />

          {/* Section 5: Updates */}
          <section className="space-y-2.5">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              5. Changes to This Policy
            </h2>
            <p>
              We may update this Privacy Policy as ABABEL AI&rsquo;s features, connected services,
              or hosting configuration evolve. When updates are made, the effective date at the top
              of this page will be revised accordingly.
            </p>
          </section>

          <hr className="border-slate-200/80 dark:border-white/10" />

          {/* Section 6: Contact */}
          <section id="contact" className="scroll-mt-24 space-y-4">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              6. Contact &amp; Privacy Requests
            </h2>
            <p>
              For questions about this Privacy Policy, data access requests, or full account
              deletion requests, contact the ABABEL AI team:
            </p>
            <div className="rounded-2xl border border-violet-200/70 dark:border-violet-800/40 bg-gradient-to-r from-[#F4F1FD] via-[#F7F5FF] to-[#EEF3FF] dark:from-violet-950/35 dark:via-indigo-950/30 dark:to-slate-900/50 p-5 sm:p-6 flex items-start gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-violet-100 dark:bg-violet-500/20 border border-violet-200 dark:border-violet-400/25 flex items-center justify-center shrink-0 mt-0.5">
                <Mail className="w-4 h-4 text-violet-700 dark:text-violet-300" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  ABABEL AI Support Email
                </p>
                <a
                  href="mailto:dinjamal00987@gmail.com"
                  className="inline-block font-mono text-sm text-violet-700 dark:text-violet-300 hover:underline break-all"
                >
                  dinjamal00987@gmail.com
                </a>
              </div>
            </div>
          </section>
        </article>

        {/* Quiet Footer */}
        <footer className="mt-10 pt-6 border-t border-slate-200/70 dark:border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <span>ABABEL AI · Privacy Policy</span>
          <a
            href="/"
            onClick={handleGoHome}
            className="font-medium text-violet-700 dark:text-violet-300 hover:underline"
          >
            Return to ABABEL AI
          </a>
        </footer>
      </main>
    </div>
  );
}
