import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import chatHandler, { type ApiRequest, type ApiResponse } from './api/chat.ts';
import configHandler from './api/config.ts';
import transcribeHandler from './api/transcribe.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));

  const ortDistPath = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');
  app.use(
    '/ort',
    express.static(ortDistPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        } else if (filePath.endsWith('.mjs') || filePath.endsWith('.js')) {
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        }
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    })
  );

  app.get('/api/health', async (req, res) => {
    const cleanEnv = (v: string | undefined) =>
      (v || '')
        .trim()
        .replace(/^["']+|["']+$/g, '')
        .trim()
        .replace(/^[A-Z][A-Z0-9_]*\s*=\s*/, '')
        .trim()
        .replace(/^["']+|["']+$/g, '')
        .trim();

    const supabaseUrl = cleanEnv(process.env.SUPABASE_URL) || cleanEnv(process.env.VITE_SUPABASE_URL);
    const supabaseKey =
      cleanEnv(process.env.SUPABASE_PUBLISHABLE_KEY) ||
      cleanEnv(process.env.VITE_SUPABASE_PUBLISHABLE_KEY) ||
      cleanEnv(process.env.SUPABASE_ANON_KEY) ||
      cleanEnv(process.env.VITE_SUPABASE_ANON_KEY);
    const groqKey = cleanEnv(process.env.GROQ_API_KEY);

    const basePayload = {
      ok: true,
      service: 'ababel-ai',
      supabaseConfigured: Boolean(supabaseUrl && supabaseKey),
      groqConfigured: Boolean(groqKey),
    };

    if (req.query.probe !== '1') {
      return res.json(basePayload);
    }

    let groqStatus: number | null = null;
    let groqValid = false;
    let groqError: string | null = null;
    if (groqKey) {
      try {
        const groqRes = await fetch('https://api.groq.com/openai/v1/models', {
          headers: { Authorization: `Bearer ${groqKey}` },
          signal: AbortSignal.timeout(5000),
        });
        groqStatus = groqRes.status;
        groqValid = groqRes.ok;
        if (!groqRes.ok) {
          const errJson = (await groqRes.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          groqError = errJson?.error?.message || `HTTP ${groqRes.status}`;
        }
      } catch (err) {
        groqError = err instanceof Error ? err.message : 'Groq probe failed';
      }
    } else {
      groqError = 'GROQ_API_KEY missing';
    }

    let supabaseStatus: number | null = null;
    if (supabaseUrl && supabaseKey) {
      try {
        const supaRes = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/auth/v1/health`, {
          headers: { apikey: supabaseKey },
          signal: AbortSignal.timeout(5000),
        });
        supabaseStatus = supaRes.status;
      } catch {
        supabaseStatus = null;
      }
    }

    return res.json({
      ...basePayload,
      probe: {
        groqStatus,
        groqValid,
        groqError,
        supabaseStatus,
      },
    });
  });

  app.get('/api/config', async (req, res, next) => {
    try {
      await configHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
    } catch (err) {
      next(err);
    }
  });

  app.all('/api/chat', async (req, res, next) => {
    try {
      await chatHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
    } catch (err) {
      next(err);
    }
  });

  app.all('/api/transcribe', async (req, res, next) => {
    try {
      await transcribeHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
    } catch (err) {
      next(err);
    }
  });

  // Never let unknown /api/* routes fall through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Always return JSON errors for /api/* routes (avoid 403/502/503/504 that nginx intercepts as HTML)
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const rawStatus =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    const safeStatus =
      rawStatus === 403 || rawStatus === 502 || rawStatus === 503 || rawStatus === 504
        ? 500
        : rawStatus >= 400 && rawStatus < 600
          ? rawStatus
          : 500;
    const message = err instanceof Error ? err.message : 'Internal server error.';
    res.status(safeStatus).json({ error: message });
  });

  if (!isProduction) {
    app.use((_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      next();
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ABABEL AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
