import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { GROUP_MAX_MEMBERS, canChangeRoles, canEditGroup, canRemoveMember } from '@letschat/shared';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { GroupError, createGroupService } from '../src/chat/groups.js';
import { createChatStore } from '../src/chat/store.js';
import { useTestDatabase } from './support/mongo.js';

describe('group permissions', () => {
  it('lets owners and admins edit, and only the owner change roles', () => {
    expect([canEditGroup('owner'), canEditGroup('admin'), canEditGroup('member')]).toEqual([
      true,
      true,
      false,
    ]);
    expect([canChangeRoles('owner'), canChangeRoles('admin')]).toEqual([true, false]);
  });

  it('lets the owner remove anyone else, and an admin remove normal members only', () => {
    expect(canRemoveMember('owner', 'admin')).toBe(true);
    expect(canRemoveMember('owner', 'owner')).toBe(false);
    expect(canRemoveMember('admin', 'member')).toBe(true);
    expect(canRemoveMember('admin', 'admin')).toBe(false);
    expect(canRemoveMember('member', 'member')).toBe(false);
  });
});

describe('group service', () => {
  useTestDatabase('groups');
  const users = createMongoStore();
  const chat = createChatStore();
  const groups = createGroupService(chat);

  async function people() {
    const [alice, bob, carol, dave] = await Promise.all(
      ['Alice', 'Bob', 'Carol', 'Dave'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    return { alice: alice!, bob: bob!, carol: carol!, dave: dave! };
  }

  /** Alice (owner) creates "Team" with Bob and Carol. */
  async function team() {
    const p = await people();
    const created = await groups.createGroup(p.alice.id, {
      name: '  Team  ',
      memberIds: [p.bob.id, p.carol.id],
    });
    return { ...p, created, groupId: created.conversation!.id };
  }

  const roles = async (groupId: string, viewerId: string) =>
    Object.fromEntries(
      (await chat.getConversation(groupId, viewerId))!.members.map((m) => [m.displayName, m.role]),
    );

  /** Expects the promise to fail with a GroupError of this code. */
  async function rejects(promise: Promise<unknown>, code: GroupError['code']) {
    await expect(promise).rejects.toMatchObject({ name: 'GroupError', code });
  }

  describe('createGroup', () => {
    it('makes the creator the owner and writes a system message', async () => {
      const { alice, bob, carol, created, groupId } = await team();

      expect(created.conversation).toMatchObject({ type: 'group', name: 'Team' });
      expect(await roles(groupId, alice.id)).toEqual({
        Alice: 'owner',
        Bob: 'member',
        Carol: 'member',
      });
      expect(created.message).toMatchObject({
        type: 'system',
        senderId: alice.id,
        text: 'Alice created the group "Team"',
      });
      expect(created.memberIds.sort()).toEqual([alice.id, bob.id, carol.id].sort());
    });

    it('ignores the creator and repeated ids in the member list', async () => {
      const { alice, bob } = await people();
      const created = await groups.createGroup(alice.id, {
        name: 'Pair',
        memberIds: [bob.id, bob.id, alice.id],
      });
      expect(created.memberIds.sort()).toEqual([alice.id, bob.id].sort());
    });

    it('rejects an unknown user, no other member, or too many members', async () => {
      const { alice } = await people();
      const unknown = '0123456789abcdef01234567';

      await rejects(groups.createGroup(alice.id, { name: 'X', memberIds: [unknown] }), 'INVALID');
      await rejects(groups.createGroup(alice.id, { name: 'X', memberIds: [alice.id] }), 'INVALID');
      // With the creator, these are one more than the limit.
      const tooMany = Array.from({ length: GROUP_MAX_MEMBERS }, () =>
        new mongoose.Types.ObjectId().toString(),
      );
      await rejects(groups.createGroup(alice.id, { name: 'X', memberIds: tooMany }), 'FULL');
    });

    it('does not count system messages as unread', async () => {
      const { bob, groupId } = await team();
      expect((await chat.getConversation(groupId, bob.id))?.unreadCount).toBe(0);
    });
  });

  describe('rename', () => {
    it('lets an admin rename the group, but not a normal member', async () => {
      const { alice, bob, carol, groupId } = await team();
      await groups.setRole(groupId, alice.id, bob.id, 'admin');

      const change = await groups.rename(groupId, bob.id, 'Dream team');
      expect(change.conversation?.name).toBe('Dream team');
      expect(change.message.text).toBe('Bob renamed the group to "Dream team"');

      await rejects(groups.rename(groupId, carol.id, 'Mine'), 'FORBIDDEN');
    });

    it('treats a non-member as not found, and refuses a direct conversation', async () => {
      const { alice, bob, dave, groupId } = await team();
      const direct = await chat.openDirect(alice.id, bob.id);

      await rejects(groups.rename(groupId, dave.id, 'Hacked'), 'NOT_FOUND');
      await rejects(groups.rename(direct!.conversation.id, alice.id, 'X'), 'NOT_A_GROUP');
    });
  });

  describe('addMembers', () => {
    it('adds new members, ignores existing ones and names them in the system message', async () => {
      const { alice, bob, dave, groupId } = await team();

      const change = await groups.addMembers(groupId, alice.id, [dave.id, bob.id]);
      expect(change.message.text).toBe('Alice added Dave');
      expect(change.memberIds).toContain(dave.id);
      expect(await roles(groupId, dave.id)).toMatchObject({ Dave: 'member' });
    });

    it('refuses a normal member and a call with only existing members', async () => {
      const { alice, bob, carol, dave, groupId } = await team();
      await rejects(groups.addMembers(groupId, bob.id, [dave.id]), 'FORBIDDEN');
      await rejects(groups.addMembers(groupId, alice.id, [carol.id]), 'INVALID');
    });
  });

  describe('removeMember', () => {
    it('lets the owner remove a member, who then loses access', async () => {
      const { alice, bob, groupId } = await team();

      const change = await groups.removeMember(groupId, alice.id, bob.id);
      expect(change.message.text).toBe('Alice removed Bob');
      expect(change.removedIds).toEqual([bob.id]);
      expect(change.memberIds).not.toContain(bob.id);
      expect(await chat.getConversation(groupId, bob.id)).toBeNull();
    });

    it('lets an admin remove normal members only', async () => {
      const { alice, bob, carol, dave, groupId } = await team();
      await groups.addMembers(groupId, alice.id, [dave.id]);
      await groups.setRole(groupId, alice.id, bob.id, 'admin');
      await groups.setRole(groupId, alice.id, carol.id, 'admin');

      await groups.removeMember(groupId, bob.id, dave.id);
      await rejects(groups.removeMember(groupId, bob.id, carol.id), 'FORBIDDEN');
      await rejects(groups.removeMember(groupId, bob.id, alice.id), 'FORBIDDEN');
    });

    it('lets any member leave', async () => {
      const { carol, groupId } = await team();

      const change = await groups.removeMember(groupId, carol.id, carol.id);
      expect(change.message.text).toBe('Carol left');
      expect(change.conversation).toBeNull();
      expect(change.removedIds).toEqual([carol.id]);
    });

    it('gives the owner role to the oldest admin when the owner leaves, or else the oldest member', async () => {
      const { alice, bob, carol, groupId } = await team();
      await groups.setRole(groupId, alice.id, carol.id, 'admin');

      await groups.removeMember(groupId, alice.id, alice.id);
      expect(await roles(groupId, bob.id)).toEqual({ Bob: 'member', Carol: 'owner' });

      await groups.removeMember(groupId, carol.id, carol.id);
      expect(await roles(groupId, bob.id)).toEqual({ Bob: 'owner' });
    });

    it('returns not found for a user who is not a member', async () => {
      const { alice, dave, groupId } = await team();
      await rejects(groups.removeMember(groupId, alice.id, dave.id), 'NOT_FOUND');
    });
  });

  describe('setRole', () => {
    it('lets only the owner give and take the admin role', async () => {
      const { alice, bob, carol, groupId } = await team();

      const made = await groups.setRole(groupId, alice.id, bob.id, 'admin');
      expect(made.message.text).toBe('Alice made Bob an admin');
      await rejects(groups.setRole(groupId, bob.id, carol.id, 'admin'), 'FORBIDDEN');

      const taken = await groups.setRole(groupId, alice.id, bob.id, 'member');
      expect(taken.message.text).toBe('Alice removed Bob as admin');
      expect(await roles(groupId, alice.id)).toMatchObject({ Bob: 'member' });
    });

    it('refuses to change the role of the owner, or to set the role that the member has', async () => {
      const { alice, bob, groupId } = await team();
      await rejects(groups.setRole(groupId, alice.id, alice.id, 'member'), 'FORBIDDEN');
      await rejects(groups.setRole(groupId, alice.id, bob.id, 'member'), 'INVALID');
    });
  });
});
