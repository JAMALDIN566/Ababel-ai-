# ABABEL AI

A modern AI assistant SaaS workspace built with **React**, **TypeScript**, **Vite**, **Tailwind CSS**, **Supabase**, **Groq API**, and **browser-local WebGPU image generation** (`web-txt2img` in a Web Worker).

## Features

- **Workspace Dashboard**: Fixed sidebar navigation, recent chats, command search (`⌘K`), light/dark theme toggle, model selector, conversation sharing, and Markdown export.
- **Supabase Authentication**: Email/password sign up and sign in, Google OAuth login, forgot password, password recovery, and automatic profile creation trigger.
- **Groq AI Chat (`/api/chat.ts`)**: Protected Vercel serverless API endpoint verifying Supabase JWTs, enforcing conversation ownership, input validation, rate limiting, optional web search grounding, and Markdown + code rendering.
- **Browser-Local WebGPU Image Studio**: Runs `sd-turbo` and `janus-pro-1b` completely inside the visitor's browser via WebGPU and a Web Worker—no paid cloud image APIs. Includes capability detection, download progress, generation progress, local PNG download, and opt-in private saving to Supabase Storage.
- **Library, Files & History**: Connected to Supabase tables (`profiles`, `conversations`, `messages`, `generated_images`, `user_files`) and private Storage buckets (`generated-images`, `user-files`) protected by strict Row Level Security (RLS).

## 1. Supabase Setup

1. Create a new Supabase project.
2. Open the **SQL Editor** and run the entire contents of `supabase/schema.sql`.
3. In **Authentication -> Providers**, enable **Email** and **Google** (add your Google OAuth Client ID/Secret and set the Authorized Redirect URI).
4. In **Authentication -> URL Configuration**, set **Site URL** to `https://ababel-ai.ai.studio` and add `https://ababel-ai.ai.studio`, `https://ababel-ai.ai.studio/**`, and your local URL (`http://localhost:3000`) to **Redirect URLs**.

## 2. Environment Variables

Configure these in `.env` locally (never commit `.env`) and in **Vercel Project Settings -> Environment Variables**:

### Frontend (Browser)
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

### Server-Only (Never prefix with `VITE_`)
- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `GROQ_API_KEY`
- `GROQ_MODEL` (optional, defaults to `llama-3.3-70b-versatile`)

## 3. Local Development & Vercel Deployment

```bash
npm install
npm run dev
```

To deploy on **Vercel**:
1. Push this repository to GitHub.
2. Import the repository in Vercel (framework preset: **Vite**).
3. Add the environment variables listed above.
4. Deploy—Vercel automatically serves the built `dist` SPA and `/api/chat.ts` serverless endpoint.
