import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type ErrorRequestHandler, type Express } from 'express';
import type { ApiError, HealthResponse } from '@letschat/shared';
import { createAuthRouter, type AuthDeps } from './auth/routes.js';
import { createCallRouter, type IceConfig } from './calls/iceServers.js';
import { createGroupService } from './chat/groups.js';
import { silentNotifier, type ChatNotifier } from './chat/notifier.js';
import { createConversationRouter, createMessageRouter, createUserRouter } from './chat/routes.js';
import type { ChatStore } from './chat/store.js';
import { createAttachmentRouter, createUploadRouter } from './media/routes.js';
import type { MediaService } from './media/service.js';

export interface AppDeps {
  clientOrigin: string;
  isDatabaseUp: () => boolean;
  auth: AuthDeps;
  chat: ChatStore;
  /** Sends live updates for changes that arrive over HTTP, for example group changes. */
  notifier?: ChatNotifier;
  /** The STUN and TURN servers for calls. */
  ice: IceConfig;
  /** Uploads and attachments. Without it, the media routes do not exist. */
  media?: MediaService;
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
  const chatDeps = { chat: deps.chat, tokens: deps.auth.tokens };
  app.use('/api/users', createUserRouter(chatDeps));
  app.use('/api/messages', createMessageRouter(chatDeps));
  app.use('/api/calls', createCallRouter({ tokens: deps.auth.tokens, ice: deps.ice }));
  app.use(
    '/api/conversations',
    createConversationRouter({
      ...chatDeps,
      groups: createGroupService(deps.chat),
      notifier: deps.notifier ?? silentNotifier,
    }),
  );

  if (deps.media) {
    const mediaDeps = { media: deps.media, tokens: deps.auth.tokens };
    app.use('/api/uploads', createUploadRouter(mediaDeps));
    app.use('/api/attachments', createAttachmentRouter(mediaDeps));
  }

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
