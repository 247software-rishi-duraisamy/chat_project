import { createServer, type Server as HttpServer } from 'node:http';
import { createApp, type AppDeps } from './app.js';
import type { ChatStore } from './chat/store.js';
import type { PresenceService } from './presence/service.js';
import {
  createSocketNotifier,
  createSocketServer,
  endSessionSockets,
  notifyUserUpdated,
  type ChatServer,
} from './socket.js';

export interface HttpServerDeps extends Omit<AppDeps, 'auth' | 'notifier'> {
  auth: Omit<AppDeps['auth'], 'onProfileUpdated' | 'onLoggedOut'>;
  chat: ChatStore;
  presence: PresenceService;
}

/**
 * Creates the HTTP server with the REST API and the Socket.IO server on the same port.
 * @returns The HTTP server (not listening yet) and the socket server.
 */
export function createHttpServer(deps: HttpServerDeps): { httpServer: HttpServer; io: ChatServer } {
  const { clientOrigin, chat, presence } = deps;
  const app = createApp({
    ...deps,
    // io exists before the first request arrives.
    auth: {
      ...deps.auth,
      onProfileUpdated: (user) => notifyUserUpdated(io, chat, user),
      onLoggedOut: (sessionId) => endSessionSockets(io, sessionId),
    },
    notifier: createSocketNotifier(() => io),
  });
  // Express must be on the server before Socket.IO attaches. Socket.IO then answers its own requests
  // and passes all other requests to Express. In the other order, both answer a polling request.
  const httpServer = createServer(app);
  const io = createSocketServer(httpServer, {
    clientOrigin,
    tokens: deps.auth.tokens,
    chat,
    presence,
  });
  return { httpServer, io };
}
