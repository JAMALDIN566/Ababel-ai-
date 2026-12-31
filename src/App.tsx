import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { AuthScreen } from './components/AuthScreen';
import { ChatWorkspace } from './components/ChatWorkspace';
import { FilesView } from './components/FilesView';
import { HistoryView } from './components/HistoryView';
import { ImageStudio } from './components/ImageStudio';
import { LibraryView } from './components/LibraryView';
import { ProfileModal, ShareModal, UpgradeModal } from './components/Modals';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import {
  createConversation,
  deleteConversation,
  deleteGeneratedImage,
  deleteMessagesByIds,
  deleteUserFile,
  ensureProfileExists,
  fetchConversations,
  fetchGeneratedImages,
  fetchMessages,
  fetchUserFiles,
  getSignedFileUrl,
  insertMessage,
  renameConversation,
  saveGeneratedImageToAccount,
  updateMessageContent,
  updateProfile,
} from './lib/database';
import {
  extractVisibleMessageText,
  parseAssistantSourcesMessage,
  parseAttachmentMessage,
  serializeAssistantMessageWithSources,
  serializeUserMessageWithAttachment,
  type WebSourceItem,
} from './lib/chatContent';
import { deriveConversationTitle, getFirstName } from './lib/formatters';
import { sharedImageEngine, type ImageEngineState } from './lib/imageEngine';
import {
  detectImageGenerationIntent,
  formatChatImageSummaryForContext,
  parseChatImageMessage,
  serializeChatImageMessage,
  type ChatImagePayload,
} from './lib/imageIntent';
import { prepareImageBlobForVision } from './lib/imageUpload';
import { ensureSupabaseInitialized, isSupabaseConfigured, supabase } from './lib/supabase';
import {
  GROQ_MODELS,
  type ActiveSection,
  type AssistantMode,
  type ChatMessage,
  type Conversation,
  type GeneratedImageRecord,
  type UserFileRecord,
  type UserProfile,
} from './types/ababel';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const [authRedirectError, setAuthRedirectError] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const searchParams = new URLSearchParams(window.location.search);
    const errDesc =
      hashParams.get('error_description') || searchParams.get('error_description');
    const errCode = hashParams.get('error_code') || searchParams.get('error_code');
    if (errDesc || errCode) {
      window.history.replaceState({}, document.title, window.location.pathname);
      return errDesc
        ? `${errDesc}. Please sign in or request a new confirmation email.`
        : 'Email verification link expired or invalid. Please request a new link.';
    }
    return null;
  });

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light';
    return localStorage.getItem('ababel_theme') === 'dark' ? 'dark' : 'light';
  });

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<ActiveSection>('explore');
  const [selectedModel, setSelectedModel] = useState<string>(GROQ_MODELS[0].id);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isGeneratingChatImage, setIsGeneratingChatImage] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [draftPrompt, setDraftPrompt] = useState<string | undefined>(undefined);

  const [imageEngineState, setImageEngineState] = useState<ImageEngineState>(() =>
    sharedImageEngine.getState()
  );
  const [runtimeChatImages, setRuntimeChatImages] = useState<
    Record<string, { blob: Blob; objectUrl: string; savedRecord: GeneratedImageRecord | null }>
  >({});
  const [uploadedImageDataUrls, setUploadedImageDataUrls] = useState<Record<string, string>>({});
  const uploadedImageDataUrlsRef = useRef<Record<string, string>>({});
  const [savingChatImageIds, setSavingChatImageIds] = useState<Record<string, boolean>>({});

  const [savedImages, setSavedImages] = useState<GeneratedImageRecord[]>([]);
  const [loadingImages, setLoadingImages] = useState(false);
  const [imagesError, setImagesError] = useState<string | null>(null);
  const [imageStudioPrompt, setImageStudioPrompt] = useState<string>('');

  const [userFiles, setUserFiles] = useState<UserFileRecord[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  const lastRequestOptionsRef = useRef<{ mode: AssistantMode; webSearch: boolean }>({
    mode: 'chat',
    webSearch: false,
  });

  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);

  // Sync Tailwind .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('ababel_theme', theme);
  }, [theme]);

  // Global Cmd+K / Ctrl+K search focus shortcut
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Keep active conversation ref & shared local image engine state synced
  useEffect(() => {
    activeConversationIdRef.current = activeConversationId;
  }, [activeConversationId]);

  useEffect(() => {
    const unsubscribe = sharedImageEngine.subscribe(() => {
      setImageEngineState(sharedImageEngine.getState());
    });
    void sharedImageEngine.detectCapabilities();
    return unsubscribe;
  }, []);

  // Supabase Auth session listener (with runtime config fallback)
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    (async () => {
      const configured = await ensureSupabaseInitialized();
      if (!active) return;

      if (!configured || !supabase) {
        setAuthReady(true);
        return;
      }

      const cleanAuthCallbackParams = () => {
        if (typeof window === 'undefined') return;
        const url = new URL(window.location.href);
        let changed = false;
        if (url.searchParams.has('code')) {
          url.searchParams.delete('code');
          changed = true;
        }
        if (url.hash) {
          const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
          if (
            hashParams.has('access_token') ||
            hashParams.has('refresh_token') ||
            hashParams.has('type')
          ) {
            url.hash = '';
            changed = true;
          }
        }
        if (changed) {
          const nextUrl = `${url.pathname}${url.search}${url.hash}`;
          window.history.replaceState({}, document.title, nextUrl || '/');
        }
      };

      const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
        if (!active) return;
        if (event === 'PASSWORD_RECOVERY') {
          setPasswordRecoveryMode(true);
          setAuthRedirectError(null);
          cleanAuthCallbackParams();
        } else if (event === 'SIGNED_IN' && nextSession) {
          setAuthRedirectError(null);
          cleanAuthCallbackParams();
        }
        setSession(nextSession ?? null);
        setAuthReady(true);
      });

      unsubscribe = () => listener.subscription.unsubscribe();

      const { data } = await supabase.auth.getSession();
      if (!active) return;
      if (data.session) {
        cleanAuthCallbackParams();
      }
      setSession(data.session ?? null);
      setAuthReady(true);
    })();

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  const loadWorkspaceData = useCallback(
    async (user: {
      id: string;
      email?: string;
      user_metadata?: Record<string, unknown>;
    }) => {
      setLoadingConversations(true);
      setLoadingImages(true);
      setLoadingFiles(true);
      setImagesError(null);
      setFilesError(null);

      try {
        const metaName =
          (user.user_metadata?.full_name as string | undefined) ||
          (user.user_metadata?.name as string | undefined);
        const metaAvatar =
          (user.user_metadata?.avatar_url as string | undefined) ||
          (user.user_metadata?.picture as string | undefined) ||
          null;

        const [profileData, convData, imgData, fileData] = await Promise.allSettled([
          ensureProfileExists({
            id: user.id,
            email: user.email || '',
            fullName: metaName,
            avatarUrl: metaAvatar,
          }),
          fetchConversations(),
          fetchGeneratedImages(),
          fetchUserFiles(),
        ]);

        if (profileData.status === 'fulfilled') {
          setProfile(profileData.value);
        }
      if (convData.status === 'fulfilled') {
        setConversations(convData.value);
      }
      if (imgData.status === 'fulfilled') {
        setSavedImages(imgData.value);
      } else {
        setImagesError(imgData.reason instanceof Error ? imgData.reason.message : 'Unable to load saved images.');
      }
      if (fileData.status === 'fulfilled') {
        setUserFiles(fileData.value);
      } else {
        setFilesError(fileData.reason instanceof Error ? fileData.reason.message : 'Unable to load files.');
      }
    } finally {
      setLoadingConversations(false);
      setLoadingImages(false);
      setLoadingFiles(false);
    }
  }, []);

  useEffect(() => {
    if (session?.user?.id && !passwordRecoveryMode) {
      void loadWorkspaceData(session.user);
    } else if (!session) {
      setProfile(null);
      setConversations([]);
      setMessages([]);
      setSavedImages([]);
      setUserFiles([]);
      setActiveConversationId(null);
    }
  }, [session, passwordRecoveryMode, loadWorkspaceData]);

  const resolveImageDataUrlForPath = useCallback(async (storagePath: string): Promise<string | null> => {
    const cached = uploadedImageDataUrlsRef.current[storagePath];
    if (cached) return cached;
    try {
      const signedUrl = await getSignedFileUrl(storagePath);
      const res = await fetch(signedUrl);
      if (!res.ok) return null;
      const blob = await res.blob();
      const dataUrl = await prepareImageBlobForVision(blob);
      uploadedImageDataUrlsRef.current = {
        ...uploadedImageDataUrlsRef.current,
        [storagePath]: dataUrl,
      };
      setUploadedImageDataUrls((prev) => ({ ...prev, [storagePath]: dataUrl }));
      return dataUrl;
    } catch {
      return null;
    }
  }, []);

  const hydrateConversationAttachments = useCallback(
    async (loaded: ChatMessage[]) => {
      const pathsToLoad = loaded
        .filter((m) => m.role === 'user')
        .map((m) => parseAttachmentMessage(m.content).attachment)
        .filter(
          (att): att is NonNullable<typeof att> =>
            Boolean(att && att.kind === 'image' && !uploadedImageDataUrlsRef.current[att.storagePath])
        )
        .map((att) => att.storagePath);

      if (pathsToLoad.length === 0) return;
      await Promise.allSettled(pathsToLoad.map((p) => resolveImageDataUrlForPath(p)));
    },
    [resolveImageDataUrlForPath]
  );

  const handleSelectConversation = async (conversationId: string) => {
    setActiveSection('explore');
    setActiveConversationId(conversationId);
    setChatError(null);
    setLoadingMessages(true);
    try {
      const loaded = await fetchMessages(conversationId);
      setMessages(loaded);
      void hydrateConversationAttachments(loaded);
      const conv = conversations.find((c) => c.id === conversationId);
      if (conv?.model && GROQ_MODELS.some((m) => m.id === conv.model)) {
        setSelectedModel(conv.model);
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to load conversation messages.');
    } finally {
      setLoadingMessages(false);
    }
  };

  const handleNewChat = () => {
    setActiveSection('explore');
    setActiveConversationId(null);
    setMessages([]);
    setChatError(null);
  };

  const handleRenameConversation = async (id: string, title: string) => {
    const updated = await renameConversation(id, title);
    setConversations((prev) => prev.map((c) => (c.id === id ? updated : c)));
  };

  const handleDeleteConversation = async (id: string) => {
    await deleteConversation(id);
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeConversationId === id) {
      setActiveConversationId(null);
      setMessages([]);
    }
  };

  const requestAssistantReply = async (
    targetConversationId: string,
    history: ChatMessage[],
    mode: AssistantMode,
    webSearch: boolean
  ) => {
    if (!session?.user || !supabase) return;

    // Refresh access token safely before server call
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (!accessToken) {
      throw new Error('Your authentication session expired. Please sign in again.');
    }

    const recentMessages = history
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-30);

    const payloadMessages = await Promise.all(
      recentMessages.map(async (m) => {
        if (m.role === 'assistant') {
          const parsedImg = parseChatImageMessage(m.content);
          if (parsedImg) {
            return { role: 'assistant' as const, content: formatChatImageSummaryForContext(parsedImg) };
          }
          const parsedSrc = parseAssistantSourcesMessage(m.content);
          return { role: 'assistant' as const, content: parsedSrc.text };
        }

        const { attachment, text } = parseAttachmentMessage(m.content);
        if (attachment && attachment.kind === 'image') {
          const dataUrl = await resolveImageDataUrlForPath(attachment.storagePath);
          return {
            role: 'user' as const,
            content: text || `Analyze uploaded image (${attachment.fileName}).`,
            ...(dataUrl ? { imageDataUrl: dataUrl } : {}),
          };
        }
        return { role: 'user' as const, content: text };
      })
    );

    const callChatApi = async (): Promise<{
      ok: boolean;
      status: number;
      isHtml: boolean;
      data: { reply?: string; error?: string; sources?: WebSourceItem[] };
    }> => {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          conversationId: targetConversationId,
          model: selectedModel,
          mode,
          webSearch,
          messages: payloadMessages,
        }),
      });

      const rawBody = await response.text();
      const trimmed = rawBody.trim();
      const looksLikeHtml =
        trimmed.startsWith('<!') || trimmed.startsWith('<html') || trimmed.startsWith('<HTML');

      if (looksLikeHtml) {
        return { ok: false, status: response.status, isHtml: true, data: {} };
      }

      try {
        const parsed = trimmed
          ? (JSON.parse(trimmed) as { reply?: string; error?: string; sources?: WebSourceItem[] })
          : {};
        return { ok: response.ok, status: response.status, isHtml: false, data: parsed };
      } catch {
        return { ok: false, status: response.status, isHtml: false, data: {} };
      }
    };

    let result = await callChatApi();
    const retryDelays = [1200, 2000, 2500];
    for (let attempt = 0; attempt < retryDelays.length && result.isHtml; attempt++) {
      await new Promise((r) => setTimeout(r, retryDelays[attempt]));
      result = await callChatApi();
    }

    if (result.isHtml) {
      throw new Error(
        `Chat API returned an HTML page (HTTP ${result.status}) instead of JSON. Refresh the preview and try again.`
      );
    }

    if (!result.ok || !result.data.reply) {
      throw new Error(
        result.data.error ||
          `The assistant could not complete this request (HTTP ${result.status}).`
      );
    }

    const storedAssistantContent = serializeAssistantMessageWithSources(
      result.data.reply,
      Array.isArray(result.data.sources) ? result.data.sources : []
    );

    const savedAssistantMsg = await insertMessage(
      targetConversationId,
      session.user.id,
      'assistant',
      storedAssistantContent
    );
    setMessages((prev) => [...prev, savedAssistantMsg]);

    // Bump conversation timestamp in sidebar
    const nowIso = new Date().toISOString();
    setConversations((prev) => {
      const updated = prev.map((c) =>
        c.id === targetConversationId ? { ...c, updated_at: nowIso } : c
      );
      return [...updated].sort(
        (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
      );
    });
  };

  const executeChatImageGeneration = async (
    targetConversationId: string,
    originalPrompt: string,
    extractedPrompt: string,
    seedOverride?: number
  ) => {
    if (!session?.user || !supabase) return;

    setIsGeneratingChatImage(true);
    try {
      const generated = await sharedImageEngine.generateImage({
        prompt: extractedPrompt,
        seed: seedOverride,
        context: 'chat',
      });

      const payload: ChatImagePayload = {
        version: 1,
        prompt: originalPrompt,
        imagePrompt: extractedPrompt,
        model: generated.model,
        width: generated.width,
        height: generated.height,
        seed: generated.seed,
        timeMs: generated.timeMs,
        storagePath: null,
        savedImageId: null,
      };

      const savedAssistantMsg = await insertMessage(
        targetConversationId,
        session.user.id,
        'assistant',
        serializeChatImageMessage(payload)
      );

      setRuntimeChatImages((prev) => ({
        ...prev,
        [savedAssistantMsg.id]: {
          blob: generated.blob,
          objectUrl: generated.objectUrl,
          savedRecord: null,
        },
      }));

      if (activeConversationIdRef.current === targetConversationId) {
        setMessages((prev) => [...prev, savedAssistantMsg]);
      }

      const nowIso = new Date().toISOString();
      setConversations((prev) => {
        const updated = prev.map((c) =>
          c.id === targetConversationId ? { ...c, updated_at: nowIso } : c
        );
        return [...updated].sort(
          (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
        );
      });
    } finally {
      setIsGeneratingChatImage(false);
    }
  };

  const handleSendMessage = async ({
    prompt,
    mode,
    webSearch,
    hasAttachment = false,
    imageAttachment,
  }: {
    prompt: string;
    mode: AssistantMode;
    webSearch: boolean;
    hasAttachment?: boolean;
    imageAttachment?: {
      storagePath: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      dataUrl: string;
    };
  }) => {
    if (!session?.user || !supabase) return;

    lastRequestOptionsRef.current = { mode, webSearch };
    setIsSending(true);
    setChatError(null);

    if (imageAttachment) {
      uploadedImageDataUrlsRef.current = {
        ...uploadedImageDataUrlsRef.current,
        [imageAttachment.storagePath]: imageAttachment.dataUrl,
      };
      setUploadedImageDataUrls((prev) => ({
        ...prev,
        [imageAttachment.storagePath]: imageAttachment.dataUrl,
      }));
    }

    const storedUserContent = imageAttachment
      ? serializeUserMessageWithAttachment(prompt, {
          version: 1,
          kind: 'image',
          fileName: imageAttachment.fileName,
          mimeType: imageAttachment.mimeType,
          storagePath: imageAttachment.storagePath,
          sizeBytes: imageAttachment.sizeBytes,
        })
      : prompt;

    const imageIntent = detectImageGenerationIntent(prompt, {
      hasAttachment: hasAttachment || Boolean(imageAttachment),
    });

    try {
      let targetConversationId = activeConversationId;
      if (!targetConversationId) {
        const title = deriveConversationTitle(
          imageAttachment && !prompt.trim() ? imageAttachment.fileName : prompt
        );
        const created = await createConversation(session.user.id, title, selectedModel);
        targetConversationId = created.id;
        activeConversationIdRef.current = created.id;
        setActiveConversationId(created.id);
        setConversations((prev) => [created, ...prev]);
      }

      const savedUserMsg = await insertMessage(
        targetConversationId,
        session.user.id,
        'user',
        storedUserContent
      );
      const updatedHistory = [...messages, savedUserMsg];
      setMessages(updatedHistory);

      if (imageIntent.isImageRequest) {
        await executeChatImageGeneration(
          targetConversationId,
          prompt,
          imageIntent.extractedPrompt
        );
      } else {
        await requestAssistantReply(targetConversationId, updatedHistory, mode, webSearch);
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setIsSending(false);
    }
  };

  const handleEditAndResendMessage = async (messageId: string, editedVisibleText: string) => {
    if (!session?.user || !supabase || !activeConversationId || isSending) return;
    const trimmed = editedVisibleText.trim();
    if (!trimmed) return;

    const targetIndex = messages.findIndex((m) => m.id === messageId && m.role === 'user');
    if (targetIndex === -1) return;

    const targetMsg = messages[targetIndex];
    const { attachment } = parseAttachmentMessage(targetMsg.content);
    const updatedStoredContent = attachment
      ? serializeUserMessageWithAttachment(trimmed, attachment)
      : trimmed;

    const preservedPrefix = messages.slice(0, targetIndex);
    const updatedUserMsg: ChatMessage = { ...targetMsg, content: updatedStoredContent };
    const nextHistory = [...preservedPrefix, updatedUserMsg];
    const supersededIds = messages.slice(targetIndex + 1).map((m) => m.id);

    setIsSending(true);
    setChatError(null);
    setMessages(nextHistory);

    try {
      await updateMessageContent(messageId, updatedStoredContent);
      if (supersededIds.length > 0) {
        await deleteMessagesByIds(supersededIds);
      }

      const hasAttachment = Boolean(attachment) || trimmed.includes('\n---\nAttached File (');
      const imageIntent = detectImageGenerationIntent(trimmed, { hasAttachment });
      if (imageIntent.isImageRequest) {
        await executeChatImageGeneration(
          activeConversationId,
          trimmed,
          imageIntent.extractedPrompt
        );
      } else {
        const { mode, webSearch } = lastRequestOptionsRef.current;
        await requestAssistantReply(activeConversationId, nextHistory, mode, webSearch);
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to resend edited message.');
    } finally {
      setIsSending(false);
    }
  };

  const handleRetryLastMessage = async () => {
    if (!session?.user || !supabase || !activeConversationId || messages.length === 0 || isSending) {
      return;
    }
    const last = messages[messages.length - 1];
    if (last?.role !== 'user') return;

    setIsSending(true);
    setChatError(null);
    try {
      const { attachment, text: visibleText } = parseAttachmentMessage(last.content);
      const hasAttachment = Boolean(attachment) || last.content.includes('\n---\nAttached File (');
      const imageIntent = detectImageGenerationIntent(visibleText, { hasAttachment });
      if (imageIntent.isImageRequest) {
        await executeChatImageGeneration(
          activeConversationId,
          visibleText,
          imageIntent.extractedPrompt
        );
      } else {
        const { mode, webSearch } = lastRequestOptionsRef.current;
        await requestAssistantReply(activeConversationId, messages, mode, webSearch);
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setIsSending(false);
    }
  };

  const handleSaveChatImageToLibrary = async (
    messageId: string,
    payload: ChatImagePayload,
    blob: Blob
  ) => {
    if (!session?.user || savingChatImageIds[messageId]) return;
    setSavingChatImageIds((prev) => ({ ...prev, [messageId]: true }));
    setChatError(null);
    try {
      const record = await saveGeneratedImageToAccount({
        userId: session.user.id,
        blob,
        prompt: payload.prompt,
        modelName: payload.model,
        width: payload.width,
        height: payload.height,
        seed: payload.seed,
      });

      setSavedImages((prev) => [record, ...prev]);
      setRuntimeChatImages((prev) => {
        const existing = prev[messageId];
        if (!existing) return prev;
        return {
          ...prev,
          [messageId]: { ...existing, savedRecord: record },
        };
      });

      const updatedPayload: ChatImagePayload = {
        ...payload,
        storagePath: record.storage_path,
        savedImageId: record.id,
      };
      const updatedContent = serializeChatImageMessage(updatedPayload);
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, content: updatedContent } : m))
      );
      await updateMessageContent(messageId, updatedContent).catch(() => {});
    } catch (err) {
      setChatError(
        err instanceof Error
          ? err.message
          : 'Failed to save image to your private Supabase Library.'
      );
    } finally {
      setSavingChatImageIds((prev) => ({ ...prev, [messageId]: false }));
    }
  };

  const handleRegenerateChatImage = async (payload: ChatImagePayload) => {
    if (!activeConversationId || isSending) return;
    setIsSending(true);
    setChatError(null);
    try {
      await executeChatImageGeneration(
        activeConversationId,
        payload.prompt,
        payload.imagePrompt || payload.prompt,
        payload.seed
      );
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to regenerate local image.');
    } finally {
      setIsSending(false);
    }
  };

  const handleTranscribeAudio = async (
    audioBlob: Blob,
    fileName: string,
    durationSec: number
  ): Promise<string> => {
    if (!session?.user || !supabase) {
      throw new Error('Please sign in to use voice input.');
    }

    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (!accessToken) {
      throw new Error('Your authentication session expired. Please sign in again.');
    }

    const sendTranscribeRequest = async (): Promise<{
      ok: boolean;
      status: number;
      isHtml: boolean;
      data: { text?: string; error?: string };
    }> => {
      const formData = new FormData();
      formData.append('audio', audioBlob, fileName);
      formData.append('durationSec', String(Math.round(durationSec)));

      const response = await fetch('/api/transcribe', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        body: formData,
      });

      const rawBody = await response.text();
      const trimmed = rawBody.trim();
      const looksLikeHtml =
        trimmed.startsWith('<!') || trimmed.startsWith('<html') || trimmed.startsWith('<HTML');

      if (looksLikeHtml) {
        return { ok: false, status: response.status, isHtml: true, data: {} };
      }

      try {
        const parsed = trimmed
          ? (JSON.parse(trimmed) as { text?: string; error?: string })
          : {};
        return { ok: response.ok, status: response.status, isHtml: false, data: parsed };
      } catch {
        return { ok: false, status: response.status, isHtml: false, data: {} };
      }
    };

    let result = await sendTranscribeRequest();
    const retryDelays = [1200, 2000];
    for (let attempt = 0; attempt < retryDelays.length && result.isHtml; attempt++) {
      await new Promise((r) => setTimeout(r, retryDelays[attempt]));
      result = await sendTranscribeRequest();
    }

    if (result.isHtml) {
      throw new Error(
        `Transcription service returned HTML (HTTP ${result.status}) instead of JSON. Please try again.`
      );
    }

    if (!result.ok || !result.data.text) {
      throw new Error(
        result.data.error ||
          `Unable to transcribe voice recording (HTTP ${result.status}).`
      );
    }

    return result.data.text;
  };

  const handleExportMarkdown = () => {
    if (messages.length === 0) return;
    const activeConv = conversations.find((c) => c.id === activeConversationId);
    const title = activeConv?.title || 'ABABEL AI Conversation';
    const content = `# ${title}\n\n${messages
      .map((m) => {
        const parsedImg = m.role === 'assistant' ? parseChatImageMessage(m.content) : null;
        const body = parsedImg
          ? formatChatImageSummaryForContext(parsedImg)
          : extractVisibleMessageText(m.content);
        return `### ${m.role === 'user' ? 'You' : 'ABABEL AI'}\n\n${body}`;
      })
      .join('\n\n---\n\n')}`;

    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSignOut = async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F5FB] dark:bg-[#0D0B14]">
        <div className="w-9 h-9 rounded-full border-2 border-violet-600 border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!isSupabaseConfigured || !session || passwordRecoveryMode) {
    return (
      <AuthScreen
        initialMode={passwordRecoveryMode ? 'reset' : 'signin'}
        initialError={authRedirectError}
        onPasswordResetComplete={() => {
          setPasswordRecoveryMode(false);
          setAuthRedirectError(null);
        }}
      />
    );
  }

  const userEmail = session.user.email || '';
  const metadataName =
    (session.user.user_metadata?.full_name as string | undefined) ||
    (session.user.user_metadata?.name as string | undefined);
  const effectiveFullName = profile?.full_name || metadataName || '';
  const userFirstName = getFirstName(effectiveFullName, userEmail);
  const activeTitle =
    conversations.find((c) => c.id === activeConversationId)?.title || 'ABABEL AI Chat';

  return (
    <div className="min-h-screen flex bg-gradient-to-br from-[#F4F1FD] via-[#FAF9FF] to-[#EEF3FF] dark:from-[#0C0A14] dark:via-[#110E1D] dark:to-[#0D111E] text-slate-900 dark:text-slate-100">
      <Sidebar
        isOpenMobile={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        conversations={conversations}
        activeConversationId={activeConversationId}
        onSelectConversation={(id) => void handleSelectConversation(id)}
        onNewChat={handleNewChat}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchInputRef={searchInputRef}
        profile={profile}
        userEmail={userEmail}
        onOpenProfileModal={() => setProfileModalOpen(true)}
        onSignOut={() => void handleSignOut()}
      />

      <div className="flex-1 flex flex-col min-w-0 h-screen">
        <TopBar
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          selectedModel={selectedModel}
          onSelectModel={setSelectedModel}
          theme={theme}
          onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
          onFocusSearch={() => {
            if (window.innerWidth < 1024) {
              setMobileMenuOpen(true);
            } else {
              searchInputRef.current?.focus();
            }
          }}
          onShare={() => setShareModalOpen(true)}
          onExport={handleExportMarkdown}
          onOpenUpgrade={() => setUpgradeModalOpen(true)}
          hasActiveMessages={messages.length > 0}
        />

        {activeSection === 'explore' && (
          <ChatWorkspace
            userFirstName={userFirstName}
            userId={session.user.id}
            messages={messages}
            isLoadingMessages={loadingMessages}
            isSending={isSending}
            isGeneratingImage={isGeneratingChatImage}
            imageEngineState={imageEngineState}
            onAbortImageGeneration={() => void sharedImageEngine.abort()}
            runtimeChatImages={runtimeChatImages}
            uploadedImageDataUrls={uploadedImageDataUrls}
            savedImages={savedImages}
            savingChatImageIds={savingChatImageIds}
            onSaveChatImageToLibrary={handleSaveChatImageToLibrary}
            onRegenerateChatImage={handleRegenerateChatImage}
            chatError={chatError}
            onDismissError={() => setChatError(null)}
            canRetry={
              Boolean(activeConversationId) &&
              messages.length > 0 &&
              messages[messages.length - 1]?.role === 'user'
            }
            onRetryLastMessage={handleRetryLastMessage}
            onEditAndResendMessage={handleEditAndResendMessage}
            onSendMessage={handleSendMessage}
            onTranscribeAudio={handleTranscribeAudio}
            onOpenImageStudio={(initial) => {
              setImageStudioPrompt(initial || '');
              setActiveSection('image-studio');
            }}
            draftPrompt={draftPrompt}
            onClearDraftPrompt={() => setDraftPrompt(undefined)}
            onFileUploaded={() => {
              void fetchUserFiles().then(setUserFiles).catch(() => {});
            }}
          />
        )}

        {activeSection === 'image-studio' && (
          <ImageStudio
            userId={session.user.id}
            initialPrompt={imageStudioPrompt}
            savedImages={savedImages}
            onImageSaved={(record) => setSavedImages((prev) => [record, ...prev])}
            onDeleteSavedImage={async (record) => {
              await deleteGeneratedImage(record);
              setSavedImages((prev) => prev.filter((item) => item.id !== record.id));
            }}
            onBackToChat={() => setActiveSection('explore')}
          />
        )}

        {activeSection === 'library' && (
          <LibraryView
            images={savedImages}
            loading={loadingImages}
            error={imagesError}
            onRefresh={() => {
              setLoadingImages(true);
              void fetchGeneratedImages()
                .then((data) => {
                  setSavedImages(data);
                  setImagesError(null);
                })
                .catch((err) =>
                  setImagesError(err instanceof Error ? err.message : 'Unable to refresh library.')
                )
                .finally(() => setLoadingImages(false));
            }}
            onDeleteImage={async (record) => {
              await deleteGeneratedImage(record);
              setSavedImages((prev) => prev.filter((item) => item.id !== record.id));
            }}
            onOpenImageStudio={(prompt) => {
              setImageStudioPrompt(prompt || '');
              setActiveSection('image-studio');
            }}
          />
        )}

        {activeSection === 'files' && (
          <FilesView
            userId={session.user.id}
            files={userFiles}
            loading={loadingFiles}
            error={filesError}
            onRefresh={() => {
              setLoadingFiles(true);
              void fetchUserFiles()
                .then((data) => {
                  setUserFiles(data);
                  setFilesError(null);
                })
                .catch((err) =>
                  setFilesError(err instanceof Error ? err.message : 'Unable to refresh files.')
                )
                .finally(() => setLoadingFiles(false));
            }}
            onFileAdded={(record) => setUserFiles((prev) => [record, ...prev])}
            onDeleteFile={async (record) => {
              await deleteUserFile(record);
              setUserFiles((prev) => prev.filter((item) => item.id !== record.id));
            }}
            onAskAboutFile={(promptText) => {
              setActiveConversationId(null);
              setMessages([]);
              setDraftPrompt(promptText);
              setActiveSection('explore');
            }}
          />
        )}

        {activeSection === 'history' && (
          <HistoryView
            conversations={conversations}
            loading={loadingConversations}
            onOpenConversation={(id) => void handleSelectConversation(id)}
            onNewChat={handleNewChat}
            onRenameConversation={handleRenameConversation}
            onDeleteConversation={handleDeleteConversation}
          />
        )}
      </div>

      {profileModalOpen && (
        <ProfileModal
          profile={profile}
          userId={session.user.id}
          userEmail={userEmail}
          onClose={() => setProfileModalOpen(false)}
          onProfileUpdated={setProfile}
          onUpdateProfile={async (uid, fullName) =>
            updateProfile(uid, { full_name: fullName, email: userEmail })
          }
        />
      )}

      {shareModalOpen && (
        <ShareModal
          title={activeTitle}
          messages={messages}
          onClose={() => setShareModalOpen(false)}
        />
      )}

      {upgradeModalOpen && <UpgradeModal onClose={() => setUpgradeModalOpen(false)} />}
    </div>
  );
}
