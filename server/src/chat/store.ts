import mongoose from 'mongoose';
import {
  MESSAGE_PREVIEW_LENGTH,
  type ConversationSummary,
  type Message,
  type MessagePage,
  type UserSummary,
} from '@letschat/shared';
import { UserModel } from '../auth/mongoStore.js';
import {
  ConversationModel,
  MessageModel,
  type ConversationDoc,
  type MessageDoc,
} from './models.js';

export class InvalidReplyError extends Error {
  constructor() {
    super('The reply must be to a message in the same conversation');
  }
}

export interface NewMessage {
  conversationId: string;
  senderId: string;
  text: string;
  clientId?: string;
  replyToId?: string;
}

const DUPLICATE_KEY = 11000;
const USER_SEARCH_LIMIT = 20;
const CONVERSATION_LIST_LIMIT = 100;
const DELETED_USER = 'Deleted user';

const isObjectId = (id: string) => mongoose.isObjectIdOrHexString(id);
const isDuplicateKey = (err: unknown) => (err as { code?: number }).code === DUPLICATE_KEY;
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function toMessage(doc: MessageDoc): Message {
  return {
    id: doc._id.toString(),
    conversationId: doc.conversationId.toString(),
    senderId: doc.senderId.toString(),
    type: doc.type,
    text: doc.text,
    replyToId: doc.replyToId?.toString() ?? null,
    clientId: doc.clientId ?? null,
    editedAt: doc.editedAt?.toISOString() ?? null,
    deletedAt: doc.deletedAt?.toISOString() ?? null,
    createdAt: doc.createdAt.toISOString(),
  };
}

/** Converts conversations to summaries, with one user query for all members. */
async function toSummaries(docs: ConversationDoc[]): Promise<ConversationSummary[]> {
  const memberIds = [...new Set(docs.flatMap((d) => d.members.map((m) => m.userId.toString())))];
  const users = await UserModel.find({ _id: { $in: memberIds } }, { displayName: 1 }).lean();
  const names = new Map(users.map((u) => [u._id.toString(), u.displayName]));

  return docs.map((doc) => ({
    id: doc._id.toString(),
    type: doc.type,
    name: doc.name ?? null,
    members: doc.members.map((m) => ({
      id: m.userId.toString(),
      displayName: names.get(m.userId.toString()) ?? DELETED_USER,
      role: m.role,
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
  }));
}

async function toSummary(doc: ConversationDoc): Promise<ConversationSummary> {
  const [summary] = await toSummaries([doc]);
  return summary!;
}

/** A filter that finds the conversation only when the user is a member. */
const memberFilter = (conversationId: string, userId: string) => ({
  _id: conversationId,
  'members.userId': userId,
});

export function createChatStore() {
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
          conversation: await toSummary(result.value!),
          created: !result.lastErrorObject?.updatedExisting,
        };
      } catch (err) {
        // Two parallel upserts: the unique index rejects the second one, so read the conversation that won.
        if (!isDuplicateKey(err)) throw err;
        const existing = await ConversationModel.findOne({ directKey }).lean<ConversationDoc>();
        return { conversation: await toSummary(existing!), created: false };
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
      return doc ? toSummary(doc) : null;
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
      return toSummaries(docs);
    },

    /**
     * Stores a message and makes it the last message of the conversation.
     * Returns null when the sender is not a member. Returns the existing message for a repeated clientId.
     */
    async createMessage(input: NewMessage): Promise<Message | null> {
      const { conversationId, senderId, text, clientId, replyToId } = input;
      if (!isObjectId(conversationId) || !isObjectId(senderId)) return null;
      if (!(await ConversationModel.exists(memberFilter(conversationId, senderId)))) return null;

      const findRepeat = () =>
        clientId
          ? MessageModel.findOne({ conversationId, senderId, clientId }).lean<MessageDoc>()
          : Promise.resolve(null);

      const repeat = await findRepeat();
      if (repeat) return toMessage(repeat);

      if (replyToId !== undefined) {
        const valid =
          isObjectId(replyToId) && (await MessageModel.exists({ _id: replyToId, conversationId }));
        if (!valid) throw new InvalidReplyError();
      }

      let message: MessageDoc;
      try {
        const doc = await MessageModel.create({
          conversationId,
          senderId,
          text,
          clientId: clientId ?? null,
          replyToId: replyToId ?? null,
        });
        message = doc.toObject() as MessageDoc;
      } catch (err) {
        // The same clientId arrived twice at the same time.
        const existing = isDuplicateKey(err) ? await findRepeat() : null;
        if (!existing) throw err;
        return toMessage(existing);
      }

      // The condition stops a slower, older message from replacing a newer last message.
      await ConversationModel.updateOne(
        { _id: conversationId, lastActivityAt: { $lte: message.createdAt } },
        {
          $set: {
            lastActivityAt: message.createdAt,
            lastMessage: {
              messageId: message._id,
              senderId: message.senderId,
              type: message.type,
              preview: message.text.slice(0, MESSAGE_PREVIEW_LENGTH),
              createdAt: message.createdAt,
            },
          },
        },
      );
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
      const messages = docs.slice(0, page.limit).reverse().map(toMessage);
      return { messages, nextCursor: hasMore ? messages[0]!.id : null };
    },
  };
}

export type ChatStore = ReturnType<typeof createChatStore>;
