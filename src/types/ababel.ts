export type AssistantMode = 'chat' | 'write' | 'analyze' | 'ideas' | 'code';

export type ActiveSection = 'explore' | 'library' | 'files' | 'history' | 'image-studio';

export interface GroqModelOption {
  id: string;
  label: string;
  description: string;
}

export const GROQ_MODELS: GroqModelOption[] = [
  {
    id: 'openai/gpt-oss-120b',
    label: 'GPT-OSS 120B',
    description: 'Flagship reasoning, writing & coding',
  },
  {
    id: 'openai/gpt-oss-20b',
    label: 'GPT-OSS 20B',
    description: 'Ultra-fast everyday responses',
  },
  {
    id: 'qwen/qwen3.8-27b',
    label: 'Qwen 3.8 27B',
    description: 'Multilingual reasoning & structured analysis',
  },
  {
    id: 'allam-2-7b',
    label: 'ALLaM 2 7B',
    description: 'Compact bilingual responses',
  },
];

export interface UserProfile {
  id: string;
  full_name: string;
  email: string;
  avatar_url: string | null;
  created_at: string;
}

export interface Conversation {
  id: string;
  user_id: string;
  title: string;
  model: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  user_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  created_at: string;
}

export interface GeneratedImageRecord {
  id: string;
  user_id: string;
  prompt: string;
  model_name: string;
  storage_path: string;
  width: number;
  height: number;
  seed: number | null;
  created_at: string;
  signedUrl?: string | null;
}

export interface UserFileRecord {
  id: string;
  user_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  created_at: string;
}
