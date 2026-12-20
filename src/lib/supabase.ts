import { createClient, type SupabaseClient } from '@supabase/supabase-js';

function cleanEnvValue(val: string | undefined): string {
  return (val || '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim()
    .replace(/^[A-Z][A-Z0-9_]*\s*=\s*/, '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim();
}

function normalizeUrl(raw: string): string {
  if (!raw) return '';
  const candidate =
    !/^https?:\/\//i.test(raw) && raw.includes('.')
      ? `https://${raw.replace(/^\/+/, '')}`
      : raw;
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

const envUrl = normalizeUrl(cleanEnvValue(import.meta.env.VITE_SUPABASE_URL as string | undefined));
const envKey = cleanEnvValue(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined);

function isValidConfig(url: string, key: string): boolean {
  return Boolean(url && key && url.startsWith('http') && key.length > 10);
}

function makeClient(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

export const PRODUCTION_APP_URL = 'https://ababel-ai.vercel.app';

export function getAuthRedirectUrl(): string {
  if (typeof window === 'undefined') {
    return PRODUCTION_APP_URL;
  }
  const hostname = window.location.hostname;
  const isLocalDev =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]';
  return isLocalDev ? window.location.origin : PRODUCTION_APP_URL;
}

export let resolvedSupabaseUrl = envUrl;
export let isSupabaseConfigured = isValidConfig(envUrl, envKey);
export let supabase: SupabaseClient | null = isSupabaseConfigured
  ? makeClient(envUrl, envKey)
  : null;

export async function ensureSupabaseInitialized(): Promise<boolean> {
  if (isSupabaseConfigured && supabase) {
    return true;
  }

  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    if (!res.ok) return false;
    const raw = (await res.text()).trim();
    if (!raw || raw.startsWith('<')) return false;
    const data = JSON.parse(raw) as {
      supabaseUrl?: string;
      supabasePublishableKey?: string;
    };
    const url = normalizeUrl(cleanEnvValue(data.supabaseUrl));
    const key = cleanEnvValue(data.supabasePublishableKey);
    if (isValidConfig(url, key)) {
      resolvedSupabaseUrl = url;
      supabase = makeClient(url, key);
      isSupabaseConfigured = true;
      return true;
    }
  } catch {
    // Keep unconfigured state if runtime config endpoint is unreachable
  }

  return false;
}
