import type {
  CallEndedEvent,
  CallIdPayload,
  CallInvitePayload,
  CallInviteResult,
  CallSignalPayload,
  IncomingCallEvent,
} from './calls.js';
import type { Message, Presence, ReactionEmoji, UserSummary } from './chat.js';

export interface SendMessagePayload {
  conversationId: string;
  text: string;
  /** A unique id from the client. A resend with the same id does not make a second message. */
  clientId: string;
  replyToId?: string;
  /** Uploaded attachments. A message needs text, attachments, or both. */
  attachmentIds?: string[];
}

export interface ReadPayload {
  conversationId: string;
  /** The newest message that the user has read. The server ignores a value older than the stored one. */
  messageId: string;
}

export interface ReadEvent {
  conversationId: string;
  userId: string;
  lastReadId: string;
}

export interface TypingPayload {
  conversationId: string;
  typing: boolean;
}

export interface TypingEvent extends TypingPayload {
  userId: string;
}

export type SendMessageResult = { ok: true; message: Message } | { ok: false; error: string };

/** Changes the text of an own message. A message with attachments can have empty text. */
export interface EditMessagePayload {
  messageId: string;
  text: string;
}

/** Deletes an own message for all members. Its text and its files are removed. */
export interface DeleteMessagePayload {
  messageId: string;
}

/** Adds (on: true) or removes (on: false) your reaction with the emoji. A repeat changes nothing. */
export interface ReactPayload {
  messageId: string;
  emoji: ReactionEmoji;
  on: boolean;
}

/** The changed message, or the reason why the change was refused. */
export type MessageChangeResult = SendMessageResult;

/** Events that the server sends to a client. */
export interface ServerToClientEvents {
  'server:welcome': (payload: { socketId: string; userId: string; serverTime: string }) => void;
  /** A new message in a conversation of the user. The sender's other tabs get it too. */
  'message:new': (message: Message) => void;
  /** A message was edited, deleted, or got a reaction. Replace the message with the same id. */
  'message:updated': (message: Message) => void;
  /** A member read messages. The members and the reader's other tabs get it. */
  'conversation:read': (event: ReadEvent) => void;
  /** Another member started or stopped typing. */
  typing: (event: TypingEvent) => void;
  /** A user who shares a conversation with you went online or offline. */
  presence: (presence: Presence) => void;
  /** A user who shares a conversation with you changed the display name. */
  'user:updated': (user: UserSummary) => void;
  /** The name or the members of a conversation changed. Load the conversation again. */
  'conversation:changed': (event: { conversationId: string }) => void;
  /** You are not a member any more: you left the group, or somebody removed you. */
  'conversation:removed': (event: { conversationId: string }) => void;
  /** Somebody calls you. All your tabs get it. */
  'call:incoming': (event: IncomingCallEvent) => void;
  /** The person that you call answered. Only the tab that called gets it. */
  'call:accepted': (event: CallIdPayload) => void;
  /** WebRTC data from the other tab of the call. */
  'call:signal': (event: CallSignalPayload) => void;
  'call:ended': (event: CallEndedEvent) => void;
}

/** Events that a client sends to the server. */
export interface ClientToServerEvents {
  'client:ping': (ack: (payload: { serverTime: string }) => void) => void;
  'message:send': (payload: SendMessagePayload, ack: (result: SendMessageResult) => void) => void;
  'message:edit': (payload: EditMessagePayload, ack: (result: MessageChangeResult) => void) => void;
  'message:delete': (
    payload: DeleteMessagePayload,
    ack: (result: MessageChangeResult) => void,
  ) => void;
  'message:react': (payload: ReactPayload, ack: (result: MessageChangeResult) => void) => void;
  'conversation:read': (payload: ReadPayload) => void;
  typing: (payload: TypingPayload) => void;
  /** Calls the other member of a direct conversation. */
  'call:invite': (payload: CallInvitePayload, ack: (result: CallInviteResult) => void) => void;
  /** Answers a call. The other tabs of the user stop ringing. */
  'call:accept': (payload: CallIdPayload, ack: (result: CallInviteResult) => void) => void;
  'call:decline': (payload: CallIdPayload) => void;
  /** Hangs up, or stops calling before an answer. */
  'call:end': (payload: CallIdPayload) => void;
  'call:signal': (payload: CallSignalPayload) => void;
  /** The presence of users who share a conversation with you. Other users are left out. */
  'presence:get': (userIds: string[], ack: (presence: Presence[]) => void) => void;
}

export const CLIENT_ID_MAX_LENGTH = 64;

/** A typing client sends `typing: true` again after this time, while the user still types. */
export const TYPING_REPEAT_MS = 3000;
/** A typing indicator disappears after this time without a new `typing: true`. */
export const TYPING_TIMEOUT_MS = 5000;
/** The most user ids in one presence:get request. */
export const PRESENCE_QUERY_MAX = 200;
