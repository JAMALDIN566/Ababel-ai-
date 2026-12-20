import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowRight,
  BarChart3,
  BookmarkCheck,
  Check,
  CloudUpload,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Lightbulb,
  Loader2,
  Mic,
  Paperclip,
  Pencil,
  PenLine,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import {
  extractVisibleMessageText,
  parseAssistantSourcesMessage,
  parseAttachmentMessage,
} from '../lib/chatContent';
import { formatBytes, formatRelativeTime } from '../lib/formatters';
import { uploadUserFile, validateUserUpload } from '../lib/database';
import type { ImageEngineState } from '../lib/imageEngine';
import { parseChatImageMessage, type ChatImagePayload } from '../lib/imageIntent';
import { prepareImageBlobForVision } from '../lib/imageUpload';
import type { AssistantMode, ChatMessage, GeneratedImageRecord } from '../types/ababel';
import { HeroOrb } from './BrandMark';

interface AttachedContext {
  kind: 'image' | 'file';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
  excerpt: string;
  imageDataUrl?: string;
  savedToAccount: boolean;
}

interface ChatWorkspaceProps {
  userFirstName: string;
  userId: string;
  messages: ChatMessage[];
  isLoadingMessages: boolean;
  isSending: boolean;
  isGeneratingImage: boolean;
  imageEngineState: ImageEngineState;
  onAbortImageGeneration: () => void;
  runtimeChatImages: Record<
    string,
    { blob: Blob; objectUrl: string; savedRecord: GeneratedImageRecord | null }
  >;
  uploadedImageDataUrls: Record<string, string>;
  savedImages: GeneratedImageRecord[];
  savingChatImageIds: Record<string, boolean>;
  onSaveChatImageToLibrary: (
    messageId: string,
    payload: ChatImagePayload,
    blob: Blob
  ) => Promise<void>;
  onRegenerateChatImage: (payload: ChatImagePayload) => Promise<void>;
  chatError: string | null;
  onDismissError: () => void;
  canRetry?: boolean;
  onRetryLastMessage?: () => Promise<void>;
  onEditAndResendMessage?: (messageId: string, editedText: string) => Promise<void>;
  onSendMessage: (params: {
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
  }) => Promise<void>;
  onTranscribeAudio: (
    audioBlob: Blob,
    fileName: string,
    durationSec: number
  ) => Promise<string>;
  onOpenImageStudio: (initialPrompt?: string) => void;
  draftPrompt?: string;
  onClearDraftPrompt?: () => void;
  onFileUploaded?: () => void;
}

const MAX_RECORDING_SECONDS = 180;
const MAX_VOICE_BYTES = 10 * 1024 * 1024;

const RECORDING_MIME_CANDIDATES: Array<{
  mime: string;
  ext: string;
  uploadMime: string;
}> = [
  { mime: 'audio/webm;codecs=opus', ext: 'webm', uploadMime: 'audio/webm' },
  { mime: 'audio/webm', ext: 'webm', uploadMime: 'audio/webm' },
  { mime: 'audio/ogg;codecs=opus', ext: 'ogg', uploadMime: 'audio/ogg' },
  { mime: 'audio/ogg', ext: 'ogg', uploadMime: 'audio/ogg' },
  { mime: 'audio/mp4', ext: 'm4a', uploadMime: 'audio/mp4' },
];

function formatRecordingTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function CodeBlock({ className, children }: { className?: string; children: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  const text = String(children).replace(/\n$/, '');
  const isBlock = Boolean(className) || text.includes('\n');

  if (!isBlock) {
    return (
      <code className="px-1.5 py-0.5 rounded-md bg-violet-100/70 dark:bg-violet-950/70 text-violet-900 dark:text-violet-200 font-mono text-[12.5px]">
        {children}
      </code>
    );
  }

  const language = className?.replace('language-', '') || 'code';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard denial
    }
  };

  return (
    <div className="my-3 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100">
      <div className="flex items-center justify-between px-3.5 py-2 bg-slate-900 border-b border-slate-800 text-[11px] font-mono text-slate-400">
        <span>{language}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 text-slate-300 hover:text-white cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-xs leading-relaxed font-mono">
        <code>{text}</code>
      </pre>
    </div>
  );
}

export function ChatWorkspace({
  userFirstName,
  userId,
  messages,
  isLoadingMessages,
  isSending,
  isGeneratingImage,
  imageEngineState,
  onAbortImageGeneration,
  runtimeChatImages,
  uploadedImageDataUrls,
  savedImages,
  savingChatImageIds,
  onSaveChatImageToLibrary,
  onRegenerateChatImage,
  chatError,
  onDismissError,
  canRetry = false,
  onRetryLastMessage,
  onEditAndResendMessage,
  onSendMessage,
  onTranscribeAudio,
  onOpenImageStudio,
  draftPrompt,
  onClearDraftPrompt,
  onFileUploaded,
}: ChatWorkspaceProps) {
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<AssistantMode>('chat');
  const [webSearch, setWebSearch] = useState(false);
  const [attachment, setAttachment] = useState<AttachedContext | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);

  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const timerIntervalRef = useRef<number | null>(null);
  const cancelledRecordingRef = useRef(false);
  const recordingStartMsRef = useRef(0);
  const selectedFormatRef = useRef<{ ext: string; uploadMime: string }>({
    ext: 'webm',
    uploadMime: 'audio/webm',
  });

  useEffect(() => {
    if (draftPrompt) {
      setInput(draftPrompt);
      onClearDraftPrompt?.();
      textareaRef.current?.focus();
    }
  }, [draftPrompt, onClearDraftPrompt]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isSending]);

  const stopRecordingTimer = () => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  };

  const releaseMicrophoneStream = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      mediaStreamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      cancelledRecordingRef.current = true;
      stopRecordingTimer();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore cleanup errors
        }
      }
      releaseMicrophoneStream();
    };
  }, []);

  const insertTranscriptIntoInput = (transcript: string) => {
    const cleaned = transcript.trim();
    if (!cleaned) return;

    setInput((prev) => {
      if (!prev.trim()) return cleaned;
      const separator = /\s$/.test(prev) ? '' : ' ';
      return `${prev}${separator}${cleaned}`;
    });

    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, 176)}px`;
        const end = el.value.length;
        el.setSelectionRange(end, end);
      }
    });
  };

  const stopAndTranscribe = () => {
    stopRecordingTimer();
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      cancelledRecordingRef.current = false;
      try {
        recorder.stop();
      } catch {
        releaseMicrophoneStream();
        setVoiceState('idle');
        setVoiceError('Unable to stop audio recording cleanly.');
      }
    } else {
      releaseMicrophoneStream();
      setVoiceState('idle');
    }
  };

  const cancelRecording = () => {
    cancelledRecordingRef.current = true;
    stopRecordingTimer();
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors during cancel
      }
    }
    audioChunksRef.current = [];
    releaseMicrophoneStream();
    setRecordingSeconds(0);
    setVoiceState('idle');
    setVoiceError(null);
  };

  const startRecording = async () => {
    setVoiceError(null);
    setUploadError(null);

    if (
      typeof window === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      setVoiceError(
        'Voice recording is not supported in this browser. Please use a modern Chrome, Edge, Firefox, or Safari browser.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const supportedCandidate =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? RECORDING_MIME_CANDIDATES.find((c) => MediaRecorder.isTypeSupported(c.mime))
          : undefined;

      const recorder = supportedCandidate
        ? new MediaRecorder(stream, { mimeType: supportedCandidate.mime })
        : new MediaRecorder(stream);

      const fallbackBaseMime = (recorder.mimeType || 'audio/webm').split(';')[0].toLowerCase();
      selectedFormatRef.current = supportedCandidate
        ? { ext: supportedCandidate.ext, uploadMime: supportedCandidate.uploadMime }
        : {
            ext: fallbackBaseMime.includes('ogg')
              ? 'ogg'
              : fallbackBaseMime.includes('mp4')
                ? 'm4a'
                : fallbackBaseMime.includes('mpeg')
                  ? 'mp3'
                  : fallbackBaseMime.includes('wav')
                    ? 'wav'
                    : 'webm',
            uploadMime: fallbackBaseMime || 'audio/webm',
          };

      audioChunksRef.current = [];
      cancelledRecordingRef.current = false;
      recordingStartMsRef.current = Date.now();
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        stopRecordingTimer();
        releaseMicrophoneStream();
        audioChunksRef.current = [];
        setRecordingSeconds(0);
        setVoiceState('idle');
        setVoiceError('Audio recording failed unexpectedly. Please check your microphone.');
      };

      recorder.onstop = async () => {
        stopRecordingTimer();
        releaseMicrophoneStream();
        mediaRecorderRef.current = null;

        const wasCancelled = cancelledRecordingRef.current;
        const durationSec = Math.max(
          1,
          Math.round((Date.now() - recordingStartMsRef.current) / 1000)
        );
        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        setRecordingSeconds(0);

        if (wasCancelled) {
          setVoiceState('idle');
          return;
        }

        const { ext, uploadMime } = selectedFormatRef.current;
        const audioBlob = new Blob(chunks, { type: uploadMime });

        if (audioBlob.size < 256) {
          setVoiceState('idle');
          setVoiceError('No audio was captured. Speak clearly before stopping.');
          return;
        }

        if (audioBlob.size > MAX_VOICE_BYTES) {
          setVoiceState('idle');
          setVoiceError(
            'Recording exceeds the 10 MB upload limit. Please keep clips under 3 minutes.'
          );
          return;
        }

        setVoiceState('transcribing');
        try {
          const transcript = await onTranscribeAudio(
            audioBlob,
            `voice-note.${ext}`,
            durationSec
          );
          insertTranscriptIntoInput(transcript);
        } catch (err) {
          setVoiceError(
            err instanceof Error
              ? err.message
              : 'Unable to transcribe audio. Please try again.'
          );
        } finally {
          setVoiceState('idle');
        }
      };

      setRecordingSeconds(0);
      setVoiceState('recording');
      recorder.start(250);

      timerIntervalRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - recordingStartMsRef.current) / 1000);
        setRecordingSeconds(elapsed);
        if (elapsed >= MAX_RECORDING_SECONDS) {
          stopAndTranscribe();
        }
      }, 250);
    } catch (err) {
      stopRecordingTimer();
      releaseMicrophoneStream();
      setVoiceState('idle');

      const domErr = err as { name?: string; message?: string };
      if (domErr?.name === 'NotAllowedError' || domErr?.name === 'PermissionDeniedError') {
        const docWithPolicy = document as Document & {
          permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
          featurePolicy?: { allowsFeature?: (feature: string) => boolean };
        };
        const policyAllowsMic =
          docWithPolicy.permissionsPolicy?.allowsFeature?.('microphone') ??
          docWithPolicy.featurePolicy?.allowsFeature?.('microphone') ??
          true;

        if (!policyAllowsMic || /permissions policy/i.test(domErr?.message || '')) {
          setVoiceError(
            'Microphone is blocked by the preview frame policy. Reload this browser tab (or open the app URL in a new tab) and allow microphone access.'
          );
        } else {
          const perm =
            navigator.permissions && typeof navigator.permissions.query === 'function'
              ? await navigator.permissions
                  .query({ name: 'microphone' as PermissionName })
                  .catch(() => null)
              : null;
          if (perm?.state === 'denied') {
            setVoiceError(
              'Microphone access is blocked in your browser site settings. Click the site-settings icon in the address bar, allow Microphone, and try again.'
            );
          } else {
            setVoiceError(
              'Microphone permission was denied. Click the microphone button again and choose Allow.'
            );
          }
        }
      } else if (domErr?.name === 'NotFoundError' || domErr?.name === 'DevicesNotFoundError') {
        setVoiceError('No microphone device was found. Connect a microphone and try again.');
      } else if (domErr?.name === 'NotReadableError' || domErr?.name === 'TrackStartError') {
        setVoiceError(
          'Your microphone is currently in use by another application or unavailable.'
        );
      } else {
        setVoiceError(
          domErr?.message || 'Unable to access your microphone. Please check browser permissions.'
        );
      }
    }
  };

  const handleToggleVoice = () => {
    if (voiceState === 'transcribing') return;
    if (voiceState === 'recording') {
      stopAndTranscribe();
    } else {
      void startRecording();
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadError(null);
    setUploadingFile(true);
    try {
      const mimeType = validateUserUpload(file);
      const isImage = mimeType.startsWith('image/');
      let excerpt = '';
      let imageDataUrl: string | undefined;

      if (isImage) {
        imageDataUrl = await prepareImageBlobForVision(file);
        excerpt = '';
      } else if (mimeType.startsWith('text/') || mimeType === 'application/json') {
        const rawText = await file.text();
        excerpt = rawText.slice(0, 6000);
      } else {
        excerpt = `[Uploaded file: ${file.name} (${mimeType}, ${Math.round(file.size / 1024)} KB)]`;
      }

      const uploadedRecord = await uploadUserFile(userId, file);
      onFileUploaded?.();

      setAttachment({
        kind: isImage ? 'image' : 'file',
        fileName: file.name,
        mimeType,
        sizeBytes: file.size,
        storagePath: uploadedRecord.storage_path,
        excerpt,
        imageDataUrl,
        savedToAccount: true,
      });
      textareaRef.current?.focus();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to attach file.');
    } finally {
      setUploadingFile(false);
    }
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    const textToCopy = extractVisibleMessageText(msg.content).trim();
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedMessageId(msg.id);
      setTimeout(() => {
        setCopiedMessageId((prev) => (prev === msg.id ? null : prev));
      }, 1800);
    } catch {
      // Ignore clipboard denial
    }
  };

  const handleStartEditMessage = (msg: ChatMessage) => {
    setEditingMessageId(msg.id);
    setEditDraft(extractVisibleMessageText(msg.content));
  };

  const handleCancelEditMessage = () => {
    setEditingMessageId(null);
    setEditDraft('');
  };

  const handleSaveEditMessage = async (messageId: string) => {
    const trimmed = editDraft.trim();
    if (!trimmed || !onEditAndResendMessage || isSending) return;
    setEditingMessageId(null);
    setEditDraft('');
    await onEditAndResendMessage(messageId, trimmed);
  };

  const handleDownloadChatImage = async (imageUrl: string, payload: ChatImagePayload) => {
    const fileName = `ababel-${payload.model}-${payload.seed || 'local'}.png`;
    try {
      if (imageUrl.startsWith('blob:')) {
        const a = document.createElement('a');
        a.href = imageUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
      const res = await fetch(imageUrl);
      const blob = await res.blob();
      const tmpUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = tmpUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(tmpUrl);
    } catch {
      const a = document.createElement('a');
      a.href = imageUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSending) return;

    const trimmed = input.trim();
    if (!trimmed && !attachment) return;

    const currentAttachment = attachment;
    const hadAttachment = Boolean(currentAttachment);
    const isImageAttachment =
      currentAttachment?.kind === 'image' && Boolean(currentAttachment.imageDataUrl);

    const fullPrompt = currentAttachment
      ? isImageAttachment
        ? trimmed || 'Please analyze this image in detail (objects, text/OCR, charts, diagrams, or context).'
        : `${trimmed || 'Please analyze the attached file.'}\n\n---\nAttached File (${currentAttachment.fileName}):\n${currentAttachment.excerpt}`
      : trimmed;

    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    setAttachment(null);
    setUploadError(null);

    await onSendMessage({
      prompt: fullPrompt,
      mode,
      webSearch,
      hasAttachment: hadAttachment,
      ...(isImageAttachment && currentAttachment?.imageDataUrl
        ? {
            imageAttachment: {
              storagePath: currentAttachment.storagePath,
              fileName: currentAttachment.fileName,
              mimeType: currentAttachment.mimeType,
              sizeBytes: currentAttachment.sizeBytes,
              dataUrl: currentAttachment.imageDataUrl,
            },
          }
        : {}),
    });
  };

  const handleCardSelect = (
    selectedMode: AssistantMode,
    starterPrompt: string
  ) => {
    setMode(selectedMode);
    setInput(starterPrompt);
    textareaRef.current?.focus();
  };

  const featureCards: Array<{
    title: string;
    description: string;
    mode: AssistantMode;
    starter: string;
    icon: React.ComponentType<{ className?: string }>;
    iconBg: string;
    iconColor: string;
  }> = [
    {
      title: 'Write & Create',
      description: 'Generate content, blogs, marketing copy, and more.',
      mode: 'write',
      starter: 'Write a compelling product launch announcement for ',
      icon: PenLine,
      iconBg: 'bg-purple-100/90 dark:bg-purple-950/70',
      iconColor: 'text-purple-600 dark:text-purple-300',
    },
    {
      title: 'Analyze Data',
      description: 'Find insights, create reports, and visualize data.',
      mode: 'analyze',
      starter: 'Analyze the key trends, metrics, and risks in ',
      icon: BarChart3,
      iconBg: 'bg-sky-100/90 dark:bg-sky-950/70',
      iconColor: 'text-sky-600 dark:text-sky-300',
    },
    {
      title: 'Build Ideas',
      description: 'Turn ideas into step-by-step plans and product concepts.',
      mode: 'ideas',
      starter: 'Create a step-by-step product roadmap and MVP plan for ',
      icon: Lightbulb,
      iconBg: 'bg-amber-100/90 dark:bg-amber-950/70',
      iconColor: 'text-amber-600 dark:text-amber-300',
    },
    {
      title: 'Create & Develop',
      description: 'Get help with code, UI/UX, apps, and digital products.',
      mode: 'code',
      starter: 'Architect and implement a clean TypeScript solution for ',
      icon: Code2,
      iconBg: 'bg-violet-100/90 dark:bg-violet-950/70',
      iconColor: 'text-violet-600 dark:text-violet-300',
    },
  ];

  const showWelcome = messages.length === 0 && !isLoadingMessages;

  const composerBox = (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="w-full rounded-3xl bg-white/95 dark:bg-[#191627]/95 border border-violet-100 dark:border-violet-900/50 shadow-[0_14px_40px_-14px_rgba(79,70,229,0.16)] p-4 sm:p-5 transition-shadow focus-within:ring-2 focus-within:ring-violet-500/25"
    >
      {attachment && (
        <div className="mb-3 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-violet-50 dark:bg-violet-950/50 border border-violet-100 dark:border-violet-900 text-xs text-violet-900 dark:text-violet-200">
          <div className="flex items-center gap-2.5 min-w-0">
            {attachment.kind === 'image' && attachment.imageDataUrl ? (
              <img
                src={attachment.imageDataUrl}
                alt={attachment.fileName}
                className="w-10 h-10 rounded-lg object-cover border border-violet-200 dark:border-violet-800 shrink-0"
              />
            ) : (
              <FileText className="w-4 h-4 shrink-0 text-violet-600 dark:text-violet-400" />
            )}
            <div className="min-w-0">
              <div className="truncate font-medium">{attachment.fileName}</div>
              <div className="text-[11px] text-violet-600/80 dark:text-violet-400/80">
                {attachment.kind === 'image' ? 'Image ready for vision analysis' : 'Saved to Files'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAttachment(null)}
            aria-label="Remove attachment"
            className="p-1 text-violet-500 hover:text-violet-800 dark:hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {(uploadError || voiceError) && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          <span>{voiceError || uploadError}</span>
          <button
            type="button"
            onClick={() => {
              setVoiceError(null);
              setUploadError(null);
            }}
            aria-label="Dismiss error"
            className="text-red-500 hover:text-red-700 dark:hover:text-red-200 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {voiceState === 'recording' && (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-xl bg-red-50/90 dark:bg-red-950/35 border border-red-200 dark:border-red-900/50 px-3 py-2 text-xs text-red-700 dark:text-red-200">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
            <span className="font-medium truncate">Recording voice...</span>
            <span className="font-mono tabular-nums text-[11px] text-red-600/90 dark:text-red-300/90 shrink-0">
              {formatRecordingTimer(recordingSeconds)} / {formatRecordingTimer(MAX_RECORDING_SECONDS)}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={cancelRecording}
              className="px-2 py-1 rounded-lg text-[11px] font-medium text-red-700 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={stopAndTranscribe}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-semibold hover:bg-red-700 cursor-pointer"
            >
              <Square className="w-2.5 h-2.5 fill-current" />
              <span>Stop</span>
            </button>
          </div>
        </div>
      )}

      {voiceState === 'transcribing' && (
        <div className="mb-3 flex items-center gap-2 rounded-xl bg-violet-50 dark:bg-violet-950/50 border border-violet-200/80 dark:border-violet-900/60 px-3 py-2 text-xs text-violet-800 dark:text-violet-200">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-600 dark:text-violet-400 shrink-0" />
          <span className="font-medium">Transcribing voice...</span>
        </div>
      )}

      <textarea
        ref={textareaRef}
        dir="auto"
        rows={showWelcome ? 2 : 1}
        value={input}
        onChange={(e) => {
          setInput(e.target.value);
          e.target.style.height = 'auto';
          e.target.style.height = `${Math.min(e.target.scrollHeight, 176)}px`;
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void handleSubmit();
          }
        }}
        placeholder="Ask me anything..."
        className="w-full resize-none bg-transparent text-sm sm:text-[15px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none leading-relaxed max-h-44"
      />

      <div className="mt-3 pt-2 flex flex-wrap items-center justify-between gap-2">
        {/* Left action buttons */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.csv,.json,.pdf,.png,.jpg,.jpeg,.webp"
            onChange={(e) => void handleFileSelected(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadingFile}
            title="Attach file (saved to your Files)"
            aria-label="Attach file"
            className="w-9 h-9 rounded-full border border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/70 hover:bg-violet-50 dark:hover:bg-violet-950/50 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
          >
            {uploadingFile ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Paperclip className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setWebSearch((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              webSearch
                ? 'border-violet-400 bg-violet-50 dark:bg-violet-950/70 text-violet-700 dark:text-violet-200'
                : 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Web search</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenImageStudio(input.trim() || undefined)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-800/60 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-violet-50 dark:hover:bg-violet-950/50 hover:text-violet-700 dark:hover:text-violet-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Image</span>
          </button>

          <button
            type="button"
            onClick={() => setMode((prev) => (prev === 'code' ? 'chat' : 'code'))}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              mode === 'code'
                ? 'border-violet-400 bg-violet-50 dark:bg-violet-950/70 text-violet-700 dark:text-violet-200'
                : 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Code</span>
          </button>
        </div>

        {/* Right voice + send controls */}
        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={handleToggleVoice}
            disabled={voiceState === 'transcribing' || isSending}
            title={
              voiceState === 'recording'
                ? 'Stop recording & transcribe'
                : voiceState === 'transcribing'
                  ? 'Transcribing voice...'
                  : 'Voice input (English, Urdu & Roman Urdu)'
            }
            aria-label={
              voiceState === 'recording'
                ? 'Stop voice recording'
                : voiceState === 'transcribing'
                  ? 'Transcribing voice'
                  : 'Start voice recording'
            }
            className={`w-9 h-9 rounded-full border flex items-center justify-center transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              voiceState === 'recording'
                ? 'border-red-400 bg-red-500 text-white shadow-[0_0_0_4px_rgba(239,68,68,0.2)] animate-pulse'
                : voiceState === 'transcribing'
                  ? 'border-violet-300 bg-violet-50 text-violet-600 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-300'
                  : 'border-slate-200 dark:border-slate-700/80 text-slate-500 dark:text-slate-300 hover:bg-violet-50 hover:text-violet-700 hover:border-violet-300 dark:hover:bg-violet-950/40 dark:hover:text-violet-300'
            }`}
          >
            {voiceState === 'transcribing' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : voiceState === 'recording' ? (
              <Square className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Mic className="w-4 h-4" />
            )}
          </button>

          <button
            type="submit"
            disabled={
              isSending ||
              voiceState !== 'idle' ||
              (!input.trim() && !attachment)
            }
            aria-label="Send message"
            className="w-10 h-10 rounded-full bg-gradient-to-br from-[#6D28D9] via-[#5B4BFF] to-[#3B82F6] text-white flex items-center justify-center shadow-[0_8px_18px_-4px_rgba(91,75,255,0.55)] hover:brightness-110 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {isSending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4 -translate-x-[1px]" />
            )}
          </button>
        </div>
      </div>
    </form>
  );

  if (showWelcome) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-4 sm:px-8 py-8 sm:py-12">
        <div className="w-full max-w-[780px] mx-auto">
          {/* Welcome Header */}
          <div className="text-center mb-7">
            <HeroOrb />
            <h1 className="mt-5 font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
              Hello, <span className="text-violet-600 dark:text-violet-400">{userFirstName}</span>
            </h1>
            <h2 className="mt-1 font-display text-2xl sm:text-[34px] font-bold tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
              What can we create today?
            </h2>
            <p className="mt-3 text-sm sm:text-[15px] text-slate-500 dark:text-slate-400 max-w-xl mx-auto leading-relaxed">
              Ask, explore ideas, generate content, analyze data, or build your next digital product
              with ABABEL AI.
            </p>
          </div>

          {chatError && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300">
              <span>{chatError}</span>
              <button
                type="button"
                onClick={onDismissError}
                className="text-red-500 hover:text-red-700 dark:hover:text-red-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Chat Composer */}
          <div className="mb-6">{composerBox}</div>

          {/* 2x2 Feature Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
            {featureCards.map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.title}
                  type="button"
                  onClick={() => handleCardSelect(card.mode, card.starter)}
                  className="group flex items-center justify-between gap-4 p-4 sm:p-5 rounded-2xl bg-white/90 dark:bg-[#181525]/90 border border-slate-200/75 dark:border-slate-800/80 shadow-[0_6px_24px_-12px_rgba(79,70,229,0.12)] hover:border-violet-300 dark:hover:border-violet-700 hover:-translate-y-0.5 transition-all text-left cursor-pointer"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div
                      className={`w-11 h-11 rounded-2xl ${card.iconBg} ${card.iconColor} flex items-center justify-center shrink-0`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display text-[15px] font-semibold text-slate-900 dark:text-white">
                        {card.title}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        {card.description}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-violet-500 dark:text-violet-400 shrink-0 group-hover:translate-x-0.5 transition-transform" />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Scrollable Conversation Thread */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-3xl mx-auto space-y-5">
          {isLoadingMessages ? (
            <div className="space-y-4">
              <div className="h-14 rounded-2xl bg-white/70 dark:bg-slate-800/40 animate-pulse w-2/3 ml-auto" />
              <div className="h-28 rounded-2xl bg-white/70 dark:bg-slate-800/40 animate-pulse w-5/6" />
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              const imagePayload = !isUser ? parseChatImageMessage(msg.content) : null;
              const userAttachmentParsed = isUser ? parseAttachmentMessage(msg.content) : null;
              const assistantSourcesParsed =
                !isUser && !imagePayload ? parseAssistantSourcesMessage(msg.content) : null;

              const uploadedImagePreviewUrl =
                userAttachmentParsed?.attachment?.kind === 'image'
                  ? uploadedImageDataUrls[userAttachmentParsed.attachment.storagePath] || null
                  : null;

              const runtimeImg = imagePayload ? runtimeChatImages[msg.id] : undefined;
              const matchedSaved = imagePayload
                ? runtimeImg?.savedRecord ||
                  savedImages.find(
                    (img) =>
                      (imagePayload.savedImageId && img.id === imagePayload.savedImageId) ||
                      (imagePayload.storagePath && img.storage_path === imagePayload.storagePath) ||
                      (img.seed === imagePayload.seed &&
                        img.model_name === imagePayload.model &&
                        img.prompt === imagePayload.prompt)
                  ) ||
                  null
                : null;
              const resolvedImageUrl = runtimeImg?.objectUrl || matchedSaved?.signedUrl || null;
              const isSavingThisImage = Boolean(savingChatImageIds[msg.id]);
              const isCopied = copiedMessageId === msg.id;
              const isEditingThis = isUser && editingMessageId === msg.id;

              return (
                <div
                  key={msg.id}
                  className={`group flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[88%] sm:max-w-[82%] rounded-2xl px-4 py-3.5 text-sm leading-relaxed ${
                      isUser
                        ? 'bg-gradient-to-br from-[#3A1E99] to-[#5B4BFF] text-white shadow-sm'
                        : 'bg-white dark:bg-[#191627] border border-slate-200/80 dark:border-slate-800 text-slate-800 dark:text-slate-100 shadow-xs'
                    }`}
                  >
                    {isUser ? (
                      <div className="space-y-2.5">
                        {userAttachmentParsed?.attachment && (
                          <div className="rounded-xl overflow-hidden border border-white/20 bg-black/15">
                            {uploadedImagePreviewUrl ? (
                              <img
                                src={uploadedImagePreviewUrl}
                                alt={userAttachmentParsed.attachment.fileName}
                                className="max-h-64 w-auto max-w-full object-contain"
                              />
                            ) : (
                              <div className="px-3 py-2 flex items-center gap-2 text-xs text-violet-100">
                                <ImageIcon className="w-4 h-4 shrink-0" />
                                <span className="truncate">
                                  {userAttachmentParsed.attachment.fileName}
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {isEditingThis ? (
                          <div className="space-y-2 min-w-[240px] sm:min-w-[340px]">
                            <textarea
                              dir="auto"
                              rows={3}
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                                  e.preventDefault();
                                  void handleSaveEditMessage(msg.id);
                                } else if (e.key === 'Escape') {
                                  handleCancelEditMessage();
                                }
                              }}
                              className="w-full rounded-xl bg-white/15 border border-white/30 p-2.5 text-sm text-white placeholder:text-violet-200 focus:outline-none focus:ring-2 focus:ring-white/40 resize-y"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={handleCancelEditMessage}
                                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={!editDraft.trim() || isSending}
                                onClick={() => void handleSaveEditMessage(msg.id)}
                                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white text-[#3A1E99] hover:bg-violet-50 text-xs font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <Send className="w-3 h-3" />
                                <span>Save &amp; Send</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div dir="auto" className="whitespace-pre-wrap break-words">
                            {userAttachmentParsed?.text ?? msg.content}
                          </div>
                        )}
                      </div>
                    ) : imagePayload ? (
                      <div className="space-y-3 min-w-[260px] sm:min-w-[340px]">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-violet-700 dark:text-violet-300">
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Local WebGPU · {imagePayload.model}</span>
                          </span>
                          <span className="font-mono tabular-nums">
                            {imagePayload.width}×{imagePayload.height}
                            {imagePayload.timeMs > 0
                              ? ` · ${(imagePayload.timeMs / 1000).toFixed(1)}s`
                              : ''}
                          </span>
                        </div>

                        {resolvedImageUrl ? (
                          <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
                            <img
                              src={resolvedImageUrl}
                              alt={imagePayload.prompt}
                              referrerPolicy="no-referrer"
                              className="w-full max-h-[420px] object-contain"
                            />
                          </div>
                        ) : (
                          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 p-5 text-center space-y-2.5">
                            <ImageIcon className="w-6 h-6 mx-auto text-slate-400" />
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              Local session image was not saved to your cloud Library.
                            </p>
                            <button
                              type="button"
                              disabled={isSending}
                              onClick={() => void onRegenerateChatImage(imagePayload)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 text-white text-xs font-semibold hover:bg-violet-700 cursor-pointer disabled:opacity-50"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>Regenerate locally</span>
                            </button>
                          </div>
                        )}

                        <p dir="auto" className="text-xs text-slate-600 dark:text-slate-300">
                          <span className="font-medium text-slate-800 dark:text-slate-100">
                            Prompt:
                          </span>{' '}
                          {imagePayload.prompt}
                        </p>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {resolvedImageUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleDownloadChatImage(resolvedImageUrl, imagePayload)
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Download</span>
                            </button>
                          )}

                          {matchedSaved ? (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                              <BookmarkCheck className="w-3.5 h-3.5" />
                              <span>Saved to Library</span>
                            </span>
                          ) : runtimeImg?.blob ? (
                            <button
                              type="button"
                              disabled={isSavingThisImage}
                              onClick={() =>
                                void onSaveChatImageToLibrary(
                                  msg.id,
                                  imagePayload,
                                  runtimeImg.blob
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#311B92] to-[#5B4BFF] text-white text-xs font-semibold hover:brightness-110 cursor-pointer disabled:opacity-60"
                            >
                              {isSavingThisImage ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CloudUpload className="w-3.5 h-3.5" />
                              )}
                              <span>{isSavingThisImage ? 'Saving...' : 'Save to Library'}</span>
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div dir="auto" className="prose prose-sm dark:prose-invert max-w-none prose-p:my-2 prose-headings:font-display prose-headings:my-2.5 prose-ul:my-2 prose-ol:my-2 prose-table:text-xs">
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            components={{
                              code({ className, children }) {
                                return <CodeBlock className={className}>{children}</CodeBlock>;
                              },
                              a({ href, children }) {
                                const safeHref =
                                  href && /^https?:\/\//i.test(href) ? href : undefined;
                                return (
                                  <a
                                    href={safeHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-violet-600 dark:text-violet-400 underline"
                                  >
                                    {children}
                                  </a>
                                );
                              },
                            }}
                          >
                            {assistantSourcesParsed?.text ?? msg.content}
                          </ReactMarkdown>
                        </div>

                        {assistantSourcesParsed && assistantSourcesParsed.sources.length > 0 && (
                          <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-800/80 space-y-1.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              <Globe className="w-3 h-3 text-violet-500" />
                              <span>Sources</span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {assistantSourcesParsed.sources.map((src) => (
                                <a
                                  key={src.url}
                                  href={src.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={src.title}
                                  className="inline-flex items-center gap-1.5 max-w-[260px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/70 hover:border-violet-300 dark:hover:border-violet-700 text-[11px] text-slate-700 dark:text-slate-200 transition-colors"
                                >
                                  <ExternalLink className="w-3 h-3 text-violet-500 shrink-0" />
                                  <span className="truncate">{src.title}</span>
                                </a>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div
                      className={`mt-2 flex items-center gap-2 text-[10px] tabular-nums ${
                        isUser ? 'justify-end text-violet-100/80' : 'justify-between text-slate-400'
                      }`}
                    >
                      <span>{formatRelativeTime(msg.created_at)}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyMessage(msg)}
                          title="Copy message"
                          aria-label="Copy message"
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md transition-colors cursor-pointer ${
                            isUser
                              ? 'text-violet-100/90 hover:bg-white/15 hover:text-white'
                              : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-100'
                          }`}
                        >
                          {isCopied ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>

                        {isUser && !isEditingThis && onEditAndResendMessage && (
                          <button
                            type="button"
                            disabled={isSending}
                            onClick={() => handleStartEditMessage(msg)}
                            title="Edit and resend message"
                            aria-label="Edit message"
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-violet-100/90 hover:bg-white/15 hover:text-white transition-colors cursor-pointer disabled:opacity-40"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {isSending && (
            <div className="flex justify-start">
              {isGeneratingImage ? (
                <div className="w-full max-w-md rounded-2xl px-4 py-3.5 bg-white dark:bg-[#191627] border border-violet-200/80 dark:border-violet-900/60 shadow-xs space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-violet-800 dark:text-violet-200">
                    <div className="flex items-center gap-2 min-w-0">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-600 dark:text-violet-400 shrink-0" />
                      <span className="truncate">
                        {imageEngineState.isLoadingModel && imageEngineState.loadProgress
                          ? imageEngineState.loadProgress.message
                          : imageEngineState.isGenerating && imageEngineState.genProgress
                            ? `Generating locally (${imageEngineState.genProgress.phase.replace(/_/g, ' ')})...`
                            : 'Preparing local WebGPU model...'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono tabular-nums text-[11px]">
                        {imageEngineState.isLoadingModel && imageEngineState.loadProgress
                          ? `${imageEngineState.loadProgress.pct}%`
                          : imageEngineState.isGenerating && imageEngineState.genProgress
                            ? `${imageEngineState.genProgress.pct}%`
                            : ''}
                      </span>
                      {(imageEngineState.isLoadingModel || imageEngineState.isGenerating) && (
                        <button
                          type="button"
                          onClick={onAbortImageGeneration}
                          title={
                            imageEngineState.isLoadingModel
                              ? 'Cancel model download'
                              : 'Cancel image generation'
                          }
                          aria-label={
                            imageEngineState.isLoadingModel
                              ? 'Cancel model download'
                              : 'Cancel image generation'
                          }
                          className="p-1 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                        >
                          <Square className="w-3 h-3 fill-current" />
                        </button>
                      )}
                    </div>
                  </div>

                  {(imageEngineState.isLoadingModel && imageEngineState.loadProgress) ||
                  (imageEngineState.isGenerating && imageEngineState.genProgress) ? (
                    <div className="w-full h-1.5 rounded-full bg-violet-100 dark:bg-violet-900/50 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-[#6D28D9] via-[#5B4BFF] to-[#3B82F6] transition-all duration-200"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.max(
                              4,
                              imageEngineState.isLoadingModel && imageEngineState.loadProgress
                                ? imageEngineState.loadProgress.pct
                                : imageEngineState.genProgress?.pct ?? 10
                            )
                          )}%`,
                        }}
                      />
                    </div>
                  ) : null}

                  {imageEngineState.isLoadingModel &&
                    imageEngineState.loadProgress &&
                    typeof imageEngineState.loadProgress.bytesDownloaded === 'number' &&
                    typeof imageEngineState.loadProgress.totalBytesExpected === 'number' && (
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatBytes(imageEngineState.loadProgress.bytesDownloaded)} /{' '}
                        {formatBytes(imageEngineState.loadProgress.totalBytesExpected)}
                      </div>
                    )}
                </div>
              ) : (
                <div className="rounded-2xl px-4 py-3 bg-white dark:bg-[#191627] border border-slate-200/80 dark:border-slate-800 shadow-xs flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-600 dark:text-violet-400" />
                  <span>ABABEL AI is thinking...</span>
                </div>
              )}
            </div>
          )}

          {chatError && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300">
              <span className="flex-1 min-w-[200px]">{chatError}</span>
              <div className="flex items-center gap-2 shrink-0">
                {canRetry && onRetryLastMessage && !isSending && (
                  <button
                    type="button"
                    onClick={() => void onRetryLastMessage()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 text-white font-semibold hover:bg-red-700 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Retry</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onDismissError}
                  aria-label="Dismiss error"
                  className="text-red-500 hover:text-red-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Bottom Pinned Composer */}
      <div className="px-4 sm:px-8 pb-5 pt-2 bg-gradient-to-t from-[#F6F5FB] via-[#F6F5FB]/95 to-transparent dark:from-[#0D0B14] dark:via-[#0D0B14]/95">
        <div className="max-w-3xl mx-auto">{composerBox}</div>
      </div>
    </div>
  );
}
