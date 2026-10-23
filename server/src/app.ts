import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type ErrorRequestHandler, type Express } from 'express';
import type { ApiError, HealthResponse } from '@letschat/shared';
import { createAuthRouter, type AuthDeps } from './auth/routes.js';

export interface AppDeps {
  clientOrigin: string;
  isDatabaseUp: () => boolean;
  auth: AuthDeps;
}

export function createApp(deps: AppDeps): Express {
  const app = express();

  app.use(cors({ origin: deps.clientOrigin, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    const database = deps.isDatabaseUp() ? 'up' : 'down';
    const body: HealthResponse = {
      status: database === 'up' ? 'ok' : 'degraded',
      uptimeSeconds: Math.round(process.uptime()),
      services: { database },
    };
    res.status(database === 'up' ? 200 : 503).json(body);
  });

  app.use('/api/auth', createAuthRouter(deps.auth));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    const status = typeof err?.status === 'number' && err.status < 500 ? err.status : 500;
    if (status === 500) console.error('[api] unexpected error:', err);
    const body: ApiError = { error: status === 500 ? 'Internal server error' : 'Bad request' };
    res.status(status).json(body);
  };
  app.use(onError);

  return app;
}
