import type { Server as HttpServer } from 'node:http';
import { parseCookie } from 'cookie';
import { Server } from 'socket.io';
import {
  SOCKET_UNAUTHORIZED,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@letschat/shared';
import { ACCESS_COOKIE } from './auth/cookies.js';
import type { TokenService } from './auth/tokens.js';

interface SocketData {
  userId: string;
}

export type ChatServer = Server<ClientToServerEvents, ServerToClientEvents, object, SocketData>;

export interface SocketDeps {
  clientOrigin: string;
  tokens: TokenService;
}

export function createSocketServer(httpServer: HttpServer, deps: SocketDeps): ChatServer {
  const io: ChatServer = new Server(httpServer, {
    cors: { origin: deps.clientOrigin, credentials: true },
  });

  // The browser sends the access token cookie with the handshake. Connections without it are rejected.
  io.use((socket, next) => {
    const cookies = parseCookie(socket.handshake.headers.cookie ?? '');
    const userId = deps.tokens.verifyAccess(cookies[ACCESS_COOKIE]);
    if (!userId) return next(new Error(SOCKET_UNAUTHORIZED));
    socket.data.userId = userId;
    next();
  });

  io.on('connection', (socket) => {
    socket.emit('server:welcome', {
      socketId: socket.id,
      userId: socket.data.userId,
      serverTime: new Date().toISOString(),
    });

    socket.on('client:ping', (ack) => {
      if (typeof ack === 'function') ack({ serverTime: new Date().toISOString() });
    });
  });

  return io;
}
