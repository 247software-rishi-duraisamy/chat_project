/** Another user as the chat shows them. It has no email, so that users cannot collect emails. */
import { isAudioType, isImageType, isVideoType, type Attachment } from './media.js';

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

/** A short copy of the message that a reply answers, so that the reply can show it. */
export interface ReplyPreview {
  id: string;
  senderId: string;
  /** The same text as in the conversation list. "Message deleted" for a deleted message. */
  preview: string;
  deleted: boolean;
}

/** The emojis that a member can add to a message. */
export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

/** One emoji on a message, and the members who added it, in the order that they added it. */
export interface Reaction {
  emoji: ReactionEmoji;
  userIds: string[];
}

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  type: MessageType;
  text: string;
  replyToId: string | null;
  /** Null for a message that is not a reply. */
  replyTo: ReplyPreview | null;
  /** The id that the sender's client gave the message, so that a resend does not make a duplicate. */
  clientId: string | null;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  attachments: Attachment[];
  /** In the order of the first reaction with each emoji. Empty for a deleted message. */
  reactions: Reaction[];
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

/** The answer of GET /api/messages/search. */
export interface MessageSearchResponse {
  /** Newest first. */
  messages: Message[];
  /** Send this as `before` to get older results. Null when there are no more results. */
  nextCursor: string | null;
}

export const MESSAGE_MAX_LENGTH = 4000;
export const MESSAGE_PREVIEW_LENGTH = 100;
export const MESSAGE_PAGE_SIZE = 50;
export const USER_SEARCH_MIN_LENGTH = 2;
export const MESSAGE_SEARCH_MIN_LENGTH = 2;
export const MESSAGE_SEARCH_PAGE_SIZE = 20;

/** The preview of a deleted message. */
export const DELETED_MESSAGE_PREVIEW = 'Message deleted';

/**
 * The text for the conversation list. A message without text shows its first attachment.
 * The server and the client use it, so that both show the same preview.
 */
export function messagePreview(message: {
  text: string;
  deletedAt?: unknown;
  attachments: { contentType: string; fileName: string }[];
}): string {
  if (message.deletedAt) return DELETED_MESSAGE_PREVIEW;
  if (message.text) return message.text.slice(0, MESSAGE_PREVIEW_LENGTH);
  const first = message.attachments[0];
  if (!first) return '';
  if (isImageType(first.contentType)) return '📷 Photo';
  if (isVideoType(first.contentType)) return '🎬 Video';
  if (isAudioType(first.contentType)) return '🎤 Voice message';
  return `📎 ${first.fileName}`.slice(0, MESSAGE_PREVIEW_LENGTH);
}
