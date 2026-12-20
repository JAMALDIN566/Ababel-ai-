export interface WebSourceItem {
  title: string;
  url: string;
  source?: string;
}

export interface ChatAttachmentMeta {
  version: 1;
  kind: 'image' | 'file';
  fileName: string;
  mimeType: string;
  storagePath: string;
  sizeBytes?: number;
}

const ATTACHMENT_PREFIX = '<!--ABABEL_ATTACHMENT:';
const SOURCES_PREFIX = '<!--ABABEL_SOURCES:';
const IMAGE_PREFIX = '<!--ABABEL_IMAGE:';
const COMMENT_SUFFIX = '-->';

export function sanitizeHttpUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function serializeUserMessageWithAttachment(
  promptText: string,
  attachment: ChatAttachmentMeta
): string {
  const safeJson = JSON.stringify(attachment).replace(/-->/g, '--\\u003e');
  return `${ATTACHMENT_PREFIX}${safeJson}${COMMENT_SUFFIX}\n${promptText}`;
}

export function serializeAssistantMessageWithSources(
  replyText: string,
  sources: WebSourceItem[]
): string {
  const validSources = sources
    .map((s) => {
      const safeUrl = sanitizeHttpUrl(s.url);
      if (!safeUrl) return null;
      return {
        title: (s.title || safeUrl).trim().slice(0, 180),
        url: safeUrl,
        ...(s.source ? { source: s.source.trim().slice(0, 80) } : {}),
      };
    })
    .filter((s): s is WebSourceItem => s !== null);

  if (validSources.length === 0) {
    return replyText;
  }

  const safeJson = JSON.stringify(validSources).replace(/-->/g, '--\\u003e');
  return `${SOURCES_PREFIX}${safeJson}${COMMENT_SUFFIX}\n${replyText}`;
}

function extractLeadingCommentBlock(
  content: string,
  prefix: string
): { jsonStr: string; rest: string } | null {
  if (!content.startsWith(prefix)) return null;
  const endIdx = content.indexOf(COMMENT_SUFFIX, prefix.length);
  if (endIdx === -1) return null;
  const jsonStr = content.slice(prefix.length, endIdx);
  const rest = content.slice(endIdx + COMMENT_SUFFIX.length).replace(/^\n+/, '');
  return { jsonStr, rest };
}

export function parseAttachmentMessage(content: string): {
  attachment: ChatAttachmentMeta | null;
  text: string;
} {
  const extracted = extractLeadingCommentBlock(content, ATTACHMENT_PREFIX);
  if (!extracted) {
    return { attachment: null, text: content };
  }
  try {
    const parsed = JSON.parse(extracted.jsonStr) as Partial<ChatAttachmentMeta>;
    if (
      parsed &&
      parsed.version === 1 &&
      typeof parsed.fileName === 'string' &&
      typeof parsed.mimeType === 'string' &&
      typeof parsed.storagePath === 'string'
    ) {
      return {
        attachment: {
          version: 1,
          kind: parsed.kind === 'image' ? 'image' : 'file',
          fileName: parsed.fileName,
          mimeType: parsed.mimeType,
          storagePath: parsed.storagePath,
          sizeBytes: typeof parsed.sizeBytes === 'number' ? parsed.sizeBytes : undefined,
        },
        text: extracted.rest,
      };
    }
  } catch {
    // Fall back to plain content
  }
  return { attachment: null, text: content };
}

export function parseAssistantSourcesMessage(content: string): {
  sources: WebSourceItem[];
  text: string;
} {
  const extracted = extractLeadingCommentBlock(content, SOURCES_PREFIX);
  if (!extracted) {
    return { sources: [], text: content };
  }
  try {
    const parsed = JSON.parse(extracted.jsonStr) as unknown;
    if (Array.isArray(parsed)) {
      const valid = parsed
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const obj = item as { title?: unknown; url?: unknown; source?: unknown };
          if (typeof obj.url !== 'string') return null;
          const safeUrl = sanitizeHttpUrl(obj.url);
          if (!safeUrl) return null;
          return {
            title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : safeUrl,
            url: safeUrl,
            ...(typeof obj.source === 'string' && obj.source.trim()
              ? { source: obj.source.trim() }
              : {}),
          };
        })
        .filter((s): s is WebSourceItem => s !== null);
      return { sources: valid, text: extracted.rest };
    }
  } catch {
    // Fall back
  }
  return { sources: [], text: content };
}

export function extractVisibleMessageText(content: string): string {
  if (content.startsWith(IMAGE_PREFIX)) {
    const endIdx = content.indexOf(COMMENT_SUFFIX, IMAGE_PREFIX.length);
    if (endIdx !== -1) {
      return content.slice(endIdx + COMMENT_SUFFIX.length).replace(/^\n+/, '');
    }
  }
  if (content.startsWith(ATTACHMENT_PREFIX)) {
    return parseAttachmentMessage(content).text;
  }
  if (content.startsWith(SOURCES_PREFIX)) {
    return parseAssistantSourcesMessage(content).text;
  }
  return content;
}
