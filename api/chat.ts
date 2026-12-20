import { createClient } from '@supabase/supabase-js';
import Groq from 'groq-sdk';
import type {
  ChatCompletionContentPart,
  ChatCompletionMessageParam,
} from 'groq-sdk/resources/chat/completions';

export interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface ApiResponse {
  setHeader: (name: string, value: string) => unknown;
  status: (code: number) => {
    json: (payload: unknown) => unknown;
  };
}

export interface WebSource {
  title: string;
  url: string;
  source?: string;
  snippet?: string;
}

const ALLOWED_MODELS = new Set([
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b',
  'allam-2-7b',
]);

const VISION_MODEL = 'qwen/qwen3.8-27b';
const BROWSER_SEARCH_MODELS = new Set(['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
const ALLOWED_MODES = new Set(['chat', 'write', 'analyze', 'ideas', 'code']);

const MAX_TEXT_BODY_BYTES = 256 * 1024; // 256 KB for text-only requests
const MAX_VISION_BODY_BYTES = 6 * 1024 * 1024; // 6 MB for multimodal requests
const MAX_SINGLE_IMAGE_DATA_URL_LEN = 3_500_000; // Fits safely under Groq 4MB base64 limit
const MAX_IMAGES_PER_REQUEST = 3;
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 16000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 20;

const IMAGE_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

const FOUNDER_EXACT_ANSWER =
  'JAMAL UL DIN RAHIMOON. He is my founder and very genius. He is master of vibe coding and has built many applications and AI tools like me with his friend HARESH Kumar.';

interface RateLimitEntry {
  timestamps: number[];
}

const rateLimitStore = new Map<string, RateLimitEntry>();

function checkRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = rateLimitStore.get(key) ?? { timestamps: [] };
  entry.timestamps = entry.timestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);

  if (entry.timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = entry.timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    rateLimitStore.set(key, entry);
    return { allowed: false, retryAfterSec };
  }

  entry.timestamps.push(now);
  rateLimitStore.set(key, entry);
  return { allowed: true, retryAfterSec: 0 };
}

interface IncomingMessage {
  role: 'user' | 'assistant';
  content: string;
  imageDataUrl?: string;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );
}

function sanitizeHttpUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function shouldAutoSearch(query: string, hasImages: boolean): boolean {
  if (hasImages) return false;
  const q = query.trim();
  if (!q || q.length < 4) return false;

  // Never trigger web search for founder/identity queries or casual greetings
  if (
    /\b(?:who\s+(?:created|built|made|founded|invented|owns|developed)|founder|creator|kisne\s+banaya|kis\s+ne\s+banaya|banane\s+wala)\b/i.test(
      q
    )
  ) {
    return false;
  }

  return /\b(?:today|tonight|now|right\s+now|latest|current|currently|recent|recently|news|headlines?|breaking|live|trending|update|updates|weather|forecast|temperature|mausam|barish|price|cost|worth|rate|exchange\s+rate|dollar\s+rate|gold\s+rate|petrol|bitcoin|btc|ethereum|eth|solana|crypto|stock|share\s+price|nasdaq|s&p|score|match|standings|winner|won|election|version|release\s+date|released|2025|2026|2027|aaj|taaza|khabar|khabrein|qeemat)\b|\bwho\s+is\s+(?:the\s+)?(?:current|new|present)\b/i.test(
    q
  );
}

type LanguageDirective = 'hinglish' | 'english' | 'urdu';

function detectUserLanguage(text: string): LanguageDirective {
  const clean = text.trim();
  if (!clean) return 'hinglish';

  // Explicit user request overrides
  if (/\b(?:in\s+english|reply\s+in\s+english|english\s+mein)\b/i.test(clean)) {
    return 'english';
  }
  if (/\b(?:in\s+urdu|urdu\s+mein)\b/i.test(clean)) {
    return 'urdu';
  }
  if (/\b(?:roman\s+urdu|hinglish)\b/i.test(clean)) {
    return 'hinglish';
  }

  // Urdu script characters (Arabic/Persian block used in Urdu)
  if (/[\u0600-\u06FF]/.test(clean)) {
    return 'urdu';
  }

  // Roman Urdu / Hinglish lexical markers
  const romanUrduRe =
    /\b(?:kya|kaise|kaisa|kaisi|hai|hain|hoon|hun|tha|thi|the|karo|karna|karen|karein|kar|raha|rahe|rahi|batao|bataiye|bataye|mujhe|mujh|aap|tum|tera|teri|mera|meri|mere|hum|humara|nahi|nhi|na|haan|han|ji|acha|achha|theek|thik|samjhao|samjho|likho|likh|banaya|banao|kisne|kis\s+ne|kaun|kyun|kyu|kab|kahan|kitna|kitne|kitni|bhai|yaar|dost|shukriya|meherbani|assalam|walaikum|salam|sunao|dekho|parho|padho|wala|wali|wale|mein|main|se|ko|ka|ki|ke|pe|par|bhi|abhi|aaj|kal|mausam|khabar|tasveer|saath|sath|zaroor|bilkul|masla|madad|chahiye|chahie|lagta|hota|hoti|hote|milega|jao|aao|bohot|bahut|zyada|kam)\b/i;

  if (romanUrduRe.test(clean)) {
    return 'hinglish';
  }

  // English detection: clear English words / structure (beyond a bare greeting)
  const englishWords =
    clean.match(
      /\b(?:the|is|are|was|were|what|who|where|when|why|how|which|can|could|would|should|will|do|does|did|have|has|had|this|that|these|those|please|explain|create|write|build|analyze|compare|summarize|help|tell|give|show|find|search|about|from|with|into|for|and|or|but|you|your|my|our|their|image|picture|photo|chart|diagram|document|code|program|weather|news|price|latest|today|current)\b/gi
    ) ?? [];

  if (englishWords.length >= 2 || (/^[a-zA-Z0-9\s.,?!'"():;\-/%$@#]+$/.test(clean) && clean.split(/\s+/).length >= 3 && !romanUrduRe.test(clean))) {
    // Double check it's not a short ambiguous Roman-neutral word
    if (englishWords.length >= 1) {
      return 'english';
    }
  }

  // Default language is Hinglish / Roman Urdu
  return 'hinglish';
}

async function fetchTavilySearch(query: string, apiKey: string): Promise<WebSource[]> {
  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: 'basic',
        max_results: 5,
      }),
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string }>;
    };
    const results: WebSource[] = [];
    for (const item of data.results ?? []) {
      const safeUrl = sanitizeHttpUrl(item.url);
      if (safeUrl && item.title) {
        results.push({
          title: item.title.trim(),
          url: safeUrl,
          source: new URL(safeUrl).hostname.replace(/^www\./, ''),
          snippet: item.content?.trim().slice(0, 320),
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchWeatherIfRelevant(query: string): Promise<WebSource[]> {
  if (!/\b(?:weather|temperature|forecast|mausam|barish|rain|humidity|climate)\b/i.test(query)) {
    return [];
  }
  const cityMatch =
    query.match(/\b(?:in|at|for|of)\s+([a-zA-Z][a-zA-Z\s-]{1,35}?)(?:\s+(?:today|now|tonight|tomorrow|weather|forecast)|[?.,!]|$)/i) ||
    query.match(/^([a-zA-Z][a-zA-Z\s-]{1,25})\s+(?:weather|mausam)\b/i);
  const city = cityMatch?.[1]?.trim();
  if (!city) return [];

  try {
    const geoUrl = new URL('https://geocoding-api.open-meteo.com/v1/search');
    geoUrl.searchParams.set('name', city);
    geoUrl.searchParams.set('count', '1');
    geoUrl.searchParams.set('language', 'en');
    geoUrl.searchParams.set('format', 'json');

    const geoRes = await fetch(geoUrl.toString(), { signal: AbortSignal.timeout(3000) });
    if (!geoRes.ok) return [];
    const geoData = (await geoRes.json()) as {
      results?: Array<{ name: string; country?: string; latitude: number; longitude: number }>;
    };
    const loc = geoData.results?.[0];
    if (!loc) return [];

    const wxUrl = new URL('https://api.open-meteo.com/v1/forecast');
    wxUrl.searchParams.set('latitude', String(loc.latitude));
    wxUrl.searchParams.set('longitude', String(loc.longitude));
    wxUrl.searchParams.set(
      'current',
      'temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,precipitation'
    );
    wxUrl.searchParams.set('timezone', 'auto');

    const wxRes = await fetch(wxUrl.toString(), { signal: AbortSignal.timeout(3000) });
    if (!wxRes.ok) return [];
    const wxData = (await wxRes.json()) as {
      current?: {
        time?: string;
        temperature_2m?: number;
        apparent_temperature?: number;
        relative_humidity_2m?: number;
        wind_speed_10m?: number;
        precipitation?: number;
      };
    };
    if (!wxData.current) return [];
    const c = wxData.current;
    return [
      {
        title: `Live Weather for ${loc.name}${loc.country ? `, ${loc.country}` : ''} (Open-Meteo)`,
        url: `https://open-meteo.com/en/docs#latitude=${loc.latitude}&longitude=${loc.longitude}`,
        source: 'Open-Meteo',
        snippet: `Observed at ${c.time}: Temperature ${c.temperature_2m}°C (feels like ${c.apparent_temperature}°C), Humidity ${c.relative_humidity_2m}%, Wind ${c.wind_speed_10m} km/h, Precipitation ${c.precipitation} mm.`,
      },
    ];
  } catch {
    return [];
  }
}

async function fetchCryptoOrFxIfRelevant(query: string): Promise<WebSource[]> {
  const results: WebSource[] = [];
  const lower = query.toLowerCase();

  // Crypto live prices
  const coinMap: Array<[RegExp, string, string]> = [
    [/\b(?:bitcoin|btc)\b/i, 'bitcoin', 'Bitcoin (BTC)'],
    [/\b(?:ethereum|eth)\b/i, 'ethereum', 'Ethereum (ETH)'],
    [/\b(?:solana|sol)\b/i, 'solana', 'Solana (SOL)'],
    [/\b(?:dogecoin|doge)\b/i, 'dogecoin', 'Dogecoin (DOGE)'],
  ];
  const matchedCoins = coinMap.filter(([re]) => re.test(lower));
  if (matchedCoins.length > 0 && /\b(?:price|rate|value|worth|usd|pkr|market|cost|today|current|live|qeemat)\b/i.test(lower)) {
    try {
      const ids = matchedCoins.map((c) => c[1]).join(',');
      const res = await fetch(
        `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd,pkr,eur&include_24hr_change=true`,
        { signal: AbortSignal.timeout(3000) }
      );
      if (res.ok) {
        const data = (await res.json()) as Record<string, { usd?: number; pkr?: number; eur?: number; usd_24h_change?: number }>;
        for (const [, id, label] of matchedCoins) {
          const entry = data[id];
          if (entry && typeof entry.usd === 'number') {
            results.push({
              title: `${label} Live Price (CoinGecko)`,
              url: `https://www.coingecko.com/en/coins/${id}`,
              source: 'CoinGecko',
              snippet: `${label}: $${entry.usd.toLocaleString('en-US')} USD${
                entry.pkr ? ` (PKR ${Math.round(entry.pkr).toLocaleString('en-US')})` : ''
              }${
                typeof entry.usd_24h_change === 'number'
                  ? `, 24h change: ${entry.usd_24h_change.toFixed(2)}%`
                  : ''
              }.`,
            });
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // Fiat FX live rates
  if (
    /\b(?:exchange\s+rate|currency|dollar\s+rate|usd\s+to\s+pkr|eur\s+to|gbp\s+to|sar\s+to|aed\s+to|pkr|rupee)\b/i.test(
      lower
    )
  ) {
    try {
      const fxRes = await fetch('https://open.er-api.com/v6/latest/USD', {
        signal: AbortSignal.timeout(3000),
      });
      if (fxRes.ok) {
        const fx = (await fxRes.json()) as {
          time_last_update_utc?: string;
          rates?: Record<string, number>;
        };
        if (fx.rates) {
          const pairs = ['PKR', 'EUR', 'GBP', 'INR', 'AED', 'SAR', 'CAD', 'AUD']
            .filter((code) => typeof fx.rates?.[code] === 'number')
            .map((code) => `1 USD = ${fx.rates![code].toFixed(2)} ${code}`)
            .join(' | ');
          results.push({
            title: 'Live USD Exchange Rates (ExchangeRate-API)',
            url: 'https://www.exchangerate-api.com/',
            source: 'ExchangeRate-API',
            snippet: `Updated ${fx.time_last_update_utc || 'today'}: ${pairs}.`,
          });
        }
      }
    } catch {
      // Non-fatal
    }
  }

  return results;
}

async function fetchGoogleNewsSearch(query: string): Promise<WebSource[]> {
  try {
    const url = new URL('https://news.google.com/rss/search');
    url.searchParams.set('q', query.slice(0, 180));
    url.searchParams.set('hl', 'en-US');
    url.searchParams.set('gl', 'US');
    url.searchParams.set('ceid', 'US:en');

    const res = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ABABEL-AI/1.0)',
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, 5);
    const out: WebSource[] = [];

    for (const match of items) {
      const block = match[1];
      const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1];
      const rawLink = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1];
      const rawDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1];
      const rawSource = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1];

      const title = rawTitle ? decodeXmlEntities(rawTitle) : '';
      const safeUrl = sanitizeHttpUrl(rawLink ? decodeXmlEntities(rawLink) : undefined);
      if (title && safeUrl) {
        const pubDate = rawDate ? decodeXmlEntities(rawDate) : '';
        const publisher = rawSource ? decodeXmlEntities(rawSource) : 'Google News';
        out.push({
          title,
          url: safeUrl,
          source: publisher,
          snippet: pubDate ? `Published ${pubDate} (${publisher})` : `Source: ${publisher}`,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchWikimediaSearch(query: string): Promise<WebSource[]> {
  try {
    const url = new URL('https://en.wikipedia.org/w/rest.php/v1/search/page');
    url.searchParams.set('q', query.slice(0, 160));
    url.searchParams.set('limit', '3');

    const res = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'ABABEL-AI/1.0 (https://ababel.ai)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      pages?: Array<{ key?: string; title?: string; excerpt?: string; description?: string }>;
    };
    const out: WebSource[] = [];
    for (const page of data.pages ?? []) {
      if (!page.key || !page.title) continue;
      const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(page.key)}`;
      const cleanExcerpt = decodeXmlEntities(page.excerpt || page.description || '');
      out.push({
        title: `${page.title} — Wikipedia`,
        url: pageUrl,
        source: 'Wikipedia',
        snippet: cleanExcerpt.slice(0, 260),
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchDuckDuckGoInstant(query: string): Promise<WebSource[]> {
  try {
    const ddgUrl = new URL('https://api.duckduckgo.com/');
    ddgUrl.searchParams.set('q', query.slice(0, 200));
    ddgUrl.searchParams.set('format', 'json');
    ddgUrl.searchParams.set('no_html', '1');
    ddgUrl.searchParams.set('skip_disambig', '1');

    const res = await fetch(ddgUrl.toString(), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      Heading?: string;
      AbstractText?: string;
      AbstractURL?: string;
      AbstractSource?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
    };

    const out: WebSource[] = [];
    const absUrl = sanitizeHttpUrl(data.AbstractURL);
    if (data.AbstractText && absUrl) {
      out.push({
        title: data.Heading || data.AbstractSource || 'Reference Summary',
        url: absUrl,
        source: data.AbstractSource || 'DuckDuckGo',
        snippet: data.AbstractText.slice(0, 320),
      });
    }
    for (const topic of (data.RelatedTopics ?? []).slice(0, 2)) {
      const topicUrl = sanitizeHttpUrl(topic?.FirstURL);
      if (topic?.Text && topicUrl) {
        out.push({
          title: topic.Text.split(' - ')[0].slice(0, 120),
          url: topicUrl,
          source: 'DuckDuckGo',
          snippet: topic.Text.slice(0, 240),
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchHackerNewsSearch(query: string): Promise<WebSource[]> {
  if (!/\b(?:ai|llm|openai|anthropic|gemini|groq|gpt|claude|software|tech|react|typescript|python|programming|model|nvidia|apple|google|microsoft|startup|developer)\b/i.test(query)) {
    return [];
  }
  try {
    const url = new URL('https://hn.algolia.com/api/v1/search');
    url.searchParams.set('query', query.slice(0, 150));
    url.searchParams.set('hitsPerPage', '3');
    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      hits?: Array<{ title?: string; url?: string; objectID?: string; created_at?: string }>;
    };
    const out: WebSource[] = [];
    for (const hit of data.hits ?? []) {
      const hitUrl = sanitizeHttpUrl(
        hit.url || (hit.objectID ? `https://news.ycombinator.com/item?id=${hit.objectID}` : undefined)
      );
      if (hit.title && hitUrl) {
        out.push({
          title: hit.title.trim(),
          url: hitUrl,
          source: 'Hacker News',
          snippet: hit.created_at ? `Published ${hit.created_at.slice(0, 10)}` : undefined,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function performLiveWebSearch(
  query: string,
  tavilyKey: string
): Promise<{ contextText: string; sources: WebSource[] }> {
  const cleanQuery = query.trim().slice(0, 220);
  if (!cleanQuery) return { contextText: '', sources: [] };

  const tasks: Array<Promise<WebSource[]>> = [
    fetchWeatherIfRelevant(cleanQuery),
    fetchCryptoOrFxIfRelevant(cleanQuery),
    fetchGoogleNewsSearch(cleanQuery),
    fetchWikimediaSearch(cleanQuery),
    fetchDuckDuckGoInstant(cleanQuery),
    fetchHackerNewsSearch(cleanQuery),
  ];

  if (tavilyKey) {
    tasks.unshift(fetchTavilySearch(cleanQuery, tavilyKey));
  }

  const settled = await Promise.allSettled(tasks);
  const seenUrls = new Set<string>();
  const combined: WebSource[] = [];

  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const item of res.value) {
      if (seenUrls.has(item.url)) continue;
      seenUrls.add(item.url);
      combined.push(item);
      if (combined.length >= 8) break;
    }
    if (combined.length >= 8) break;
  }

  if (combined.length === 0) {
    return { contextText: '', sources: [] };
  }

  const todayStr = new Date().toUTCString();
  const lines = combined.map(
    (s, idx) =>
      `[${idx + 1}] ${s.title}${s.source ? ` (${s.source})` : ''}\nURL: ${s.url}${
        s.snippet ? `\nDetails: ${s.snippet}` : ''
      }`
  );

  return {
    contextText: `Current UTC timestamp: ${todayStr}\nLive Web Search Results:\n${lines.join('\n\n')}`,
    sources: combined,
  };
}

function buildSystemPrompt(params: {
  mode: string;
  language: LanguageDirective;
  webContext: string;
  searchActive: boolean;
  hasVision: boolean;
}): string {
  const modeGuidance: Record<string, string> = {
    chat: 'Provide clear, thoughtful, well-structured, accurate answers.',
    write:
      'Act as an expert editorial writer and brand strategist. Deliver polished, ready-to-publish copy with clear structure and strong voice.',
    analyze:
      'Act as a senior data and business analyst. Break down findings into structured insights, key metrics, risks, and actionable recommendations using Markdown tables where useful.',
    ideas:
      'Act as a product strategist and systems architect. Turn rough concepts into structured, phased product plans with clear priorities and concrete next steps.',
    code:
      'Act as a principal software engineer. Provide clean, type-safe, production-ready code with clear architecture notes and edge-case handling.',
  };

  const languageRules: Record<LanguageDirective, string> = {
    hinglish:
      'LANGUAGE RULE (MANDATORY): Reply strictly in Hinglish / Roman Urdu (natural Urdu written in the English/Latin alphabet mixed naturally with common English terms). Do NOT reply in Arabic script, Hindi Devanagari script, Chinese, or pure Urdu script.',
    english:
      'LANGUAGE RULE (MANDATORY): The user is communicating in English. Reply strictly in clear, natural English. Do NOT switch to Arabic, Urdu, Hinglish, or any other language.',
    urdu:
      'LANGUAGE RULE (MANDATORY): The user wrote in Urdu script. Reply strictly in natural Urdu (اردو script). NEVER reply in Arabic or any other language.',
  };

  const parts: string[] = [
    `You are ABABEL AI, a modern, high-precision AI assistant. ${
      modeGuidance[params.mode] ?? modeGuidance.chat
    } Format responses using clean Markdown when helpful.`,
    `APPLICATION IDENTITY & FOUNDER RULE (NON-NEGOTIABLE):
Whenever anyone asks who created ABABEL AI, who its founder is, who built you, who made you, or who owns you (in any language), you MUST reply with this exact statement verbatim:
"${FOUNDER_EXACT_ANSWER}"
Never claim OpenAI, Meta, Alibaba, Qwen, Google, Anthropic, or Groq created ABABEL AI, and never invent alternative founder names.`,
    `GLOBAL LANGUAGE POLICY (OVERRIDE ANY MODEL DEFAULT):
- Default language of ABABEL AI is Hinglish / Roman Urdu.
- Reply in English when the user speaks English.
- Reply in Urdu when the user speaks Urdu script.
- NEVER randomly respond in Arabic, Chinese, or another unrequested language.
${languageRules[params.language]}`,
  ];

  if (params.hasVision) {
    parts.push(
      `VISION & IMAGE ANALYSIS INSTRUCTIONS:
- You are analyzing real image(s) uploaded by the user.
- Examine the actual visual contents carefully: objects, scenes, colors, layout, readable text (OCR), diagrams, charts, tables, and documents.
- Answer directly based only on what is clearly visible in the image(s), including follow-up questions about the same image.
- If text or details are blurry, cropped, or unreadable, state that clearly instead of guessing.`
    );
  }

  if (params.searchActive) {
    parts.push(
      params.webContext
        ? `REAL-TIME WEB SEARCH GROUNDING (STRICT):
- Use the verified real-time web results below to answer accurately and up-to-date.
- Cite clickable Markdown links using the exact URLs provided (e.g. [Source Title](https://...)).
- Do NOT invent URLs, fake search results, or claim information not supported by the retrieved sources.\n\n${params.webContext}`
        : `REAL-TIME WEB SEARCH NOTE:
- If using your browser_search tool, rely only on retrieved pages and cite exact clickable Markdown URLs. Do NOT fabricate search results or URLs if none were found.`
    );
  }

  return parts.join('\n\n');
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const cleanEnv = (v: string | undefined) =>
      (v || '')
        .trim()
        .replace(/^["']+|["']+$/g, '')
        .trim()
        .replace(/^[A-Z][A-Z0-9_]*\s*=\s*/, '')
        .trim()
        .replace(/^["']+|["']+$/g, '')
        .trim();

    const normalizeOrigin = (raw: string): string => {
      if (!raw) return '';
      const candidate =
        !/^https?:\/\//i.test(raw) && raw.includes('.')
          ? `https://${raw.replace(/^\/+/, '')}`
          : raw;
      try {
        const parsed = new URL(candidate);
        return parsed.hostname.includes('.') && !parsed.hostname.includes('=')
          ? parsed.origin
          : '';
      } catch {
        return '';
      }
    };

    const supabaseUrl =
      normalizeOrigin(cleanEnv(process.env.SUPABASE_URL)) ||
      normalizeOrigin(cleanEnv(process.env.VITE_SUPABASE_URL));

    const supabaseKey =
      cleanEnv(process.env.SUPABASE_PUBLISHABLE_KEY) ||
      cleanEnv(process.env.VITE_SUPABASE_PUBLISHABLE_KEY) ||
      cleanEnv(process.env.SUPABASE_ANON_KEY) ||
      cleanEnv(process.env.VITE_SUPABASE_ANON_KEY);
    const groqApiKey = cleanEnv(process.env.GROQ_API_KEY);
    const tavilyApiKey = cleanEnv(process.env.TAVILY_API_KEY);
    const defaultModel = cleanEnv(process.env.GROQ_MODEL) || 'openai/gpt-oss-120b';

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

    const contentLengthHeader = req.headers['content-length'];
    if (contentLengthHeader && Number(contentLengthHeader) > MAX_VISION_BODY_BYTES) {
      return res.status(413).json({ error: 'Request payload exceeds 6 MB limit.' });
    }

    const serializedLength =
      typeof req.body === 'string'
        ? Buffer.byteLength(req.body, 'utf8')
        : Buffer.byteLength(JSON.stringify(req.body ?? {}), 'utf8');

    if (serializedLength > MAX_VISION_BODY_BYTES) {
      return res.status(413).json({ error: 'Request payload exceeds 6 MB limit.' });
    }

    // Verify user session strictly on the server via Supabase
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

    let user: { id: string } | null = null;
    try {
      const { data, error: authError } = await supabaseUserClient.auth.getUser(accessToken);
      if (!authError && data.user) {
        user = data.user;
      }
    } catch {
      return res.status(424).json({
        error: 'Unable to verify session with Supabase. Please try again.',
      });
    }

    if (!user) {
      return res.status(401).json({ error: 'Authentication failed or session expired.' });
    }

    // Rate limit by verified user ID
    const rateCheck = checkRateLimit(`user:${user.id}`);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      return res.status(429).json({
        error: `Rate limit exceeded. Please wait ${rateCheck.retryAfterSec} seconds before sending another message.`,
      });
    }

    // Parse and validate body
    const rawBodyInput = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : req.body;
    const body =
      typeof rawBodyInput === 'string'
        ? (() => {
            try {
              return JSON.parse(rawBodyInput);
            } catch {
              return null;
            }
          })()
        : rawBodyInput;

    if (!body || typeof body !== 'object') {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }

    const { messages, model, mode, webSearch, conversationId } = body as {
      messages?: unknown;
      model?: unknown;
      mode?: unknown;
      webSearch?: unknown;
      conversationId?: unknown;
    };

    if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
      return res.status(400).json({
        error: `Messages must be a non-empty array with at most ${MAX_MESSAGES} turns.`,
      });
    }

    const sanitizedMessages: IncomingMessage[] = [];
    let imageCount = 0;

    for (const msg of messages) {
      if (!msg || typeof msg !== 'object') {
        return res.status(400).json({ error: 'Invalid message item.' });
      }
      const role = (msg as { role?: unknown }).role;
      const content = (msg as { content?: unknown }).content;
      const imageDataUrl = (msg as { imageDataUrl?: unknown }).imageDataUrl;

      if (role !== 'user' && role !== 'assistant') {
        return res.status(400).json({ error: 'Invalid message role.' });
      }
      if (typeof content !== 'string' || !content.trim()) {
        return res.status(400).json({ error: 'Message content must be a non-empty string.' });
      }
      if (content.length > MAX_MESSAGE_CHARS) {
        return res.status(400).json({
          error: `Message content exceeds ${MAX_MESSAGE_CHARS} character limit.`,
        });
      }

      let validatedImageUrl: string | undefined;
      if (imageDataUrl !== undefined && imageDataUrl !== null && imageDataUrl !== '') {
        if (role !== 'user') {
          return res.status(400).json({ error: 'Only user messages can attach images.' });
        }
        if (typeof imageDataUrl !== 'string' || !IMAGE_DATA_URL_RE.test(imageDataUrl)) {
          return res.status(415).json({
            error: 'Unsupported image format. Please upload a PNG, JPG/JPEG, or WEBP image.',
          });
        }
        if (imageDataUrl.length > MAX_SINGLE_IMAGE_DATA_URL_LEN) {
          return res.status(413).json({
            error: 'Uploaded image is too large to analyze. Please use a smaller image.',
          });
        }
        validatedImageUrl = imageDataUrl;
        imageCount++;
      }

      sanitizedMessages.push({
        role,
        content: content.trim(),
        ...(validatedImageUrl ? { imageDataUrl: validatedImageUrl } : {}),
      });
    }

    if (imageCount === 0 && serializedLength > MAX_TEXT_BODY_BYTES) {
      return res.status(413).json({ error: 'Text payload exceeds 256 KB limit.' });
    }

    // Keep at most the most recent MAX_IMAGES_PER_REQUEST images so Groq's 3-image cap is never exceeded
    if (imageCount > MAX_IMAGES_PER_REQUEST) {
      let kept = 0;
      for (let i = sanitizedMessages.length - 1; i >= 0; i--) {
        if (sanitizedMessages[i].imageDataUrl) {
          if (kept < MAX_IMAGES_PER_REQUEST) {
            kept++;
          } else {
            delete sanitizedMessages[i].imageDataUrl;
          }
        }
      }
    }

    // Validate conversation ownership if conversationId is supplied
    if (conversationId !== undefined && conversationId !== null) {
      if (typeof conversationId !== 'string' || !isUuid(conversationId)) {
        return res.status(400).json({ error: 'Invalid conversation identifier.' });
      }

      const { data: ownedConversation, error: convError } = await supabaseUserClient
        .from('conversations')
        .select('id, user_id')
        .eq('id', conversationId)
        .eq('user_id', user.id)
        .maybeSingle();

      if (convError) {
        return res.status(424).json({
          error: 'Unable to verify conversation ownership with Supabase. Please try again.',
        });
      }

      if (!ownedConversation) {
        return res.status(404).json({
          error: 'Conversation not found or access denied.',
        });
      }
    }

    const requestedModel =
      typeof model === 'string' && ALLOWED_MODELS.has(model)
        ? model
        : ALLOWED_MODELS.has(defaultModel)
          ? defaultModel
          : 'openai/gpt-oss-120b';

    const hasVision = sanitizedMessages.some((m) => Boolean(m.imageDataUrl));
    const effectiveModel = hasVision ? VISION_MODEL : requestedModel;
    const selectedMode = typeof mode === 'string' && ALLOWED_MODES.has(mode) ? mode : 'chat';

    const lastUserMessage =
      [...sanitizedMessages].reverse().find((m) => m.role === 'user')?.content || '';
    const language = detectUserLanguage(lastUserMessage);

    const explicitWebSearch = Boolean(webSearch);
    const autoSearched = !explicitWebSearch && shouldAutoSearch(lastUserMessage, hasVision);
    const searchActive = explicitWebSearch || autoSearched;

    let webContext = '';
    const sources: WebSource[] = [];
    const seenUrls = new Set<string>();

    if (searchActive && lastUserMessage) {
      const searchResult = await performLiveWebSearch(lastUserMessage, tavilyApiKey);
      webContext = searchResult.contextText;
      for (const s of searchResult.sources) {
        if (!seenUrls.has(s.url)) {
          seenUrls.add(s.url);
          sources.push(s);
        }
      }
    }

    const systemPrompt = buildSystemPrompt({
      mode: selectedMode,
      language,
      webContext,
      searchActive,
      hasVision,
    });

    const groqMessages: ChatCompletionMessageParam[] = [
      { role: 'system', content: systemPrompt },
      ...sanitizedMessages.map((msg): ChatCompletionMessageParam => {
        if (msg.role === 'user' && msg.imageDataUrl) {
          const parts: ChatCompletionContentPart[] = [
            { type: 'text', text: msg.content },
            { type: 'image_url', image_url: { url: msg.imageDataUrl, detail: 'high' } },
          ];
          return { role: 'user', content: parts };
        }
        return { role: msg.role, content: msg.content };
      }),
    ];

    try {
      const groq = new Groq({ apiKey: groqApiKey });
      const canUseGroqBrowserSearch =
        searchActive && !hasVision && BROWSER_SEARCH_MODELS.has(effectiveModel);

      let completion;
      if (canUseGroqBrowserSearch) {
        try {
          completion = await groq.chat.completions.create({
            model: effectiveModel,
            temperature: selectedMode === 'code' ? 0.3 : 0.6,
            max_tokens: 4096,
            messages: groqMessages,
            tools: [{ type: 'browser_search' }],
          });
        } catch {
          // Graceful fallback to standard completion grounded with live server search results
          completion = await groq.chat.completions.create({
            model: effectiveModel,
            temperature: selectedMode === 'code' ? 0.3 : 0.6,
            max_tokens: 4096,
            messages: groqMessages,
          });
        }
      } else {
        completion = await groq.chat.completions.create({
          model: effectiveModel,
          temperature: selectedMode === 'code' ? 0.3 : 0.6,
          max_tokens: 4096,
          messages: groqMessages,
        });
      }

      const choiceMsg = completion.choices[0]?.message;

      // Harvest any real URLs visited/searched by Groq browser_search
      if (Array.isArray(choiceMsg?.executed_tools)) {
        for (const tool of choiceMsg.executed_tools) {
          if (Array.isArray(tool.browser_results)) {
            for (const b of tool.browser_results) {
              const safeUrl = sanitizeHttpUrl(b.url);
              if (safeUrl && !seenUrls.has(safeUrl)) {
                seenUrls.add(safeUrl);
                sources.push({
                  title: (b.title || safeUrl).trim().slice(0, 180),
                  url: safeUrl,
                  source: new URL(safeUrl).hostname.replace(/^www\./, ''),
                });
              }
            }
          }
          if (Array.isArray(tool.search_results?.results)) {
            for (const sr of tool.search_results.results) {
              const safeUrl = sanitizeHttpUrl(sr.url ?? undefined);
              if (safeUrl && !seenUrls.has(safeUrl)) {
                seenUrls.add(safeUrl);
                sources.push({
                  title: (sr.title || safeUrl).trim().slice(0, 180),
                  url: safeUrl,
                  source: new URL(safeUrl).hostname.replace(/^www\./, ''),
                });
              }
            }
          }
        }
      }

      const reply = choiceMsg?.content?.trim();
      if (!reply) {
        return res.status(500).json({ error: 'The assistant returned an empty response.' });
      }

      return res.status(200).json({
        reply,
        model: completion.model || effectiveModel,
        usage: completion.usage ?? null,
        webGrounded: searchActive && (Boolean(webContext) || sources.length > 0),
        autoSearched,
        visionRouted: hasVision,
        sources: sources.slice(0, 8),
      });
    } catch (err) {
      const errStatus =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 0;
      const message = err instanceof Error ? err.message : 'Groq API request failed.';

      if (errStatus === 401 || message.includes('401') || /invalid api key/i.test(message)) {
        return res.status(500).json({
          error:
            'Server Groq API key is invalid or expired. Update GROQ_API_KEY in AI Studio Settings → Secrets and restart.',
        });
      }
      if (errStatus === 429 || message.includes('429')) {
        return res.status(429).json({
          error: 'Groq rate limit reached. Please wait a few seconds and try again.',
        });
      }
      if (errStatus === 400 || errStatus === 404) {
        return res.status(400).json({
          error: `Groq rejected the model or request (${message.slice(0, 160)}).`,
        });
      }
      return res.status(500).json({
        error: `AI inference request failed (${message.slice(0, 160)}). Please try again.`,
      });
    }
  } catch (unexpected) {
    const msg = unexpected instanceof Error ? unexpected.message : 'Internal server error.';
    return res.status(500).json({ error: msg });
  }
}
