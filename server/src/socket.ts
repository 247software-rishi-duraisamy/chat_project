import type { Server as HttpServer } from 'node:http';
import { parseCookie } from 'cookie';
import { Server } from 'socket.io';
import { z } from 'zod';
import {
  CLIENT_ID_MAX_LENGTH,
  MESSAGE_MAX_LENGTH,
  SOCKET_UNAUTHORIZED,
  type ClientToServerEvents,
  type SendMessageResult,
  type ServerToClientEvents,
} from '@letschat/shared';
import { ACCESS_COOKIE } from './auth/cookies.js';
import type { TokenService } from './auth/tokens.js';
import { InvalidReplyError, type ChatStore } from './chat/store.js';

interface SocketData {
  userId: string;
}

export type ChatServer = Server<ClientToServerEvents, ServerToClientEvents, object, SocketData>;

export interface SocketDeps {
  clientOrigin: string;
  tokens: TokenService;
  chat: ChatStore;
}

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);

const sendMessageSchema = z.object({
  conversationId: objectId,
  text: z.string().trim().min(1).max(MESSAGE_MAX_LENGTH),
  clientId: z.string().min(1).max(CLIENT_ID_MAX_LENGTH),
  replyToId: objectId.optional(),
});

/** Each socket joins the room of its user, so that a message reaches every tab of every member. */
const userRoom = (userId: string) => `user:${userId}`;

export function createSocketServer(httpServer: HttpServer, deps: SocketDeps): ChatServer {
  const { tokens, chat } = deps;
  const io: ChatServer = new Server(httpServer, {
    cors: { origin: deps.clientOrigin, credentials: true },
  });

  // The browser sends the access token cookie with the handshake. Connections without it are rejected.
  io.use((socket, next) => {
    const cookies = parseCookie(socket.handshake.headers.cookie ?? '');
    const userId = tokens.verifyAccess(cookies[ACCESS_COOKIE]);
    if (!userId) return next(new Error(SOCKET_UNAUTHORIZED));
    socket.data.userId = userId;
    next();
  });

  io.on('connection', (socket) => {
    const { userId } = socket.data;
    void socket.join(userRoom(userId));

    socket.emit('server:welcome', {
      socketId: socket.id,
      userId,
      serverTime: new Date().toISOString(),
    });

    socket.on('client:ping', (ack) => {
      if (typeof ack === 'function') ack({ serverTime: new Date().toISOString() });
    });

    socket.on('message:send', async (payload, ack) => {
      const reply = (result: SendMessageResult) => {
        if (typeof ack === 'function') ack(result);
      };

      const parsed = sendMessageSchema.safeParse(payload);
      if (!parsed.success) return reply({ ok: false, error: 'Invalid message' });

      try {
        const message = await chat.createMessage({ ...parsed.data, senderId: userId });
        if (!message) return reply({ ok: false, error: 'Conversation not found' });

        // A resent message also goes out again: the clients ignore a message id that they already have.
        const members = await chat.memberIds(message.conversationId);
        io.to(members.map(userRoom)).emit('message:new', message);
        reply({ ok: true, message });
      } catch (err) {
        if (err instanceof InvalidReplyError) return reply({ ok: false, error: err.message });
        console.error('[socket] message:send failed:', err);
        reply({ ok: false, error: 'Could not send the message' });
      }
    });
  });

  return io;
}
