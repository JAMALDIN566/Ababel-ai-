import { supabase } from './supabase';
import { sanitizeFilename } from './formatters';
import type {
  ChatMessage,
  Conversation,
  GeneratedImageRecord,
  UserFileRecord,
  UserProfile,
} from '../types/ababel';

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ALLOWED_FILE_MIME_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

function requireClient() {
  if (!supabase) {
    throw new Error('Supabase is not configured. Check your environment variables.');
  }
  return supabase;
}

export async function fetchProfile(userId: string): Promise<UserProfile | null> {
  const client = requireClient();
  const { data, error } = await client
    .from('profiles')
    .select('id, full_name, email, avatar_url, created_at')
    .eq('id', userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data;
}

export async function ensureProfileExists(params: {
  id: string;
  email: string;
  fullName?: string;
  avatarUrl?: string | null;
}): Promise<UserProfile> {
  const client = requireClient();
  const existing = await fetchProfile(params.id);
  if (existing) return existing;

  const fallbackName =
    params.fullName?.trim() || params.email.split('@')[0] || 'User';

  const { data, error } = await client
    .from('profiles')
    .upsert(
      {
        id: params.id,
        email: params.email,
        full_name: fallbackName,
        avatar_url: params.avatarUrl ?? null,
      },
      { onConflict: 'id' }
    )
    .select('id, full_name, email, avatar_url, created_at')
    .single();

  if (error) throw new Error(error.message);
  return data;
}

export async function updateProfile(
  userId: string,
  updates: { full_name?: string; avatar_url?: string | null; email?: string }
): Promise<UserProfile> {
  const client = requireClient();
  const { data, error } = await client
    .from('profiles')
    .upsert(
      {
        id: userId,
        ...updates,
      },
      { onConflict: 'id' }
    )
    .select('id, full_name, email, avatar_url, created_at')
    .single();

  if (error) throw new Error(error.message);
  return data;
}

export async function fetchConversations(): Promise<Conversation[]> {
  const client = requireClient();
  const { data, error } = await client
    .from('conversations')
    .select('id, user_id, title, model, created_at, updated_at')
    .order('updated_at', { ascending: false })
    .limit(100);

  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function createConversation(
  userId: string,
  title: string,
  model: string
): Promise<Conversation> {
  const client = requireClient();
  const { data, error } = await client
    .from('conversations')
    .insert({
      user_id: userId,
      title: title.trim() || 'New Chat',
      model,
    })
    .select('id, user_id, title, model, created_at, updated_at')
    .single();

  if (error) throw new Error(error.message);
  return data;
}

export async function renameConversation(conversationId: string, title: string): Promise<Conversation> {
  const client = requireClient();
  const trimmed = title.trim();
  if (!trimmed) throw new Error('Conversation title cannot be empty.');

  const { data, error } = await client
    .from('conversations')
    .update({ title: trimmed.slice(0, 120), updated_at: new Date().toISOString() })
    .eq('id', conversationId)
    .select('id, user_id, title, model, created_at, updated_at')
    .single();

  if (error) throw new Error(error.message);
  return data;
}

export async function deleteConversation(conversationId: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.from('conversations').delete().eq('id', conversationId);
  if (error) throw new Error(error.message);
}

export async function fetchMessages(conversationId: string): Promise<ChatMessage[]> {
  const client = requireClient();
  const { data, error } = await client
    .from('messages')
    .select('id, conversation_id, user_id, role, content, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });

  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function insertMessage(
  conversationId: string,
  userId: string,
  role: 'user' | 'assistant',
  content: string
): Promise<ChatMessage> {
  const client = requireClient();
  const { data, error } = await client
    .from('messages')
    .insert({
      conversation_id: conversationId,
      user_id: userId,
      role,
      content,
    })
    .select('id, conversation_id, user_id, role, content, created_at')
    .single();

  if (error) throw new Error(error.message);
  return data;
}

export async function updateMessageContent(
  messageId: string,
  content: string
): Promise<boolean> {
  const client = requireClient();
  // Best-effort update; if an existing project has not applied the messages UPDATE RLS policy yet,
  // callers still continue cleanly without crashing.
  const { error } = await client.from('messages').update({ content }).eq('id', messageId);
  return !error;
}

export async function deleteMessagesByIds(messageIds: string[]): Promise<boolean> {
  if (messageIds.length === 0) return true;
  const client = requireClient();
  const { error } = await client.from('messages').delete().in('id', messageIds);
  return !error;
}

export async function saveGeneratedImageToAccount(params: {
  userId: string;
  blob: Blob;
  prompt: string;
  modelName: string;
  width: number;
  height: number;
  seed?: number;
}): Promise<GeneratedImageRecord> {
  const client = requireClient();
  const mimeType = params.blob.type || 'image/png';
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    throw new Error('Unsupported generated image format.');
  }
  if (params.blob.size > MAX_UPLOAD_BYTES) {
    throw new Error('Image exceeds the 10 MB storage limit.');
  }

  const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png';
  const fileKey = `${params.userId}/${crypto.randomUUID()}.${ext}`;

  const { error: uploadError } = await client.storage
    .from('generated-images')
    .upload(fileKey, params.blob, {
      contentType: mimeType,
      upsert: false,
    });

  if (uploadError) throw new Error(uploadError.message);

  const { data, error: dbError } = await client
    .from('generated_images')
    .insert({
      user_id: params.userId,
      prompt: params.prompt.trim().slice(0, 2000),
      model_name: params.modelName,
      storage_path: fileKey,
      width: params.width,
      height: params.height,
      seed: params.seed ?? null,
    })
    .select('id, user_id, prompt, model_name, storage_path, width, height, seed, created_at')
    .single();

  if (dbError) {
    await client.storage.from('generated-images').remove([fileKey]);
    throw new Error(dbError.message);
  }

  const { data: signedData } = await client.storage
    .from('generated-images')
    .createSignedUrl(fileKey, 3600);

  return {
    ...data,
    signedUrl: signedData?.signedUrl ?? null,
  };
}

export async function fetchGeneratedImages(): Promise<GeneratedImageRecord[]> {
  const client = requireClient();
  const { data, error } = await client
    .from('generated_images')
    .select('id, user_id, prompt, model_name, storage_path, width, height, seed, created_at')
    .order('created_at', { ascending: false })
    .limit(60);

  if (error) throw new Error(error.message);
  const rows = data ?? [];
  if (rows.length === 0) return [];

  const paths = rows.map((row) => row.storage_path);
  const { data: signedUrls } = await client.storage
    .from('generated-images')
    .createSignedUrls(paths, 3600);

  const urlMap = new Map<string, string>();
  for (const item of signedUrls ?? []) {
    if (item.path && item.signedUrl) {
      urlMap.set(item.path, item.signedUrl);
    }
  }

  return rows.map((row) => ({
    ...row,
    signedUrl: urlMap.get(row.storage_path) ?? null,
  }));
}

export async function deleteGeneratedImage(record: GeneratedImageRecord): Promise<void> {
  const client = requireClient();
  const { error: dbError } = await client.from('generated_images').delete().eq('id', record.id);
  if (dbError) throw new Error(dbError.message);

  await client.storage.from('generated-images').remove([record.storage_path]);
}

export async function fetchUserFiles(): Promise<UserFileRecord[]> {
  const client = requireClient();
  const { data, error } = await client
    .from('user_files')
    .select('id, user_id, file_name, mime_type, size_bytes, storage_path, created_at')
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) throw new Error(error.message);
  return data ?? [];
}

export function validateUserUpload(file: File): string {
  const lowerName = file.name.toLowerCase();
  const mime =
    file.type ||
    (lowerName.endsWith('.md')
      ? 'text/markdown'
      : lowerName.endsWith('.csv')
        ? 'text/csv'
        : lowerName.endsWith('.json')
          ? 'application/json'
          : lowerName.endsWith('.txt')
            ? 'text/plain'
            : lowerName.endsWith('.pdf')
              ? 'application/pdf'
              : lowerName.endsWith('.png')
                ? 'image/png'
                : lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')
                  ? 'image/jpeg'
                  : lowerName.endsWith('.webp')
                    ? 'image/webp'
                    : '');

  if (!ALLOWED_FILE_MIME_TYPES.has(mime)) {
    throw new Error(
      'Unsupported file type. Allowed: PNG, JPG/JPEG, WebP, TXT, Markdown, CSV, JSON, and PDF.'
    );
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds the 10 MB maximum upload size.');
  }
  return mime;
}

export async function uploadUserFile(userId: string, file: File): Promise<UserFileRecord> {
  const client = requireClient();
  const mimeType = validateUserUpload(file);
  const safeName = sanitizeFilename(file.name);
  const storagePath = `${userId}/${crypto.randomUUID()}-${safeName}`;

  const { error: storageError } = await client.storage
    .from('user-files')
    .upload(storagePath, file, {
      contentType: mimeType,
      upsert: false,
    });

  if (storageError) throw new Error(storageError.message);

  const { data, error: dbError } = await client
    .from('user_files')
    .insert({
      user_id: userId,
      file_name: file.name.slice(0, 200),
      mime_type: mimeType,
      size_bytes: file.size,
      storage_path: storagePath,
    })
    .select('id, user_id, file_name, mime_type, size_bytes, storage_path, created_at')
    .single();

  if (dbError) {
    await client.storage.from('user-files').remove([storagePath]);
    throw new Error(dbError.message);
  }

  return data;
}

export async function getSignedFileUrl(storagePath: string): Promise<string> {
  const client = requireClient();
  const { data, error } = await client.storage
    .from('user-files')
    .createSignedUrl(storagePath, 300);

  if (error || !data?.signedUrl) {
    throw new Error(error?.message || 'Could not generate download URL.');
  }
  return data.signedUrl;
}

export async function deleteUserFile(record: UserFileRecord): Promise<void> {
  const client = requireClient();
  const { error: dbError } = await client.from('user_files').delete().eq('id', record.id);
  if (dbError) throw new Error(dbError.message);

  await client.storage.from('user-files').remove([record.storage_path]);
}
