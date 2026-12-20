import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Clock,
  FolderOpen,
  Globe,
  Layers,
  LogOut,
  MessageSquare,
  MoreVertical,
  PanelLeftClose,
  Pencil,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { formatRelativeTime } from '../lib/formatters';
import type { ActiveSection, Conversation, UserProfile } from '../types/ababel';
import { AbabelLogo } from './BrandMark';

interface SidebarProps {
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  activeSection: ActiveSection;
  onSelectSection: (section: ActiveSection) => void;
  conversations: Conversation[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onRenameConversation: (id: string, title: string) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  profile: UserProfile | null;
  userEmail: string;
  onOpenProfileModal: () => void;
  onSignOut: () => void;
}

export function Sidebar({
  isOpenMobile,
  onCloseMobile,
  activeSection,
  onSelectSection,
  conversations,
  activeConversationId,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
  searchQuery,
  onSearchChange,
  searchInputRef,
  profile,
  userEmail,
  onOpenProfileModal,
  onSignOut,
}: SidebarProps) {
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const mobileSearchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!menuOpenId && !profileMenuOpen) return;
    const handlePointerDown = () => {
      setMenuOpenId(null);
      setProfileMenuOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpenId(null);
        setProfileMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpenId, profileMenuOpen]);

  const filteredConversations = searchQuery.trim()
    ? conversations.filter((c) =>
        c.title.toLowerCase().includes(searchQuery.trim().toLowerCase())
      )
    : conversations;

  const recentConversations = filteredConversations.slice(0, 7);

  const displayName = profile?.full_name?.trim() || userEmail.split('@')[0] || 'User';
  const initials = displayName
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const navItems: Array<{
    id: ActiveSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'explore', label: 'Explore', icon: Globe },
    { id: 'library', label: 'Library', icon: Layers },
    { id: 'files', label: 'Files', icon: FolderOpen },
    { id: 'history', label: 'History', icon: Clock },
  ];

  const handleSaveRename = async (id: string) => {
    const trimmed = editTitle.trim();
    if (trimmed) {
      try {
        await onRenameConversation(id, trimmed);
      } catch {
        // Error surfaced by parent state if needed
      }
    }
    setEditingId(null);
    setMenuOpenId(null);
  };

  const renderSidebarBody = (isMobile: boolean) => (
    <div className="flex flex-col h-full w-[264px] bg-[#FAF9FE] dark:bg-[#13111E] border-r border-violet-100/90 dark:border-violet-950/60 select-none">
      {/* Brand header */}
      <div className="flex items-center justify-between px-4 pt-5 pb-4">
        <button
          type="button"
          onClick={() => {
            onSelectSection('explore');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 text-left cursor-pointer group"
        >
          <AbabelLogo size={30} />
          <div>
            <div className="font-display text-[15px] font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
              ABABEL AI
            </div>
            <div className="text-[11px] font-medium text-violet-600/80 dark:text-violet-400/80 leading-tight">
              Create · Analyze · Build
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-violet-100/60 dark:hover:bg-slate-800"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      {/* Primary New Chat CTA */}
      <div className="px-4 mb-3">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#28136D] via-[#3A1E99] to-[#4A28B8] text-white text-sm font-semibold shadow-[0_8px_20px_-6px_rgba(49,27,146,0.55)] hover:brightness-110 transition-all cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>New chat</span>
        </button>
      </div>

      {/* Search conversations */}
      <div className="px-4 mb-4">
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
          <input
            ref={isMobile ? mobileSearchInputRef : searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search conversations..."
            className="w-full rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#1B1829] pl-8 pr-10 py-2 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <span className="absolute right-2.5 text-[10px] font-mono text-slate-400 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
              ⌘K
            </span>
          )}
        </div>
      </div>

      {/* Primary Navigation */}
      <nav className="px-3 space-y-0.5 mb-5" aria-label="Workspace sections">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-violet-100/80 dark:bg-violet-950/60 text-violet-900 dark:text-violet-200'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 ${
                  active ? 'text-violet-700 dark:text-violet-300' : 'text-slate-500 dark:text-slate-400'
                }`}
              />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Recent Chats Header */}
      <div className="px-4 mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
          Recent chats
        </span>
        <button
          type="button"
          onClick={() => {
            onSelectSection('history');
            onCloseMobile();
          }}
          className="text-xs font-semibold text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
        >
          See all
        </button>
      </div>

      {/* Recent Conversation List */}
      <div className="flex-1 overflow-y-auto px-3 space-y-1 pb-3">
        {recentConversations.length === 0 ? (
          <div className="px-3 py-4 text-xs text-slate-400 dark:text-slate-500">
            {searchQuery.trim()
              ? 'No matching conversations.'
              : 'Your recent chats will appear here.'}
          </div>
        ) : (
          recentConversations.map((conv) => {
            const isSelected = activeSection === 'explore' && activeConversationId === conv.id;
            const isEditing = editingId === conv.id;

            return (
              <div
                key={conv.id}
                className={`group relative flex items-center gap-2.5 px-2.5 py-2 rounded-xl transition-colors ${
                  isSelected
                    ? 'bg-white dark:bg-[#1E1A2E] shadow-xs border border-violet-100 dark:border-violet-900/50'
                    : 'hover:bg-white/75 dark:hover:bg-slate-800/40'
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                    isSelected
                      ? 'bg-violet-100 dark:bg-violet-900/50 text-violet-700 dark:text-violet-300'
                      : 'bg-violet-50 dark:bg-slate-800 text-violet-600/80 dark:text-slate-400'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                </div>

                {isEditing ? (
                  <div className="flex-1 flex items-center gap-1 min-w-0">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleSaveRename(conv.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      autoFocus
                      className="w-full text-xs bg-white dark:bg-slate-900 border border-violet-300 dark:border-violet-700 rounded px-1.5 py-1 text-slate-900 dark:text-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveRename(conv.id)}
                      aria-label="Save title"
                      className="p-1 text-emerald-600 hover:text-emerald-700"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectConversation(conv.id);
                      onCloseMobile();
                    }}
                    className="flex-1 text-left min-w-0 cursor-pointer"
                  >
                    <div className="text-[12.5px] font-medium text-slate-800 dark:text-slate-200 truncate">
                      {conv.title}
                    </div>
                    <div className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      {formatRelativeTime(conv.updated_at)}
                    </div>
                  </button>
                )}

                {!isEditing && (
                  <div className="relative" onPointerDown={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuOpenId((prev) => (prev === conv.id ? null : conv.id));
                      }}
                      aria-label="Conversation options"
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 opacity-70 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                    >
                      <MoreVertical className="w-3.5 h-3.5" />
                    </button>

                    {menuOpenId === conv.id && (
                      <div className="absolute right-0 top-7 z-30 w-32 rounded-xl bg-white dark:bg-[#1E1B2E] border border-slate-200 dark:border-slate-700 shadow-lg py-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditTitle(conv.title);
                            setEditingId(conv.id);
                            setMenuOpenId(null);
                          }}
                          className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Rename</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpenId(null);
                            void onDeleteConversation(conv.id).catch(() => {});
                          }}
                          className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* User Profile Card */}
      <div
        className="p-3 border-t border-violet-100/80 dark:border-violet-950/60 relative"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {profileMenuOpen && (
          <div className="absolute bottom-20 left-3 right-3 z-30 rounded-2xl bg-white dark:bg-[#1D192B] border border-slate-200 dark:border-slate-700/80 shadow-xl py-1.5">
            <button
              type="button"
              onClick={() => {
                setProfileMenuOpen(false);
                onOpenProfileModal();
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/80 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5 text-slate-400" />
              <span>Account & Profile</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setProfileMenuOpen(false);
                onSignOut();
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setProfileMenuOpen((prev) => !prev)}
          className="w-full flex items-center gap-3 p-2.5 rounded-2xl bg-white dark:bg-[#1B1829] border border-slate-200/80 dark:border-slate-800 shadow-xs hover:border-violet-200 dark:hover:border-violet-800 transition-colors cursor-pointer"
        >
          {profile?.avatar_url ? (
            <img
              src={profile.avatar_url}
              alt={displayName}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-full object-cover shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-violet-500 to-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
              {initials}
            </div>
          )}
          <div className="flex-1 text-left min-w-0">
            <div className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
              {displayName}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {userEmail}
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:flex shrink-0 h-screen sticky top-0">{renderSidebarBody(false)}</aside>

      {/* Mobile & Tablet Drawer */}
      {isOpenMobile && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full shadow-2xl">{renderSidebarBody(true)}</aside>
        </div>
      )}
    </>
  );
}
