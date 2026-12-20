import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Award, X } from 'lucide-react';

export const CREATORS_PHOTO_PATH =
  '/assets/aistudio/WhatsApp_Image_2026-12-20_at_3.28.46_PM_16006a6b.jpeg';

interface CreatorsModalProps {
  open: boolean;
  onClose: () => void;
}

const CREATORS = [
  {
    name: 'JAMAL UL DIN RAHIMOON',
    role: 'Founder | Prompt Engineering Specialist | AI Vibe Coding Expert',
    bio: 'Jamal specializes in prompt engineering and AI-powered vibe coding. He is passionate about artificial intelligence, innovative technologies and digital product development. He transforms creative ideas into practical applications and AI-powered tools.',
  },
  {
    name: 'HARESH KUMAR',
    role: 'Co-Creator | Computer Science Student | IT Enthusiast',
    bio: 'Haresh is a Computer Science student with a strong interest in information technology, computing, artificial intelligence and emerging technologies. He contributes creativity and technical enthusiasm to the development of ABABEL AI.',
  },
] as const;

export function CreatorsModal({ open, onClose }: CreatorsModalProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="creators-modal-title"
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-950/60 dark:bg-black/75 backdrop-blur-sm"
          />

          {/* Modal Surface matching original ABABEL AI light/dark aesthetic */}
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-3xl border border-violet-100 dark:border-violet-900/40 bg-white/95 dark:bg-[#171425]/95 backdrop-blur-xl shadow-[0_28px_80px_-16px_rgba(79,70,229,0.28)] dark:shadow-[0_32px_90px_-16px_rgba(0,0,0,0.65)] text-slate-900 dark:text-slate-100"
          >
            <div className="relative p-6 sm:p-9">
              {/* Header */}
              <div className="flex items-start justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-white/10">
                <div>
                  <p className="text-xs font-semibold tracking-[0.18em] text-violet-600 dark:text-violet-400 uppercase mb-1">
                    ABABEL AI
                  </p>
                  <h2
                    id="creators-modal-title"
                    className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white"
                  >
                    Meet the Creators
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close Meet the Creators"
                  className="shrink-0 w-9 h-9 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Photo + Biographies */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-7 md:gap-8 py-7 items-center">
                {/* Original shared photograph framed cleanly at natural 3:4 photo bounds (hides black screenshot letterbox bars with zero cropping of either person) */}
                <div className="md:col-span-5 flex justify-center">
                  <div className="relative w-full max-w-[270px] sm:max-w-[300px]">
                    <div
                      aria-hidden="true"
                      className="absolute -inset-2 rounded-[26px] bg-gradient-to-br from-violet-500/30 via-indigo-400/20 to-blue-500/25 blur-xl opacity-75"
                    />
                    <div className="relative aspect-[3/4] w-full overflow-hidden rounded-2xl border border-violet-200/80 dark:border-violet-800/50 bg-slate-950 shadow-[0_20px_50px_-14px_rgba(79,70,229,0.3)]">
                      {imgFailed ? (
                        <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-violet-100 via-indigo-50 to-blue-100 dark:from-violet-950 dark:via-indigo-950 dark:to-slate-950">
                          <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                            Jamal Ul Din Rahimoon &amp; Haresh Kumar
                          </p>
                          <p className="text-xs text-slate-600 dark:text-violet-200/75 mt-1">
                            Creators of ABABEL AI
                          </p>
                        </div>
                      ) : (
                        <img
                          src={CREATORS_PHOTO_PATH}
                          alt="Jamal Ul Din Rahimoon and Haresh Kumar standing together"
                          referrerPolicy="no-referrer"
                          onError={() => setImgFailed(true)}
                          className="w-full h-full object-cover object-center"
                        />
                      )}
                    </div>
                  </div>
                </div>

                {/* Biographies */}
                <div className="md:col-span-7 space-y-6">
                  {CREATORS.map((creator, idx) => (
                    <motion.div
                      key={creator.name}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: 0.32,
                        delay: 0.06 + idx * 0.07,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      className={
                        idx > 0
                          ? 'pt-6 border-t border-slate-200/80 dark:border-white/10'
                          : ''
                      }
                    >
                      <h3 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                        {creator.name}
                      </h3>
                      <p className="text-xs sm:text-[13px] font-medium text-violet-600 dark:text-violet-300 mt-1 mb-2.5">
                        {creator.role}
                      </p>
                      <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                        {creator.bio}
                      </p>
                    </motion.div>
                  ))}
                </div>
              </div>

              {/* Shared Achievement */}
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.34, delay: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="rounded-2xl border border-violet-200/70 dark:border-violet-800/40 bg-gradient-to-r from-[#F4F1FD] via-[#F7F5FF] to-[#EEF3FF] dark:from-violet-950/40 dark:via-indigo-950/35 dark:to-slate-900/50 p-5 sm:p-6"
              >
                <div className="flex items-start gap-3.5">
                  <div className="w-9 h-9 rounded-xl bg-violet-100 dark:bg-violet-500/20 border border-violet-200 dark:border-violet-400/25 flex items-center justify-center shrink-0 mt-0.5">
                    <Award
                      className="w-4 h-4 text-violet-700 dark:text-violet-300"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold tracking-[0.16em] text-violet-700 dark:text-violet-300 uppercase">
                      Shared Achievement
                    </p>
                    <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200 mt-1.5">
                      Both Jamal Ul Din Rahimoon and Haresh Kumar are participants in the ACCESS
                      English Scholarship Program, a U.S.-funded initiative focused on English
                      language education and development.
                    </p>
                    <p className="font-display text-sm sm:text-base font-bold text-violet-800 dark:text-violet-200 mt-3">
                      Learning Together. Growing Together. Building the Future Together.
                    </p>
                  </div>
                </div>
              </motion.div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
