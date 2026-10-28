/** Another user as the chat shows them. It has no email, so that users cannot collect emails. */
import type { Attachment } from './media.js';

export interface UserSummary {
  id: string;
  displayName: string;
}

export type ConversationType = 'direct' | 'group';
export type MemberRole = 'owner' | 'admin' | 'member';
export type MessageType = 'text' | 'system';

export interface ConversationMember extends UserSummary {
  role: MemberRole;
  /** The newest message that this member has read. Null when the member has read no message. */
  lastReadId: string | null;
}

export interface LastMessagePreview {
  id: string;
  senderId: string;
  type: MessageType;
  /** The start of the text, at most MESSAGE_PREVIEW_LENGTH characters. */
  preview: string;
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  type: ConversationType;
  /** The group name. Null for a direct conversation. */
  name: string | null;
  members: ConversationMember[];
  lastMessage: LastMessagePreview | null;
  /** The time of the last message, or the creation time when there are no messages. */
  lastActivityAt: string;
  createdAt: string;
  /** The number of messages from other members after the lastReadId of the user who asks. */
  unreadCount: number;
}

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  type: MessageType;
  text: string;
  replyToId: string | null;
  /** The id that the sender's client gave the message, so that a resend does not make a duplicate. */
  clientId: string | null;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  attachments: Attachment[];
}

/** Whether a user is connected now, and when the user was last connected. */
export interface Presence {
  userId: string;
  online: boolean;
  /** Null when the user is online, or was never seen offline. */
  lastSeenAt: string | null;
}

export interface UserSearchResponse {
  users: UserSummary[];
}

export interface OpenDirectRequest {
  userId: string;
}

export interface ConversationResponse {
  conversation: ConversationSummary;
}

export interface ConversationListResponse {
  conversations: ConversationSummary[];
}

export interface MessagePage {
  /** Oldest first. */
  messages: Message[];
  /** Send this as `before` to get the older page. Null when there are no older messages. */
  nextCursor: string | null;
}

export const MESSAGE_MAX_LENGTH = 4000;
export const MESSAGE_PREVIEW_LENGTH = 100;
export const MESSAGE_PAGE_SIZE = 50;
export const USER_SEARCH_MIN_LENGTH = 2;
