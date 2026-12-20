import React from 'react';

export function AbabelLogo({ size = 32 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id="ababel-grad-1" x1="6" y1="4" x2="34" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8B5CF6" />
          <stop offset="50%" stopColor="#6366F1" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
        <linearGradient id="ababel-grad-2" x1="8" y1="30" x2="32" y2="10" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4F46E5" />
          <stop offset="100%" stopColor="#C084FC" />
        </linearGradient>
      </defs>
      <path
        d="M11 8.5C11 6.84315 12.3431 5.5 14 5.5H27.5C29.7091 5.5 31.5 7.29086 31.5 9.5C31.5 10.6541 31.0012 11.7519 30.1318 12.5112L17.6 23.45C15.9 24.93 13.5 23.72 13.5 21.46V16.8L22.2 9.5H14C12.3431 9.5 11 8.15685 11 8.5Z"
        fill="url(#ababel-grad-1)"
      />
      <path
        d="M29 31.5C29 33.1569 27.6569 34.5 26 34.5H12.5C10.2909 34.5 8.5 32.7091 8.5 30.5C8.5 29.3459 8.99883 28.2481 9.86819 27.4888L22.4 16.55C24.1 15.07 26.5 16.28 26.5 18.54V23.2L17.8 30.5H26C27.6569 30.5 29 31.8431 29 31.5Z"
        fill="url(#ababel-grad-2)"
        opacity="0.92"
      />
    </svg>
  );
}

export function HeroOrb() {
  return (
    <div className="relative flex items-center justify-center w-28 h-28 sm:w-32 sm:h-32 mx-auto select-none">
      {/* Soft ambient lavender-blue glow */}
      <div
        className="absolute inset-0 rounded-full blur-2xl opacity-65 dark:opacity-45 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 40% 35%, rgba(167, 139, 250, 0.72), rgba(99, 102, 241, 0.45) 55%, rgba(56, 189, 248, 0.25) 85%, transparent)',
        }}
      />

      {/* Floating glass sphere */}
      <div className="ababel-orb-float relative w-24 h-24 sm:w-28 sm:h-28 rounded-full p-[1.5px] shadow-[0_18px_45px_-12px_rgba(99,102,241,0.45)]">
        <div
          className="relative w-full h-full rounded-full overflow-hidden border border-white/50 dark:border-white/20"
          style={{
            background:
              'radial-gradient(circle at 30% 28%, #FFFFFF 0%, #DDD6FE 22%, #A78BFA 48%, #6366F1 75%, #4F46E5 100%)',
          }}
        >
          {/* Internal rotating iridescent swirl */}
          <div
            className="ababel-orb-ring absolute -inset-4 opacity-70 mix-blend-screen"
            style={{
              background:
                'conic-gradient(from 90deg at 50% 50%, rgba(255,255,255,0.65), rgba(56,189,248,0.45), rgba(168,85,247,0.55), rgba(255,255,255,0.65))',
            }}
          />
          {/* Specular glass arc */}
          <div
            className="absolute top-2 left-3 w-12 h-6 rounded-full blur-[2px] opacity-80"
            style={{
              background:
                'linear-gradient(135deg, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0.05) 100%)',
              transform: 'rotate(-24deg)',
            }}
          />
          {/* Subtle bottom rim reflection */}
          <div
            className="absolute bottom-1.5 right-3 w-14 h-5 rounded-full blur-[3px] opacity-65"
            style={{
              background:
                'linear-gradient(135deg, rgba(125,211,252,0.1) 0%, rgba(125,211,252,0.85) 100%)',
              transform: 'rotate(-16deg)',
            }}
          />
        </div>
      </div>
    </div>
  );
}
