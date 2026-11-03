import type { Server as HttpServer } from 'node:http';
import { parseCookie } from 'cookie';
import { Server } from 'socket.io';
import { z } from 'zod';
import {
  CALL_ID_MAX_LENGTH,
  CALL_SDP_MAX_LENGTH,
  callSummaryText,
  CLIENT_ID_MAX_LENGTH,
  MESSAGE_MAX_ATTACHMENTS,
  MESSAGE_MAX_LENGTH,
  PRESENCE_QUERY_MAX,
  REACTION_EMOJIS,
  SOCKET_UNAUTHORIZED,
  type ClientToServerEvents,
  type Message,
  type MessageChangeResult,
  type SendMessageResult,
  type ServerToClientEvents,
  type UserSummary,
} from '@letschat/shared';
import { ACCESS_COOKIE } from './auth/cookies.js';
import { createCallService, type CallOutcome } from './calls/service.js';
import type { TokenService } from './auth/tokens.js';
import type { ChatNotifier } from './chat/notifier.js';
import { InvalidReplyError, MessageChangeError, type ChatStore } from './chat/store.js';
import { AttachmentError } from './media/service.js';
import type { PresenceService } from './presence/service.js';
import { createRateLimiter, RATE_LIMITS, tooManyText } from './rateLimit.js';

interface SocketData {
  userId: string;
  sessionId: string | null;
  /** The end of the access token, in milliseconds since 1970. */
  expiresAt: number;
}

export type ChatServer = Server<ClientToServerEvents, ServerToClientEvents, object, SocketData>;

export interface SocketDeps {
  clientOrigin: string;
  tokens: TokenService;
  chat: ChatStore;
  presence: PresenceService;
}

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);

const sendMessageSchema = z
  .object({
    conversationId: objectId,
    text: z.string().trim().max(MESSAGE_MAX_LENGTH),
    clientId: z.string().min(1).max(CLIENT_ID_MAX_LENGTH),
    replyToId: objectId.optional(),
    attachmentIds: z.array(objectId).max(MESSAGE_MAX_ATTACHMENTS).optional(),
  })
  .refine((m) => m.text.length > 0 || (m.attachmentIds?.length ?? 0) > 0, {
    message: 'A message needs text or an attachment',
  });

const editSchema = z.object({ messageId: objectId, text: z.string().max(MESSAGE_MAX_LENGTH) });
const deleteSchema = z.object({ messageId: objectId });
const reactSchema = z.object({
  messageId: objectId,
  emoji: z.enum(REACTION_EMOJIS),
  on: z.boolean(),
});

const readSchema = z.object({ conversationId: objectId, messageId: objectId });
const typingSchema = z.object({ conversationId: objectId, typing: z.boolean() });
const presenceQuerySchema = z.array(objectId).max(PRESENCE_QUERY_MAX);

const callIdSchema = z.string().min(1).max(CALL_ID_MAX_LENGTH);
const callInviteSchema = z.object({
  callId: callIdSchema,
  conversationId: objectId,
  kind: z.enum(['audio', 'video']),
});
const callIdPayloadSchema = z.object({ callId: callIdSchema });
const callSignalSchema = z.object({
  callId: callIdSchema,
  signal: z.discriminatedUnion('type', [
    z.object({ type: z.enum(['offer', 'answer']), sdp: z.string().max(CALL_SDP_MAX_LENGTH) }),
    z.object({
      type: z.literal('candidate'),
      candidate: z.object({
        candidate: z.string().max(1000),
        sdpMid: z.string().max(100).nullable(),
        sdpMLineIndex: z.number().int().min(0).max(100).nullable(),
        usernameFragment: z.string().max(100).nullable().optional(),
      }),
    }),
  ]),
});

/** Each socket joins the room of its user, so that a message reaches every tab of every member. */
const userRoom = (userId: string) => `user:${userId}`;
/** Each socket also joins the room of its login session, so that a logout can close it. */
const sessionRoom = (sessionId: string) => `session:${sessionId}`;

/**
 * Closes the sockets of a login session, for example after a logout. A closed client connects
 * again only with a new login.
 */
export function endSessionSockets(io: ChatServer, sessionId: string): void {
  io.in(sessionRoom(sessionId)).disconnectSockets(true);
}

/** Sends an event whose name is a type parameter. TypeScript cannot match such a name to its payload. */
function emitTo(target: { emit: (...args: never[]) => unknown }, event: string, payload: unknown) {
  (target.emit as (event: string, payload: unknown) => unknown)(event, payload);
}

/**
 * Sends a changed display name to the users who share a conversation with the user.
 * @param io The socket server.
 * @param chat The chat store, for the contacts of the user.
 * @param user The user with the new display name.
 */
export async function notifyUserUpdated(
  io: ChatServer,
  chat: ChatStore,
  user: UserSummary,
): Promise<void> {
  const contacts = await chat.contactIds(user.id);
  if (contacts.length > 0) io.to(contacts.map(userRoom)).emit('user:updated', user);
}

/**
 * A notifier that sends live updates over the socket server.
 * @param io Returns the socket server. A function, because the server can exist after the notifier.
 */
export function createSocketNotifier(io: () => ChatServer): ChatNotifier {
  const to = (userIds: string[]) => io().to(userIds.map(userRoom));
  return {
    messageCreated(message, userIds) {
      if (userIds.length > 0) to(userIds).emit('message:new', message);
    },
    conversationChanged(conversationId, userIds) {
      if (userIds.length > 0) to(userIds).emit('conversation:changed', { conversationId });
    },
    conversationRemoved(conversationId, userIds) {
      if (userIds.length > 0) to(userIds).emit('conversation:removed', { conversationId });
    },
  };
}

export function createSocketServer(httpServer: HttpServer, deps: SocketDeps): ChatServer {
  const { tokens, chat, presence } = deps;
  const io: ChatServer = new Server(httpServer, {
    cors: { origin: deps.clientOrigin, credentials: true },
  });

  // The browser sends the access token cookie with the handshake. Connections without it are rejected.
  io.use((socket, next) => {
    const cookies = parseCookie(socket.handshake.headers.cookie ?? '');
    const claims = tokens.verifyAccessToken(cookies[ACCESS_COOKIE]);
    if (!claims) return next(new Error(SOCKET_UNAUTHORIZED));
    socket.data = claims;
    next();
  });

  // One count for all tabs of a user, so that more tabs do not give more messages.
  const sendLimiter = createRateLimiter(RATE_LIMITS.messageSend);
  const changeLimiter = createRateLimiter(RATE_LIMITS.messageChange);
  const signalLimiter = createRateLimiter(RATE_LIMITS.signal);
  const callLimiter = createRateLimiter(RATE_LIMITS.callInvite);

  /** Writes a finished call in the history of the conversation, for example "Missed voice call". */
  async function recordCall(outcome: CallOutcome) {
    try {
      const message = await chat.createSystemMessage(
        outcome.conversationId,
        outcome.callerId,
        callSummaryText(outcome),
      );
      const members = await chat.memberIds(outcome.conversationId);
      io.to(members.map(userRoom)).emit('message:new', message);
    } catch (err) {
      console.error(`[calls] could not record call ${outcome.callId}:`, err);
    }
  }

  const calls = createCallService({
    async directPeer(conversationId, userId) {
      const conversation = await chat.getConversation(conversationId, userId);
      if (conversation?.type !== 'direct') return null;
      return conversation.members.find((m) => m.id !== userId)?.id ?? null;
    },
    toUser(userId, event, payload, exceptSocketId) {
      const room = io.to(userRoom(userId));
      emitTo(exceptSocketId ? room.except(exceptSocketId) : room, event, payload);
    },
    toSocket(socketId, event, payload) {
      emitTo(io.to(socketId), event, payload);
    },
    onFinished: (outcome) => void recordCall(outcome),
  });

  presence.onChange((change, contactIds) => {
    io.to(contactIds.map(userRoom)).emit('presence', change);
  });

  /** Presence is not necessary for chat, so a Redis failure only gives a warning. */
  const logPresenceError = (action: string, userId: string) => (err: unknown) => {
    console.warn(`[presence] ${action} failed for user ${userId}:`, (err as Error).message);
  };

  io.on('connection', (socket) => {
    const { userId, sessionId, expiresAt } = socket.data;
    void socket.join(userRoom(userId));
    if (sessionId) void socket.join(sessionRoom(sessionId));
    // The server checks the token only at the start. So the socket closes when the token expires,
    // and the client connects again with a new token.
    const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, expiresAt - Date.now()));
    socket.on('disconnect', () => {
      clearTimeout(expiry);
      calls.socketClosed(socket.id);
    });
    presence.connected(userId, socket.id).catch(logPresenceError('connect', userId));
    socket.on('disconnect', () => {
      presence.disconnected(userId, socket.id).catch(logPresenceError('disconnect', userId));
    });

    socket.emit('server:welcome', {
      socketId: socket.id,
      userId,
      serverTime: new Date().toISOString(),
    });

    /** The refusal text when the user has no hits left, or null. */
    const limited = (limiter: typeof sendLimiter) => {
      const { allowed, retryAfterMs } = limiter.hit(userId);
      return allowed ? null : tooManyText(retryAfterMs);
    };
    /** Typing, read and presence events: extra events are dropped without an answer. */
    const signalAllowed = () => signalLimiter.hit(socket.id).allowed;

    socket.on('client:ping', (ack) => {
      if (typeof ack === 'function') ack({ serverTime: new Date().toISOString() });
    });

    socket.on('message:send', async (payload, ack) => {
      const reply = (result: SendMessageResult) => {
        if (typeof ack === 'function') ack(result);
      };

      const refused = limited(sendLimiter);
      if (refused) return reply({ ok: false, error: refused });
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
        if (err instanceof InvalidReplyError || err instanceof AttachmentError) {
          return reply({ ok: false, error: err.message });
        }
        console.error('[socket] message:send failed:', err);
        reply({ ok: false, error: 'Could not send the message' });
      }
    });

    /** Runs an edit, a delete or a reaction, and sends the changed message to all members. */
    async function changeMessage(
      action: string,
      change: () => Promise<Message>,
      reply: (result: MessageChangeResult) => void,
    ) {
      const refused = limited(changeLimiter);
      if (refused) return reply({ ok: false, error: refused });
      try {
        const message = await change();
        const members = await chat.memberIds(message.conversationId);
        io.to(members.map(userRoom)).emit('message:updated', message);
        reply({ ok: true, message });
      } catch (err) {
        if (err instanceof MessageChangeError) return reply({ ok: false, error: err.message });
        console.error(`[socket] message:${action} failed:`, err);
        reply({ ok: false, error: 'Could not change the message' });
      }
    }

    socket.on('message:edit', async (payload, ack) => {
      const reply = (result: MessageChangeResult) => typeof ack === 'function' && ack(result);
      const parsed = editSchema.safeParse(payload);
      if (!parsed.success) return reply({ ok: false, error: 'Invalid message' });
      const { messageId, text } = parsed.data;
      await changeMessage('edit', () => chat.editMessage(messageId, userId, text), reply);
    });

    socket.on('message:delete', async (payload, ack) => {
      const reply = (result: MessageChangeResult) => typeof ack === 'function' && ack(result);
      const parsed = deleteSchema.safeParse(payload);
      if (!parsed.success) return reply({ ok: false, error: 'Invalid message' });
      const { messageId } = parsed.data;
      await changeMessage('delete', () => chat.deleteMessage(messageId, userId), reply);
    });

    socket.on('message:react', async (payload, ack) => {
      const reply = (result: MessageChangeResult) => typeof ack === 'function' && ack(result);
      const parsed = reactSchema.safeParse(payload);
      if (!parsed.success) return reply({ ok: false, error: 'Invalid reaction' });
      const { messageId, emoji, on } = parsed.data;
      await changeMessage('react', () => chat.reactToMessage(messageId, userId, emoji, on), reply);
    });

    socket.on('conversation:read', async (payload) => {
      if (!signalAllowed()) return;
      const parsed = readSchema.safeParse(payload);
      if (!parsed.success) return;
      const { conversationId, messageId } = parsed.data;
      try {
        const result = await chat.markRead(conversationId, userId, messageId);
        if (!result?.changed) return;
        const members = await chat.memberIds(conversationId);
        io.to(members.map(userRoom)).emit('conversation:read', {
          conversationId,
          userId,
          lastReadId: result.lastReadId,
        });
      } catch (err) {
        console.error(`[socket] conversation:read failed for ${conversationId}:`, err);
      }
    });

    socket.on('typing', async (payload) => {
      if (!signalAllowed()) return;
      const parsed = typingSchema.safeParse(payload);
      if (!parsed.success) return;
      const { conversationId, typing } = parsed.data;
      try {
        const members = await chat.memberIds(conversationId);
        if (!members.includes(userId)) return;
        const others = members.filter((id) => id !== userId);
        if (others.length > 0) {
          io.to(others.map(userRoom)).emit('typing', { conversationId, userId, typing });
        }
      } catch (err) {
        console.error(`[socket] typing failed for ${conversationId}:`, err);
      }
    });

    socket.on('call:invite', async (payload, ack) => {
      if (typeof ack !== 'function') return;
      const refused = limited(callLimiter);
      if (refused) return ack({ ok: false, error: refused });
      const parsed = callInviteSchema.safeParse(payload);
      if (!parsed.success) return ack({ ok: false, error: 'Invalid call' });
      try {
        ack(await calls.invite(socket.id, userId, parsed.data));
      } catch (err) {
        console.error('[socket] call:invite failed:', err);
        ack({ ok: false, error: 'Could not start the call' });
      }
    });

    socket.on('call:accept', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const parsed = callIdPayloadSchema.safeParse(payload);
      if (!parsed.success) return ack({ ok: false, error: 'Invalid call' });
      ack(calls.accept(socket.id, userId, parsed.data.callId));
    });

    socket.on('call:decline', (payload) => {
      const parsed = callIdPayloadSchema.safeParse(payload);
      if (parsed.success) calls.decline(userId, parsed.data.callId);
    });

    socket.on('call:end', (payload) => {
      const parsed = callIdPayloadSchema.safeParse(payload);
      if (parsed.success) calls.end(socket.id, parsed.data.callId);
    });

    socket.on('call:signal', (payload) => {
      const parsed = callSignalSchema.safeParse(payload);
      if (parsed.success) calls.signal(socket.id, parsed.data.callId, parsed.data.signal);
    });

    socket.on('presence:get', async (userIds, ack) => {
      if (typeof ack !== 'function') return;
      if (!signalAllowed()) return ack([]);
      const parsed = presenceQuerySchema.safeParse(userIds);
      if (!parsed.success) return ack([]);
      try {
        ack(await presence.get(userId, parsed.data));
      } catch (err) {
        logPresenceError('get', userId)(err);
        ack([]);
      }
    });
  });

  return io;
}
