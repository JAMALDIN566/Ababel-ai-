import { createClient } from '@supabase/supabase-js';
import type { IncomingMessage } from 'http';
import type { ApiRequest, ApiResponse } from './chat.ts';

export const config = {
  api: {
    bodyParser: false,
  },
};

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_MULTIPART_BYTES = 10 * 1024 * 1024 + 64 * 1024; // 10 MB audio + multipart overhead
const MAX_DURATION_SEC = 180; // 3 minutes max per voice clip
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 20;

const ALLOWED_AUDIO_MIME_BASES = new Set([
  'audio/webm',
  'video/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/flac',
]);

const MIME_TO_EXT: Record<string, string> = {
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/flac': 'flac',
};

const ALLOWED_EXTENSIONS = new Set([
  'webm',
  'ogg',
  'm4a',
  'mp4',
  'mp3',
  'mpeg',
  'mpga',
  'wav',
  'flac',
]);

const rateLimitStore = new Map<string, number[]>();

function checkRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const timestamps = (rateLimitStore.get(key) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );

  if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    rateLimitStore.set(key, timestamps);
    return { allowed: false, retryAfterSec };
  }

  timestamps.push(now);
  rateLimitStore.set(key, timestamps);
  return { allowed: true, retryAfterSec: 0 };
}

function cleanEnv(val: string | undefined): string {
  return (val || '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim()
    .replace(/^[A-Z][A-Z0-9_]*\s*=\s*/, '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim();
}

function normalizeOrigin(raw: string): string {
  if (!raw) return '';
  const candidate =
    !/^https?:\/\//i.test(raw) && raw.includes('.')
      ? `https://${raw.replace(/^\/+/, '')}`
      : raw;
  try {
    const parsed = new URL(candidate);
    return parsed.hostname.includes('.') && !parsed.hostname.includes('=') ? parsed.origin : '';
  } catch {
    return '';
  }
}

async function readStreamWithLimit(stream: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > maxBytes) {
      throw Object.assign(new Error('Audio upload exceeds the 10 MB maximum size limit.'), {
        statusCode: 413,
      });
    }
    chunks.push(buf);
  }

  return Buffer.concat(chunks);
}

function getBaseMime(rawMime: string | undefined): string {
  return (rawMime || '').split(';')[0].trim().toLowerCase();
}

function resolveExtension(fileName: string, baseMime: string): string {
  const nameExt = fileName.split('.').pop()?.toLowerCase() || '';
  if (ALLOWED_EXTENSIONS.has(nameExt)) {
    return nameExt;
  }
  return MIME_TO_EXT[baseMime] || 'webm';
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const supabaseUrl =
      normalizeOrigin(cleanEnv(process.env.SUPABASE_URL)) ||
      normalizeOrigin(cleanEnv(process.env.VITE_SUPABASE_URL));
    const supabaseKey =
      cleanEnv(process.env.SUPABASE_PUBLISHABLE_KEY) ||
      cleanEnv(process.env.VITE_SUPABASE_PUBLISHABLE_KEY) ||
      cleanEnv(process.env.SUPABASE_ANON_KEY) ||
      cleanEnv(process.env.VITE_SUPABASE_ANON_KEY);
    const groqApiKey = cleanEnv(process.env.GROQ_API_KEY);

    if (!supabaseUrl || !supabaseKey) {
      return res.status(500).json({
        error:
          'Supabase server configuration is missing. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.',
      });
    }

    if (!groqApiKey) {
      return res.status(500).json({
        error:
          'Groq API key is not configured on the server. Set GROQ_API_KEY in environment variables.',
      });
    }

    const rawAuth = req.headers.authorization;
    const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing or invalid authorization token.' });
    }

    const accessToken = authHeader.slice(7).trim();
    if (!accessToken || accessToken.length > 4096) {
      return res.status(401).json({ error: 'Invalid authorization token.' });
    }

    const rawContentType = req.headers['content-type'];
    const contentType = (Array.isArray(rawContentType) ? rawContentType[0] : rawContentType) || '';
    if (!contentType.toLowerCase().includes('multipart/form-data')) {
      return res.status(415).json({
        error: 'Request must use multipart/form-data with an audio file.',
      });
    }

    const rawContentLength = req.headers['content-length'];
    const declaredLength = Number(
      Array.isArray(rawContentLength) ? rawContentLength[0] : rawContentLength
    );
    if (Number.isFinite(declaredLength) && declaredLength > MAX_MULTIPART_BYTES) {
      return res.status(413).json({
        error: 'Voice recording exceeds the 10 MB upload limit.',
      });
    }

    // Verify user session via Supabase before reading audio payload
    const supabaseUserClient = createClient(supabaseUrl, supabaseKey, {
      global: {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    let userId: string | null = null;
    try {
      const { data, error: authError } = await supabaseUserClient.auth.getUser(accessToken);
      if (!authError && data.user) {
        userId = data.user.id;
      }
    } catch {
      return res.status(424).json({
        error: 'Unable to verify session with Supabase. Please try again.',
      });
    }

    if (!userId) {
      return res.status(401).json({ error: 'Authentication failed or session expired.' });
    }

    const rateCheck = checkRateLimit(`transcribe:${userId}`);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      return res.status(429).json({
        error: `Too many transcription requests. Please wait ${rateCheck.retryAfterSec} seconds.`,
      });
    }

    let rawBuffer: Buffer;
    try {
      if (Buffer.isBuffer(req.body)) {
        rawBuffer = req.body;
      } else if (typeof req.body === 'string') {
        rawBuffer = Buffer.from(req.body, 'utf8');
      } else {
        rawBuffer = await readStreamWithLimit(
          req as unknown as IncomingMessage,
          MAX_MULTIPART_BYTES
        );
      }
    } catch (err) {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'statusCode' in err &&
        typeof (err as { statusCode?: unknown }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 400;
      const msg = err instanceof Error ? err.message : 'Unable to read uploaded audio.';
      return res.status(status).json({ error: msg });
    }

    if (rawBuffer.length === 0) {
      return res.status(400).json({ error: 'Empty request body. No audio received.' });
    }

    if (rawBuffer.length > MAX_MULTIPART_BYTES) {
      return res.status(413).json({
        error: 'Voice recording exceeds the 10 MB upload limit.',
      });
    }

    let formData: FormData;
    try {
      const webReq = new Request('http://localhost/api/transcribe', {
        method: 'POST',
        headers: { 'content-type': contentType },
        body: new Uint8Array(rawBuffer),
      });
      formData = await webReq.formData();
    } catch {
      return res.status(400).json({ error: 'Invalid multipart/form-data upload.' });
    }

    const audioEntry = formData.get('audio') ?? formData.get('file');
    if (!audioEntry || typeof audioEntry === 'string') {
      return res.status(400).json({ error: 'No audio file was provided.' });
    }

    if (audioEntry.size === 0) {
      return res.status(400).json({ error: 'Recorded audio is empty. Please try speaking again.' });
    }

    if (audioEntry.size > MAX_AUDIO_BYTES) {
      return res.status(413).json({
        error: 'Voice recording exceeds the 10 MB maximum file size.',
      });
    }

    const durationRaw = formData.get('durationSec');
    if (typeof durationRaw === 'string' && durationRaw.trim()) {
      const durationSec = Number(durationRaw);
      if (Number.isFinite(durationSec) && durationSec > MAX_DURATION_SEC + 2) {
        return res.status(400).json({
          error: `Recording exceeds the ${MAX_DURATION_SEC}-second maximum duration.`,
        });
      }
    }

    const baseMime = getBaseMime(audioEntry.type);
    const fileName = audioEntry.name || 'recording.webm';
    const ext = resolveExtension(fileName, baseMime);

    if (baseMime && !ALLOWED_AUDIO_MIME_BASES.has(baseMime) && !ALLOWED_EXTENSIONS.has(ext)) {
      return res.status(415).json({
        error: `Unsupported audio format (${baseMime}). Supported: WebM, OGG, MP4/M4A, MP3, WAV, FLAC.`,
      });
    }

    const normalizedMime =
      baseMime && ALLOWED_AUDIO_MIME_BASES.has(baseMime)
        ? baseMime === 'video/webm'
          ? 'audio/webm'
          : baseMime
        : 'audio/webm';

    const audioBytes = new Uint8Array(await audioEntry.arrayBuffer());
    const groqForm = new FormData();
    groqForm.append(
      'file',
      new Blob([audioBytes], { type: normalizedMime }),
      `voice-note.${ext}`
    );
    groqForm.append('model', 'whisper-large-v3-turbo');
    groqForm.append('response_format', 'json');
    groqForm.append('temperature', '0');

    const groqResponse = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqApiKey}`,
      },
      body: groqForm,
      signal: AbortSignal.timeout(45_000),
    });

    const groqRaw = await groqResponse.text();
    let groqJson: { text?: string; error?: { message?: string } } = {};
    try {
      groqJson = groqRaw
        ? (JSON.parse(groqRaw) as { text?: string; error?: { message?: string } })
        : {};
    } catch {
      groqJson = {};
    }

    if (!groqResponse.ok) {
      const apiMessage = groqJson?.error?.message || `HTTP ${groqResponse.status}`;
      if (groqResponse.status === 401) {
        return res.status(500).json({
          error:
            'Server Groq API key is invalid or unauthorized. Check GROQ_API_KEY in Settings → Secrets.',
        });
      }
      if (groqResponse.status === 429) {
        return res.status(429).json({
          error: 'Groq transcription rate limit reached. Please wait a moment and try again.',
        });
      }
      if (groqResponse.status === 400) {
        return res.status(400).json({
          error: `Audio could not be transcribed (${apiMessage.slice(0, 140)}). Please record again.`,
        });
      }
      return res.status(500).json({
        error: `Speech transcription failed (${apiMessage.slice(0, 140)}). Please try again.`,
      });
    }

    const transcript = (groqJson.text || '').trim();
    if (!transcript) {
      return res.status(400).json({
        error: 'No clear speech was detected in the recording. Please try again.',
      });
    }

    return res.status(200).json({
      text: transcript,
      model: 'whisper-large-v3-turbo',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Voice transcription failed.';
    return res.status(500).json({ error: message });
  }
}
