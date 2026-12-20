export interface ImageIntentResult {
  isImageRequest: boolean;
  extractedPrompt: string;
}

export interface ChatImagePayload {
  version: 1;
  prompt: string;
  imagePrompt: string;
  model: string;
  width: number;
  height: number;
  seed: number;
  timeMs: number;
  storagePath?: string | null;
  savedImageId?: string | null;
}

const IMAGE_MARKER_PREFIX = '<!--ABABEL_IMAGE:';
const IMAGE_MARKER_SUFFIX = '-->';

export function serializeChatImageMessage(payload: ChatImagePayload): string {
  const safeJson = JSON.stringify(payload).replace(/-->/g, '--\\u003e');
  return `${IMAGE_MARKER_PREFIX}${safeJson}${IMAGE_MARKER_SUFFIX}\nGenerated local image for: "${payload.prompt}" (${payload.model}, ${payload.width}×${payload.height}, Seed: ${payload.seed})`;
}

export function parseChatImageMessage(content: string): ChatImagePayload | null {
  if (!content.startsWith(IMAGE_MARKER_PREFIX)) return null;
  const endIdx = content.indexOf(IMAGE_MARKER_SUFFIX, IMAGE_MARKER_PREFIX.length);
  if (endIdx === -1) return null;

  const jsonSlice = content.slice(IMAGE_MARKER_PREFIX.length, endIdx);
  try {
    const parsed = JSON.parse(jsonSlice) as Partial<ChatImagePayload>;
    if (
      parsed &&
      parsed.version === 1 &&
      typeof parsed.prompt === 'string' &&
      typeof parsed.model === 'string'
    ) {
      return {
        version: 1,
        prompt: parsed.prompt,
        imagePrompt: typeof parsed.imagePrompt === 'string' ? parsed.imagePrompt : parsed.prompt,
        model: parsed.model,
        width: typeof parsed.width === 'number' ? parsed.width : 512,
        height: typeof parsed.height === 'number' ? parsed.height : 512,
        seed: typeof parsed.seed === 'number' ? parsed.seed : 0,
        timeMs: typeof parsed.timeMs === 'number' ? parsed.timeMs : 0,
        storagePath: typeof parsed.storagePath === 'string' ? parsed.storagePath : null,
        savedImageId: typeof parsed.savedImageId === 'string' ? parsed.savedImageId : null,
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function formatChatImageSummaryForContext(payload: ChatImagePayload): string {
  return `[Generated image locally using ${payload.model} for prompt: "${payload.prompt}"]`;
}

// Exclusions: questions about image generation, discussions, analysis, or coding tasks
const DISCUSSION_OR_QUESTION_RE =
  /^\s*(?:how\s+(?:do|to|does|can|could|would|should|is|are)|what\s+(?:is|are|was|were|models?|tools?|formats?|prompt|prompts|makes)|why\s+(?:is|are|do|does|did|would)|when\s+(?:to|should|do)|where\s+(?:can|to|do)|which\s+(?:model|tool|one|ai)|who\s+(?:made|created)|can\s+you\s+(?:explain|tell|describe|teach|compare|analyze|analyse|list|help\s+me\s+understand|write\s+(?:a\s+)?prompt)|could\s+you\s+(?:explain|tell|describe|compare|analyze|analyse)|tell\s+me\s+(?:about|how|why)|explain\s+|describe\s+|compare\s+|discuss\s+|let'?s\s+discuss\s+|do\s+you\s+(?:know|support|use|have)|are\s+you\s+able\s+to\s+(?:explain|generate\s+images?\??$)|is\s+it\s+possible\s+to)/i;

const ANALYSIS_INTENT_RE =
  /\b(?:analy[sz]e|inspect|examine|ocr|transcribe|extract\s+text|caption|critique|review|audit|debug|fix|troubleshoot|what(?:'s|\s+is)\s+in|describe\s+(?:this|the))\b.*\b(?:image|picture|photo|photograph|drawing|screenshot|diagram|graphic)\b|\b(?:image|picture|photo|photograph|screenshot)\s+(?:analysis|captioning|recognition|processing|upload|slider|gallery|component|api|tag|element|url)\b/i;

const CODE_OR_TEXT_META_RE =
  /\b(?:write|give\s+me|create|generate|make|build|implement|design|code)\s+(?:a\s+|an\s+|some\s+)?(?:[\w-]+\s+){0,2}(?:prompt|prompts|code|script|html|css|svg|canvas|react|component|hook|function|api|endpoint|sql|table|chart|graph|flowchart|mermaid|ascii|markdown|essay|article|blog|story\s+about\s+(?:an?\s+)?(?:image|picture))\b|\b(?:in\s+(?:react|typescript|javascript|python|html|css|svg|tailwind|sql|mermaid))\b/i;

const IMAGE_NOUNS =
  '(?:ai\\s+)?(?:image|images|picture|pictures|pic|pics|photo|photos|photograph|photographs|artwork|art|illustration|painting|drawing|sketch|portrait|wallpaper|poster|icon|logo|graphic|visual|scene|render|rendering)';

const POLITE_PREFIX =
  '(?:(?:hey|hi|hello|ababel(?:\\s+ai)?|ok|okay|please|pls|kindly|now)[,\\s]+)*(?:(?:can|could|would|will)\\s+you\\s+(?:please\\s+)?|(?:i\\s+(?:want|would\\s+like|need)\\s+(?:you\\s+to\\s+)?)|(?:help\\s+me\\s+))?';

const EXPLICIT_IMAGE_VERB_WITH_NOUN_RE = new RegExp(
  `^\\s*${POLITE_PREFIX}(?:generate|create|make|draw|paint|sketch|render|illustrate|design|produce|visualize|imagine)\\s+(?:me\\s+|us\\s+|for\\s+me\\s+)?(?:a|an|the|some)?\\s*${IMAGE_NOUNS}(?:\\s+(?:of|showing|depicting|with|featuring|about|for|in|style|:)\\s+|\\s+)(.+)$`,
  'i'
);

const DIRECT_ART_VERB_RE = new RegExp(
  `^\\s*${POLITE_PREFIX}(?:draw|paint|sketch|illustrate)\\s+(?:me\\s+|us\\s+)?(?!a\\s+(?:conclusion|line|comparison|table|chart|graph|diagram|flowchart|wireframe|roadmap)|out\\b|up\\s+(?:a\\s+)?(?:plan|contract|list|schedule|table|agreement)|attention\\b|on\\b)(.+)$`,
  'i'
);

const SUBJECT_THEN_AS_IMAGE_RE = new RegExp(
  `^\\s*${POLITE_PREFIX}(?:turn|convert)\\s+.+?\\s+into\\s+(?:a|an)\\s+${IMAGE_NOUNS}\\b`,
  'i'
);

export function detectImageGenerationIntent(
  rawInput: string,
  options?: { hasAttachment?: boolean; forceImageMode?: boolean }
): ImageIntentResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { isImageRequest: false, extractedPrompt: '' };
  }

  // If a file is attached, treat as multimodal/file analysis chat unless user explicitly requests image generation
  if (options?.hasAttachment) {
    return { isImageRequest: false, extractedPrompt: trimmed };
  }

  // Never trigger on questions about how image generation works, discussions, or analysis requests
  if (DISCUSSION_OR_QUESTION_RE.test(trimmed)) {
    return { isImageRequest: false, extractedPrompt: trimmed };
  }

  if (ANALYSIS_INTENT_RE.test(trimmed)) {
    return { isImageRequest: false, extractedPrompt: trimmed };
  }

  if (CODE_OR_TEXT_META_RE.test(trimmed)) {
    return { isImageRequest: false, extractedPrompt: trimmed };
  }

  // Phrases merely mentioning "image generation" as a topic
  if (
    /\bimage\s+generation\b/i.test(trimmed) &&
    !/^(?:please\s+)?(?:run|start|do)\s+image\s+generation\s+(?:of|for)\s+/i.test(trimmed)
  ) {
    return { isImageRequest: false, extractedPrompt: trimmed };
  }

  const cleanGenericWrapper = (fullText: string, rawSubject: string, matchedNoun?: string) => {
    const genericContainers = new Set([
      'image',
      'images',
      'picture',
      'pictures',
      'pic',
      'pics',
      'photo',
      'photos',
      'photograph',
      'photographs',
      'visual',
      'scene',
    ]);
    const baseNoun = (matchedNoun || '').replace(/^ai\s+/i, '').toLowerCase();
    if (genericContainers.has(baseNoun)) {
      return rawSubject
        .trim()
        .replace(/^(?:of|showing|depicting|with|featuring|about)\s+/i, '')
        .replace(/[.?!]+$/, '')
        .trim();
    }
    // Preserve style/format nouns like "a minimalist logo for...", "a portrait of..."
    return fullText
      .trim()
      .replace(
        new RegExp(
          `^${POLITE_PREFIX}(?:generate|create|make|draw|paint|sketch|render|illustrate|design|produce|visualize|imagine)\\s+(?:me\\s+|us\\s+|for\\s+me\\s+)?`,
          'i'
        ),
        ''
      )
      .replace(/[.?!]+$/, '')
      .trim();
  };

  const nounMatchWithCapture = trimmed.match(
    new RegExp(
      `^\\s*${POLITE_PREFIX}(?:generate|create|make|draw|paint|sketch|render|illustrate|design|produce|visualize|imagine)\\s+(?:me\\s+|us\\s+|for\\s+me\\s+)?(?:a|an|the|some)?\\s*(?:[a-z0-9-]+\\s+){0,2}?(${IMAGE_NOUNS})(?:\\s+(?:of|showing|depicting|with|featuring|about|for|in|style|:)\\s+|\\s+)(.+)$`,
      'i'
    )
  );
  if (nounMatchWithCapture && nounMatchWithCapture[2]) {
    const matchedNoun = nounMatchWithCapture[1];
    const subject = cleanGenericWrapper(trimmed, nounMatchWithCapture[2], matchedNoun);
    if (subject.length >= 2) {
      return {
        isImageRequest: true,
        extractedPrompt: subject,
      };
    }
  }

  if (EXPLICIT_IMAGE_VERB_WITH_NOUN_RE.test(trimmed)) {
    const nounMatch = trimmed.match(EXPLICIT_IMAGE_VERB_WITH_NOUN_RE);
    if (nounMatch && nounMatch[1]) {
      const subject = cleanGenericWrapper(trimmed, nounMatch[1], 'image');
      if (subject.length >= 2) {
        return {
          isImageRequest: true,
          extractedPrompt: subject,
        };
      }
    }
  }

  const artMatch = trimmed.match(DIRECT_ART_VERB_RE);
  if (artMatch && artMatch[1]) {
    const subject = cleanGenericWrapper(trimmed, artMatch[1], 'image');
    // Ignore bare capability questions like "draw something?" or code/chart nouns
    if (
      subject.length >= 3 &&
      !/\b(?:code|script|sql|diagram|flowchart|chart|graph|table|html|css|svg|uml|schema|architecture)\b/i.test(
        subject
      )
    ) {
      return {
        isImageRequest: true,
        extractedPrompt: subject,
      };
    }
  }

  if (SUBJECT_THEN_AS_IMAGE_RE.test(trimmed)) {
    return {
      isImageRequest: true,
      extractedPrompt: trimmed.replace(/[.?!]+$/, '').trim(),
    };
  }

  return { isImageRequest: false, extractedPrompt: trimmed };
}
