import mongoose from 'mongoose';
import {
  GROUP_MAX_MEMBERS,
  canChangeRoles,
  canEditGroup,
  canRemoveMember,
  type ConversationSummary,
  type MemberRole,
  type Message,
} from '@letschat/shared';
import { UserModel } from '../auth/mongoStore.js';
import { ConversationModel, type ConversationDoc } from './models.js';
import type { ChatStore } from './store.js';

export type GroupErrorCode = 'NOT_FOUND' | 'NOT_A_GROUP' | 'FORBIDDEN' | 'INVALID' | 'FULL';

/** A refused group change. The routes map the code to an HTTP status. */
export class GroupError extends Error {
  override name = 'GroupError';
  constructor(
    readonly code: GroupErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** The result of a group change, with the users who must get the live updates. */
export interface GroupChange {
  /** The group as the actor sees it. Null when the actor left. */
  conversation: ConversationSummary | null;
  /** The system message that describes the change. */
  message: Message;
  /** The members after the change. */
  memberIds: string[];
  /** The users who are not members any more. */
  removedIds: string[];
}

type Member = ConversationDoc['members'][number];

const isObjectId = (id: string) => mongoose.isObjectIdOrHexString(id);

/** "Bob", "Bob and Carol", "Bob, Carol and Dave" */
function nameList(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

async function displayNames(userIds: string[]): Promise<Map<string, string>> {
  const users = await UserModel.find({ _id: { $in: userIds } }, { displayName: 1 }).lean();
  return new Map(users.map((u) => [u._id.toString(), u.displayName]));
}

/**
 * Creates and changes group conversations. Each change checks the role of the actor,
 * and writes a system message that describes it.
 * @param chat The chat store, for summaries and system messages.
 */
export function createGroupService(chat: ChatStore) {
  /** Loads a group of which the actor is a member. */
  async function loadGroup(conversationId: string, actorId: string) {
    const doc =
      isObjectId(conversationId) && isObjectId(actorId)
        ? await ConversationModel.findOne({
            _id: conversationId,
            'members.userId': actorId,
          }).lean<ConversationDoc>()
        : null;
    // A conversation of other users is "not found", so that nobody can find out which groups exist.
    if (!doc) throw new GroupError('NOT_FOUND', 'Conversation not found');
    if (doc.type !== 'group') throw new GroupError('NOT_A_GROUP', 'This is not a group');
    const members = doc.members;
    const roleOf = (userId: string) => members.find((m) => m.userId.toString() === userId)?.role;
    return { doc, members, actorRole: roleOf(actorId)!, roleOf };
  }

  async function finish(
    conversationId: string,
    actorId: string,
    text: string,
    removedIds: string[] = [],
  ): Promise<GroupChange> {
    const message = await chat.createSystemMessage(conversationId, actorId, text);
    const [conversation, memberIds] = await Promise.all([
      chat.getConversation(conversationId, actorId),
      chat.memberIds(conversationId),
    ]);
    return { conversation, message, memberIds, removedIds };
  }

  /** Checks that the users exist, so that a group never has a member without an account. */
  async function requireUsers(userIds: string[]): Promise<void> {
    const valid = userIds.every(isObjectId);
    if (!valid || (await UserModel.countDocuments({ _id: { $in: userIds } })) !== userIds.length) {
      throw new GroupError('INVALID', 'Unknown user');
    }
  }

  return {
    /** Creates a group. The actor becomes the owner, the other users become members. */
    async createGroup(
      actorId: string,
      input: { name: string; memberIds: string[] },
    ): Promise<GroupChange> {
      const name = input.name.trim();
      const others = [...new Set(input.memberIds)].filter((id) => id !== actorId);
      if (!name) throw new GroupError('INVALID', 'Enter a group name');
      if (others.length === 0) throw new GroupError('INVALID', 'Add at least one other person');
      if (others.length + 1 > GROUP_MAX_MEMBERS) {
        throw new GroupError('FULL', `A group can have at most ${GROUP_MAX_MEMBERS} members`);
      }
      await requireUsers([actorId, ...others]);

      const doc = await ConversationModel.create({
        type: 'group',
        name,
        createdBy: actorId,
        members: [
          { userId: actorId, role: 'owner' },
          ...others.map((userId) => ({ userId, role: 'member' })),
        ],
      });
      const names = await displayNames([actorId]);
      return finish(
        doc._id.toString(),
        actorId,
        `${names.get(actorId)} created the group "${name}"`,
      );
    },

    async rename(conversationId: string, actorId: string, newName: string): Promise<GroupChange> {
      const name = newName.trim();
      const { actorRole } = await loadGroup(conversationId, actorId);
      if (!canEditGroup(actorRole)) throw new GroupError('FORBIDDEN', 'Only admins can rename');
      if (!name) throw new GroupError('INVALID', 'Enter a group name');

      await ConversationModel.updateOne({ _id: conversationId }, { $set: { name } });
      const names = await displayNames([actorId]);
      return finish(
        conversationId,
        actorId,
        `${names.get(actorId)} renamed the group to "${name}"`,
      );
    },

    /** Adds users who are not members yet. Users who are members already are ignored. */
    async addMembers(
      conversationId: string,
      actorId: string,
      userIds: string[],
    ): Promise<GroupChange> {
      const { members, actorRole, roleOf } = await loadGroup(conversationId, actorId);
      if (!canEditGroup(actorRole))
        throw new GroupError('FORBIDDEN', 'Only admins can add members');
      const added = [...new Set(userIds)].filter((id) => !roleOf(id));
      if (added.length === 0) throw new GroupError('INVALID', 'These people are members already');
      if (members.length + added.length > GROUP_MAX_MEMBERS) {
        throw new GroupError('FULL', `A group can have at most ${GROUP_MAX_MEMBERS} members`);
      }
      await requireUsers(added);

      // The condition stops a parallel request from adding the same user twice.
      const result = await ConversationModel.updateOne(
        { _id: conversationId, 'members.userId': { $nin: added } },
        { $push: { members: { $each: added.map((userId) => ({ userId, role: 'member' })) } } },
      );
      if (result.modifiedCount === 0) {
        throw new GroupError('INVALID', 'These people are members already');
      }
      const names = await displayNames([actorId, ...added]);
      const text = `${names.get(actorId)} added ${nameList(added.map((id) => names.get(id)!))}`;
      return finish(conversationId, actorId, text);
    },

    /**
     * Removes a member. When the actor removes themselves, the actor leaves the group.
     * When the owner leaves, the oldest admin becomes the owner, or else the oldest member.
     */
    async removeMember(
      conversationId: string,
      actorId: string,
      userId: string,
    ): Promise<GroupChange> {
      const { members, actorRole, roleOf } = await loadGroup(conversationId, actorId);
      const targetRole = roleOf(userId);
      if (!targetRole) throw new GroupError('NOT_FOUND', 'This person is not a member');
      const leaving = userId === actorId;
      if (!leaving && !canRemoveMember(actorRole, targetRole)) {
        throw new GroupError('FORBIDDEN', 'You cannot remove this member');
      }

      await ConversationModel.updateOne(
        { _id: conversationId },
        { $pull: { members: { userId: new mongoose.Types.ObjectId(userId) } } },
      );
      if (targetRole === 'owner') {
        const remaining = members.filter((m) => m.userId.toString() !== userId);
        const byAge = (a: Member, b: Member) => a.joinedAt.getTime() - b.joinedAt.getTime();
        const heir =
          remaining.filter((m) => m.role === 'admin').sort(byAge)[0] ?? remaining.sort(byAge)[0];
        if (heir) {
          await ConversationModel.updateOne(
            { _id: conversationId, 'members.userId': heir.userId },
            { $set: { 'members.$.role': 'owner' } },
          );
        }
      }

      const names = await displayNames([actorId, userId]);
      const text = leaving
        ? `${names.get(userId)} left`
        : `${names.get(actorId)} removed ${names.get(userId)}`;
      return finish(conversationId, actorId, text, [userId]);
    },

    /** Gives or takes the admin role. Only the owner can do it, and the owner role does not change. */
    async setRole(
      conversationId: string,
      actorId: string,
      userId: string,
      role: Exclude<MemberRole, 'owner'>,
    ): Promise<GroupChange> {
      const { actorRole, roleOf } = await loadGroup(conversationId, actorId);
      const targetRole = roleOf(userId);
      if (!targetRole) throw new GroupError('NOT_FOUND', 'This person is not a member');
      if (!canChangeRoles(actorRole) || targetRole === 'owner') {
        throw new GroupError('FORBIDDEN', 'You cannot change this role');
      }
      if (targetRole === role) throw new GroupError('INVALID', `This person is ${role} already`);

      await ConversationModel.updateOne(
        { _id: conversationId, 'members.userId': userId },
        { $set: { 'members.$.role': role } },
      );
      const names = await displayNames([actorId, userId]);
      const text =
        role === 'admin'
          ? `${names.get(actorId)} made ${names.get(userId)} an admin`
          : `${names.get(actorId)} removed ${names.get(userId)} as admin`;
      return finish(conversationId, actorId, text);
    },
  };
}

export type GroupService = ReturnType<typeof createGroupService>;
