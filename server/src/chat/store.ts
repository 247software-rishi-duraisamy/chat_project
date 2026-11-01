import mongoose from 'mongoose';
import {
  messagePreview,
  REACTION_EMOJIS,
  type ConversationSummary,
  type Reaction,
  type ReactionEmoji,
  type Message,
  type ReplyPreview,
  type MessagePage,
  type MessageSearchResponse,
  type UserSummary,
} from '@letschat/shared';
import { UserModel } from '../auth/mongoStore.js';
import { AttachmentError, type MediaService } from '../media/service.js';
import {
  ConversationModel,
  MessageModel,
  type ConversationDoc,
  type MessageDoc,
} from './models.js';

export class InvalidReplyError extends Error {
  constructor() {
    super('The reply must be to a message in the same conversation that is not deleted');
  }
}

/** A refused edit or delete. NOT_FOUND also hides the messages of other users. */
export class MessageChangeError extends Error {
  override name = 'MessageChangeError';
  constructor(
    readonly code: 'NOT_FOUND' | 'INVALID',
    message: string,
  ) {
    super(message);
  }
}

export interface NewMessage {
  conversationId: string;
  senderId: string;
  text: string;
  clientId?: string;
  replyToId?: string;
  attachmentIds?: string[];
}

const DUPLICATE_KEY = 11000;
const USER_SEARCH_LIMIT = 20;
const CONVERSATION_LIST_LIMIT = 100;
const DELETED_USER = 'Deleted user';

const isObjectId = (id: string) => mongoose.isObjectIdOrHexString(id);
const isDuplicateKey = (err: unknown) => (err as { code?: number }).code === DUPLICATE_KEY;
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Groups the stored reactions by emoji, in the order of the first reaction with each emoji. */
function toReactions(stored: MessageDoc['reactions'] | undefined): Reaction[] {
  const groups = new Map<string, string[]>();
  for (const r of stored ?? []) {
    const userIds = groups.get(r.emoji) ?? [];
    userIds.push(r.userId.toString());
    groups.set(r.emoji, userIds);
  }
  return [...groups].map(([emoji, userIds]) => ({ emoji: emoji as ReactionEmoji, userIds }));
}

function toMessage(doc: MessageDoc, replyTo: ReplyPreview | null = null): Message {
  return {
    id: doc._id.toString(),
    conversationId: doc.conversationId.toString(),
    senderId: doc.senderId.toString(),
    type: doc.type,
    text: doc.text,
    replyToId: doc.replyToId?.toString() ?? null,
    replyTo,
    clientId: doc.clientId ?? null,
    editedAt: doc.editedAt?.toISOString() ?? null,
    deletedAt: doc.deletedAt?.toISOString() ?? null,
    createdAt: doc.createdAt.toISOString(),
    attachments: (doc.attachments ?? []).map((a) => ({
      id: a.attachmentId.toString(),
      fileName: a.fileName,
      contentType: a.contentType,
      size: a.size,
      width: a.width ?? null,
      height: a.height ?? null,
      durationMs: a.durationMs ?? null,
    })),
    reactions: toReactions(doc.reactions),
  };
}

/**
 * Counts the unread messages of the viewer in each conversation, with one query for all conversations.
 * @returns The count for each conversation id. A conversation without unread messages is not in the map.
 */
async function unreadCounts(
  docs: ConversationDoc[],
  viewerId: string,
): Promise<Map<string, number>> {
  const branches = docs.flatMap((doc) => {
    const lastRead = doc.members.find((m) => m.userId.toString() === viewerId)?.lastReadId ?? null;
    const last = doc.lastMessage;
    // Nothing is newer than the last read message, so this conversation needs no count.
    if (!last || (lastRead && last.messageId.toString() <= lastRead.toString())) return [];
    return [
      lastRead ? { conversationId: doc._id, _id: { $gt: lastRead } } : { conversationId: doc._id },
    ];
  });
  if (branches.length === 0) return new Map();

  const rows = await MessageModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
    {
      $match: {
        $or: branches,
        // System messages, for example "Alice added Bob", and deleted messages are never unread.
        type: 'text',
        deletedAt: null,
        senderId: { $ne: new mongoose.Types.ObjectId(viewerId) },
      },
    },
    { $group: { _id: '$conversationId', count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [r._id.toString(), r.count]));
}

/**
 * Converts messages for the clients, with one query for the originals of all replies.
 * The preview shows the original as it is now: an edit or a delete changes it.
 */
async function toMessages(docs: MessageDoc[]): Promise<Message[]> {
  const ids = [...new Set(docs.flatMap((d) => (d.replyToId ? [d.replyToId.toString()] : [])))];
  const originals =
    ids.length > 0
      ? await MessageModel.find(
          { _id: { $in: ids } },
          { senderId: 1, text: 1, attachments: 1, deletedAt: 1 },
        ).lean<MessageDoc[]>()
      : [];
  const previews = new Map(
    originals.map((o): [string, ReplyPreview] => [
      o._id.toString(),
      {
        id: o._id.toString(),
        senderId: o.senderId.toString(),
        preview: messagePreview(o),
        deleted: Boolean(o.deletedAt),
      },
    ]),
  );
  return docs.map((d) =>
    toMessage(d, (d.replyToId && previews.get(d.replyToId.toString())) || null),
  );
}

const toFullMessage = async (doc: MessageDoc) => (await toMessages([doc]))[0]!;

/** Converts conversations to summaries for the viewer, with one user query for all members. */
async function toSummaries(
  docs: ConversationDoc[],
  viewerId: string,
): Promise<ConversationSummary[]> {
  const memberIds = [...new Set(docs.flatMap((d) => d.members.map((m) => m.userId.toString())))];
  const [users, unread] = await Promise.all([
    UserModel.find({ _id: { $in: memberIds } }, { displayName: 1 }).lean(),
    unreadCounts(docs, viewerId),
  ]);
  const names = new Map(users.map((u) => [u._id.toString(), u.displayName]));

  return docs.map((doc) => ({
    id: doc._id.toString(),
    type: doc.type,
    name: doc.name ?? null,
    members: doc.members.map((m) => ({
      id: m.userId.toString(),
      displayName: names.get(m.userId.toString()) ?? DELETED_USER,
      role: m.role,
      lastReadId: m.lastReadId?.toString() ?? null,
    })),
    lastMessage: doc.lastMessage
      ? {
          id: doc.lastMessage.messageId.toString(),
          senderId: doc.lastMessage.senderId.toString(),
          type: doc.lastMessage.type,
          preview: doc.lastMessage.preview,
          createdAt: doc.lastMessage.createdAt.toISOString(),
        }
      : null,
    lastActivityAt: doc.lastActivityAt.toISOString(),
    createdAt: doc.createdAt.toISOString(),
    unreadCount: unread.get(doc._id.toString()) ?? 0,
  }));
}

async function toSummary(doc: ConversationDoc, viewerId: string): Promise<ConversationSummary> {
  const [summary] = await toSummaries([doc], viewerId);
  return summary!;
}

/** Makes the message the last message of its conversation, unless a newer message is already there. */
async function recordLastMessage(message: MessageDoc): Promise<void> {
  await ConversationModel.updateOne(
    { _id: message.conversationId, lastActivityAt: { $lte: message.createdAt } },
    {
      $set: {
        lastActivityAt: message.createdAt,
        lastMessage: {
          messageId: message._id,
          senderId: message.senderId,
          type: message.type,
          preview: messagePreview(message),
          createdAt: message.createdAt,
        },
      },
    },
  );
}

/** Shows the new text of the message in the conversation list, when it is the last message. */
async function updateLastPreview(message: MessageDoc): Promise<void> {
  await ConversationModel.updateOne(
    { _id: message.conversationId, 'lastMessage.messageId': message._id },
    { $set: { 'lastMessage.preview': messagePreview(message) } },
  );
}

/** A filter that finds the conversation only when the user is a member. */
const memberFilter = (conversationId: string, userId: string) => ({
  _id: conversationId,
  'members.userId': userId,
});

/**
 * @param deps.media Needed for messages with attachments. Without it, such messages are refused.
 */
export function createChatStore(deps: { media?: MediaService } = {}) {
  const { media } = deps;

  /**
   * An own text message that is not deleted, while the user is still a member.
   * @throws MessageChangeError NOT_FOUND for all other messages.
   */
  async function changeableMessage(messageId: string, userId: string) {
    const notFound = new MessageChangeError('NOT_FOUND', 'Message not found');
    if (!isObjectId(messageId) || !isObjectId(userId)) throw notFound;
    const filter = { _id: messageId, senderId: userId, type: 'text' as const, deletedAt: null };
    const doc = await MessageModel.findOne(filter).lean<MessageDoc>();
    if (!doc) throw notFound;
    const member = await ConversationModel.exists(
      memberFilter(doc.conversationId.toString(), userId),
    );
    if (!member) throw notFound;
    /** Applies the change only while the message is still changeable, for example not deleted in parallel. */
    const update = async (change: mongoose.UpdateQuery<MessageDoc>) => {
      const updated = await MessageModel.findOneAndUpdate(filter, change, {
        returnDocument: 'after',
      }).lean<MessageDoc>();
      if (!updated) throw notFound;
      await updateLastPreview(updated);
      return updated;
    };
    return { doc, update };
  }

  return {
    /** Finds users by the start of the display name or by the exact email. */
    async searchUsers(query: string, excludeUserId: string): Promise<UserSummary[]> {
      const text = query.trim();
      const filter: mongoose.QueryFilter<unknown> = {
        $or: [
          { displayName: { $regex: `^${escapeRegex(text)}`, $options: 'i' } },
          { email: text.toLowerCase() },
        ],
      };
      if (isObjectId(excludeUserId)) filter._id = { $ne: excludeUserId };

      const users = await UserModel.find(filter, { displayName: 1 })
        .sort({ displayName: 1 })
        .limit(USER_SEARCH_LIMIT)
        .lean();
      return users.map((u) => ({ id: u._id.toString(), displayName: u.displayName }));
    },

    /** Gets or creates the direct conversation of two users. Returns null when the other user does not exist. */
    async openDirect(
      userId: string,
      otherUserId: string,
    ): Promise<{ conversation: ConversationSummary; created: boolean } | null> {
      if (!isObjectId(userId) || !isObjectId(otherUserId) || userId === otherUserId) return null;
      if (!(await UserModel.exists({ _id: otherUserId }))) return null;

      const directKey = [userId, otherUserId].sort().join(':');
      try {
        const result = await ConversationModel.findOneAndUpdate(
          { directKey },
          {
            $setOnInsert: {
              type: 'direct',
              directKey,
              createdBy: userId,
              members: [userId, otherUserId].map((id) => ({ userId: id, role: 'member' })),
            },
          },
          { upsert: true, returnDocument: 'after', includeResultMetadata: true },
        ).lean<mongoose.mongo.ModifyResult<ConversationDoc>>();
        return {
          conversation: await toSummary(result.value!, userId),
          created: !result.lastErrorObject?.updatedExisting,
        };
      } catch (err) {
        // Two parallel upserts: the unique index rejects the second one, so read the conversation that won.
        if (!isDuplicateKey(err)) throw err;
        const existing = await ConversationModel.findOne({ directKey }).lean<ConversationDoc>();
        return { conversation: await toSummary(existing!, userId), created: false };
      }
    },

    async getConversation(
      conversationId: string,
      userId: string,
    ): Promise<ConversationSummary | null> {
      if (!isObjectId(conversationId) || !isObjectId(userId)) return null;
      const doc = await ConversationModel.findOne(
        memberFilter(conversationId, userId),
      ).lean<ConversationDoc>();
      return doc ? toSummary(doc, userId) : null;
    },

    /** The user ids of all members, for the delivery of new messages. */
    async memberIds(conversationId: string): Promise<string[]> {
      if (!isObjectId(conversationId)) return [];
      const doc = await ConversationModel.findById(conversationId, {
        'members.userId': 1,
      }).lean<Pick<ConversationDoc, 'members'>>();
      return doc?.members.map((m) => m.userId.toString()) ?? [];
    },

    /** The conversations of the user, with the newest activity first. */
    async listConversations(userId: string): Promise<ConversationSummary[]> {
      if (!isObjectId(userId)) return [];
      const docs = await ConversationModel.find({ 'members.userId': userId })
        .sort({ lastActivityAt: -1, _id: -1 })
        .limit(CONVERSATION_LIST_LIMIT)
        .lean<ConversationDoc[]>();
      return toSummaries(docs, userId);
    },

    /**
     * Stores a message and makes it the last message of the conversation.
     * Returns null when the sender is not a member. Returns the existing message for a repeated clientId.
     */
    async createMessage(input: NewMessage): Promise<Message | null> {
      const { conversationId, senderId, text, clientId, replyToId } = input;
      const attachmentIds = input.attachmentIds ?? [];
      if (!isObjectId(conversationId) || !isObjectId(senderId)) return null;
      if (!(await ConversationModel.exists(memberFilter(conversationId, senderId)))) return null;

      const findRepeat = () =>
        clientId
          ? MessageModel.findOne({ conversationId, senderId, clientId }).lean<MessageDoc>()
          : Promise.resolve(null);

      const repeat = await findRepeat();
      if (repeat) return toFullMessage(repeat);

      if (replyToId !== undefined) {
        const valid =
          isObjectId(replyToId) &&
          (await MessageModel.exists({
            _id: replyToId,
            conversationId,
            type: 'text',
            deletedAt: null,
          }));
        if (!valid) throw new InvalidReplyError();
      }

      if (!text.trim() && attachmentIds.length === 0) {
        throw new AttachmentError('INVALID', 'A message needs text or an attachment');
      }
      if (attachmentIds.length > 0 && !media) {
        throw new AttachmentError('INVALID', 'Attachments are not available');
      }

      // The id exists before the message, so that the attachments can point to it.
      const _id = new mongoose.Types.ObjectId();
      const attachments = media
        ? await media.claim(attachmentIds, {
            userId: senderId,
            conversationId,
            messageId: _id.toString(),
          })
        : [];

      let message: MessageDoc;
      try {
        const doc = await MessageModel.create({
          _id,
          conversationId,
          senderId,
          text,
          attachments: attachments.map(({ id, ...a }) => ({ attachmentId: id, ...a })),
          clientId: clientId ?? null,
          replyToId: replyToId ?? null,
        });
        message = doc.toObject() as MessageDoc;
      } catch (err) {
        if (attachments.length > 0) await media!.release(_id.toString());
        // The same clientId arrived twice at the same time.
        const existing = isDuplicateKey(err) ? await findRepeat() : null;
        if (!existing) throw err;
        return toFullMessage(existing);
      }

      await Promise.all([
        recordLastMessage(message),
        // A sender has read the conversation up to the own new message.
        ConversationModel.updateOne(memberFilter(conversationId, senderId), {
          $max: { 'members.$.lastReadId': message._id },
        }),
      ]);
      return toFullMessage(message);
    },

    /**
     * Changes the text of an own message. The same text changes nothing.
     * @returns The message for all members.
     * @throws MessageChangeError NOT_FOUND for a message that the user cannot change, INVALID for
     * empty text in a message without attachments.
     */
    async editMessage(messageId: string, userId: string, text: string): Promise<Message> {
      const { doc, update } = await changeableMessage(messageId, userId);
      const trimmed = text.trim();
      if (!trimmed && doc.attachments.length === 0) {
        throw new MessageChangeError('INVALID', 'A message needs text or an attachment');
      }
      if (trimmed === doc.text) return toFullMessage(doc);
      return toFullMessage(await update({ $set: { text: trimmed, editedAt: new Date() } }));
    },

    /**
     * Deletes an own message for all members: the message stays as "deleted", without text and files.
     * @returns The deleted message for all members.
     * @throws MessageChangeError NOT_FOUND for a message that the user cannot delete.
     */
    async deleteMessage(messageId: string, userId: string): Promise<Message> {
      const { doc, update } = await changeableMessage(messageId, userId);
      const deleted = await update({
        $set: { text: '', attachments: [], reactions: [], deletedAt: new Date() },
      });
      if (doc.attachments.length > 0 && media) {
        try {
          await media.discard(messageId);
        } catch (err) {
          // The message is deleted already. Only the stored files stay behind.
          console.warn(`[chat] could not delete the files of message ${messageId}:`, err);
        }
      }
      return toFullMessage(deleted);
    },

    /**
     * Adds or removes the reaction of a member. A repeated add or remove changes nothing.
     * Any member can react to a text message that is not deleted.
     * @param on True adds the reaction, false removes it.
     * @returns The message for all members.
     * @throws MessageChangeError INVALID for an emoji that is not in REACTION_EMOJIS, NOT_FOUND
     * for a message that the user cannot see or that is deleted.
     */
    async reactToMessage(
      messageId: string,
      userId: string,
      emoji: ReactionEmoji,
      on: boolean,
    ): Promise<Message> {
      if (!REACTION_EMOJIS.includes(emoji)) {
        throw new MessageChangeError('INVALID', 'Invalid reaction');
      }
      const notFound = new MessageChangeError('NOT_FOUND', 'Message not found');
      if (!isObjectId(messageId) || !isObjectId(userId)) throw notFound;
      const filter = { _id: messageId, type: 'text' as const, deletedAt: null };
      const doc = await MessageModel.findOne(filter, { conversationId: 1 }).lean<MessageDoc>();
      if (!doc) throw notFound;
      if (!(await ConversationModel.exists(memberFilter(doc.conversationId.toString(), userId)))) {
        throw notFound;
      }

      const reaction = { userId: new mongoose.Types.ObjectId(userId), emoji };
      // The filter on $push makes a parallel repeat add nothing.
      const updated = on
        ? await MessageModel.findOneAndUpdate(
            { ...filter, reactions: { $not: { $elemMatch: reaction } } },
            { $push: { reactions: reaction } },
            { returnDocument: 'after' },
          ).lean<MessageDoc>()
        : await MessageModel.findOneAndUpdate(
            filter,
            { $pull: { reactions: reaction } },
            { returnDocument: 'after' },
          ).lean<MessageDoc>();
      // No match: the reaction exists already, or the message was deleted in parallel.
      const current = updated ?? (await MessageModel.findOne(filter).lean<MessageDoc>());
      if (!current) throw notFound;
      return toFullMessage(current);
    },

    /**
     * Stores a system message, for example "Alice added Bob", and makes it the last message.
     * The caller checks the membership of the actor.
     */
    async createSystemMessage(
      conversationId: string,
      actorId: string,
      text: string,
    ): Promise<Message> {
      const doc = await MessageModel.create({
        conversationId,
        senderId: actorId,
        type: 'system',
        text,
      });
      const message = doc.toObject() as MessageDoc;
      await recordLastMessage(message);
      return toMessage(message);
    },

    /** A page of messages before the cursor, oldest first. Returns null when the user is not a member. */
    async listMessages(
      conversationId: string,
      userId: string,
      page: { limit: number; before?: string },
    ): Promise<MessagePage | null> {
      if (!isObjectId(conversationId) || !isObjectId(userId)) return null;
      if (!(await ConversationModel.exists(memberFilter(conversationId, userId)))) return null;

      const filter: mongoose.QueryFilter<unknown> = { conversationId };
      if (page.before) filter._id = { $lt: page.before };

      // One more than the limit shows if older messages exist.
      const docs = await MessageModel.find(filter)
        .sort({ _id: -1 })
        .limit(page.limit + 1)
        .lean<MessageDoc[]>();
      const hasMore = docs.length > page.limit;
      const messages = await toMessages(docs.slice(0, page.limit).reverse());
      return { messages, nextCursor: hasMore ? messages[0]!.id : null };
    },

    /**
     * Finds text messages and attachment names that contain the query, in all conversations of the
     * user. The query is plain text, with any letter case. Deleted and system messages are left out.
     * @param page.before The nextCursor of the previous page.
     * @returns The newest matches first.
     */
    async searchMessages(
      userId: string,
      query: string,
      page: { limit: number; before?: string },
    ): Promise<MessageSearchResponse> {
      const text = query.trim();
      if (!isObjectId(userId) || !text) return { messages: [], nextCursor: null };
      const conversationIds = await ConversationModel.distinct('_id', { 'members.userId': userId });
      if (conversationIds.length === 0) return { messages: [], nextCursor: null };

      const pattern = { $regex: escapeRegex(text), $options: 'i' };
      const filter: mongoose.QueryFilter<unknown> = {
        conversationId: { $in: conversationIds },
        type: 'text',
        deletedAt: null,
        $or: [{ text: pattern }, { 'attachments.fileName': pattern }],
      };
      if (page.before) filter._id = { $lt: page.before };

      // One more than the limit shows if more results exist.
      const docs = await MessageModel.find(filter)
        .sort({ _id: -1 })
        .limit(page.limit + 1)
        .lean<MessageDoc[]>();
      const hasMore = docs.length > page.limit;
      const messages = await toMessages(docs.slice(0, page.limit));
      return { messages, nextCursor: hasMore ? messages.at(-1)!.id : null };
    },

    /**
     * Moves the read position of the user forward to the message. It never moves back.
     * @returns The stored read position, and whether it changed. Null when the user is not a member,
     * or the message is not in the conversation.
     */
    async markRead(
      conversationId: string,
      userId: string,
      messageId: string,
    ): Promise<{ lastReadId: string; changed: boolean } | null> {
      if (![conversationId, userId, messageId].every(isObjectId)) return null;
      if (!(await MessageModel.exists({ _id: messageId, conversationId }))) return null;

      const readId = new mongoose.Types.ObjectId(messageId);
      const before = await ConversationModel.findOneAndUpdate(
        memberFilter(conversationId, userId),
        { $max: { 'members.$.lastReadId': readId } },
        {
          returnDocument: 'before',
          projection: { members: { $elemMatch: { userId: new mongoose.Types.ObjectId(userId) } } },
        },
      ).lean<Pick<ConversationDoc, 'members'>>();
      if (!before) return null;

      const previous = before.members[0]?.lastReadId?.toString() ?? null;
      const changed = previous === null || readId.toString() > previous;
      return { lastReadId: changed ? readId.toString() : previous, changed };
    },

    /** The ids of the users who share at least one conversation with the user. */
    async contactIds(userId: string): Promise<string[]> {
      if (!isObjectId(userId)) return [];
      const ids = await ConversationModel.distinct('members.userId', { 'members.userId': userId });
      return ids.map(String).filter((id) => id !== userId);
    },

    /** @returns The last seen time of each user as an ISO string, or null when it is not known. */
    async lastSeen(userIds: string[]): Promise<Map<string, string | null>> {
      const valid = userIds.filter(isObjectId);
      const seen = new Map<string, string | null>(valid.map((id) => [id, null]));
      if (valid.length === 0) return seen;
      const docs = await UserModel.find({ _id: { $in: valid } }, { lastSeenAt: 1 }).lean();
      for (const doc of docs) seen.set(doc._id.toString(), doc.lastSeenAt?.toISOString() ?? null);
      return seen;
    },

    async setLastSeen(userId: string, at: Date): Promise<void> {
      if (!isObjectId(userId)) return;
      await UserModel.updateOne({ _id: userId }, { $set: { lastSeenAt: at } });
    },
  };
}

export type ChatStore = ReturnType<typeof createChatStore>;
