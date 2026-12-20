import type { ApiRequest, ApiResponse } from './chat.ts';

function cleanEnvValue(val: string | undefined): string {
  let cleaned = (val || '').trim().replace(/^["']+|["']+$/g, '').trim();
  // Handle accidental "VAR_NAME=value" pastes into Secrets UI
  cleaned = cleaned.replace(/^[A-Z][A-Z0-9_]*\s*=\s*/, '').trim();
  cleaned = cleaned.replace(/^["']+|["']+$/g, '').trim();
  return cleaned;
}

function normalizeSupabaseUrl(raw: string): string {
  if (!raw) return '';
  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate) && candidate.includes('.')) {
    candidate = `https://${candidate.replace(/^\/+/, '')}`;
  }
  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.hostname.includes('.') &&
      !parsed.hostname.includes('=')
    ) {
      return parsed.origin;
    }
  } catch {
    return '';
  }
  return '';
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const supabaseUrl =
    normalizeSupabaseUrl(cleanEnvValue(process.env.VITE_SUPABASE_URL)) ||
    normalizeSupabaseUrl(cleanEnvValue(process.env.SUPABASE_URL));

  const supabasePublishableKey =
    cleanEnvValue(process.env.VITE_SUPABASE_PUBLISHABLE_KEY) ||
    cleanEnvValue(process.env.SUPABASE_PUBLISHABLE_KEY) ||
    cleanEnvValue(process.env.VITE_SUPABASE_ANON_KEY) ||
    cleanEnvValue(process.env.SUPABASE_ANON_KEY);

  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({
    supabaseUrl,
    supabasePublishableKey: supabasePublishableKey.length > 10 ? supabasePublishableKey : '',
  });
}
