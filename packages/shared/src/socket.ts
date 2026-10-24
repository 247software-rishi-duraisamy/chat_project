import type { Message } from './chat.js';

export interface SendMessagePayload {
  conversationId: string;
  text: string;
  /** A unique id from the client. A resend with the same id does not make a second message. */
  clientId: string;
  replyToId?: string;
}

export type SendMessageResult = { ok: true; message: Message } | { ok: false; error: string };

/** Events that the server sends to a client. */
export interface ServerToClientEvents {
  'server:welcome': (payload: { socketId: string; userId: string; serverTime: string }) => void;
  /** A new message in a conversation of the user. The sender's other tabs get it too. */
  'message:new': (message: Message) => void;
}

/** Events that a client sends to the server. */
export interface ClientToServerEvents {
  'client:ping': (ack: (payload: { serverTime: string }) => void) => void;
  'message:send': (payload: SendMessagePayload, ack: (result: SendMessageResult) => void) => void;
}

export const CLIENT_ID_MAX_LENGTH = 64;
