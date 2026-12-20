import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  Crown,
  Download,
  Menu,
  Moon,
  Search,
  Share2,
  Sparkles,
  Sun,
} from 'lucide-react';
import { GROQ_MODELS } from '../types/ababel';

interface TopBarProps {
  onOpenMobileMenu: () => void;
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onFocusSearch: () => void;
  onShare: () => void;
  onExport: () => void;
  onOpenUpgrade: () => void;
  hasActiveMessages: boolean;
}

export function TopBar({
  onOpenMobileMenu,
  selectedModel,
  onSelectModel,
  theme,
  onToggleTheme,
  onFocusSearch,
  onShare,
  onExport,
  onOpenUpgrade,
  hasActiveMessages,
}: TopBarProps) {
  const [modelMenuOpen, setModelMenuOpen] = useState(false);

  const currentModelObj =
    GROQ_MODELS.find((m) => m.id === selectedModel) ?? GROQ_MODELS[0];

  return (
    <header className="h-16 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-violet-100/70 dark:border-violet-950/50 bg-white/70 dark:bg-[#110F1B]/80 backdrop-blur-md sticky top-0 z-20">
      {/* Left: Mobile drawer trigger + Assistant / Model selector */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <Menu className="w-4 h-4" />
        </button>

        <div className="relative">
          <div className="flex items-center rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#191627] p-1 shadow-xs">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-50 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 text-xs font-semibold whitespace-nowrap">
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">ABABEL AI</span>
            </div>

            <button
              type="button"
              onClick={() => setModelMenuOpen((prev) => !prev)}
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white cursor-pointer whitespace-nowrap"
            >
              <span>{currentModelObj.label}</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>
          </div>

          {modelMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-20"
                onClick={() => setModelMenuOpen(false)}
                aria-hidden="true"
              />
              <div className="absolute left-0 mt-2 w-64 rounded-2xl bg-white dark:bg-[#1B1829] border border-slate-200 dark:border-slate-700/80 shadow-xl py-1.5 z-30">
                {GROQ_MODELS.map((model) => {
                  const active = model.id === selectedModel;
                  return (
                    <button
                      key={model.id}
                      type="button"
                      onClick={() => {
                        onSelectModel(model.id);
                        setModelMenuOpen(false);
                      }}
                      className="w-full flex items-start justify-between gap-2 px-3.5 py-2 text-left hover:bg-violet-50/70 dark:hover:bg-violet-950/40 cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          {model.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {model.description}
                        </div>
                      </div>
                      {active && <Check className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Right: Search, Theme Toggle, Share, Export, Upgrade */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onFocusSearch}
          title="Search conversations (⌘K)"
          aria-label="Search conversations"
          className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <Search className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={onShare}
          className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#191627] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Share2 className="w-3.5 h-3.5" />
          <span>Share</span>
        </button>

        <button
          type="button"
          onClick={onExport}
          disabled={!hasActiveMessages}
          title={hasActiveMessages ? 'Export conversation as Markdown' : 'Start a conversation to export'}
          className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#191627] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export</span>
        </button>

        <button
          type="button"
          onClick={onOpenUpgrade}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#6D28D9] via-[#5B4BFF] to-[#3B82F6] text-white text-xs font-semibold shadow-sm hover:brightness-110 transition-all cursor-pointer whitespace-nowrap"
        >
          <Crown className="w-3.5 h-3.5" />
          <span>Upgrade</span>
        </button>
      </div>
    </header>
  );
}
