import { describe, expect, it } from 'vitest';
import type { ConversationSummary } from '@letschat/shared';
import {
  avatarColor,
  clockTime,
  conversationTitle,
  fileSize,
  initials,
  lastSeenLabel,
  othersReadUpTo,
  previewText,
  typingLabel,
} from '@/chat/format';

describe('format', () => {
  it('gives the same avatar colour to the same id, and different colours to different ids', () => {
    expect(avatarColor('user-1')).toBe(avatarColor('user-1'));
    const colors = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(avatarColor));
    expect(colors.size).toBeGreaterThan(1);
  });

  it('makes initials from at most two words', () => {
    expect(initials('alice smith jones')).toBe('AS');
    expect(initials('  ')).toBe('?');
  });

  it('uses the name of the other member for a direct conversation', () => {
    const conversation = {
      id: 'c1',
      type: 'direct' as const,
      name: null,
      members: [
        { id: 'me', displayName: 'Me', role: 'member' as const, lastReadId: null },
        { id: 'bob', displayName: 'Bob', role: 'member' as const, lastReadId: null },
      ],
      lastMessage: null,
      lastActivityAt: '',
      createdAt: '',
      unreadCount: 0,
    };
    expect(conversationTitle(conversation, 'me')).toBe('Bob');
  });

  it('says when a user was last seen', () => {
    const now = new Date(2026, 9, 28, 15, 0);
    expect(lastSeenLabel(new Date(2026, 9, 28, 9, 5).toISOString(), now)).toMatch(
      /^last seen today at /,
    );
    expect(lastSeenLabel(new Date(2026, 9, 27, 22, 0).toISOString(), now)).toMatch(
      /^last seen yesterday at /,
    );
    expect(lastSeenLabel(new Date(2026, 9, 3).toISOString(), now)).toMatch(/^last seen .*3/);
    expect(lastSeenLabel(null, now)).toBe('offline');
  });

  it('names the people who type', () => {
    expect(typingLabel([], true)).toBeNull();
    expect(typingLabel(['Alice'], true)).toBe('typing…');
    expect(typingLabel(['Alice'], false)).toBe('Alice is typing…');
    expect(typingLabel(['Alice', 'Bob'], false)).toBe('Alice and Bob are typing…');
    expect(typingLabel(['Alice', 'Bob', 'Carol'], false)).toBe('3 people are typing…');
  });

  it('finds the newest message that all other members have read', () => {
    const member = (id: string, lastReadId: string | null) => ({
      id,
      displayName: id,
      role: 'member' as const,
      lastReadId,
    });
    const group = (members: ConversationSummary['members']) => ({ members }) as ConversationSummary;

    expect(othersReadUpTo(group([member('me', 'm9'), member('bob', 'm5')]), 'me')).toBe('m5');
    expect(
      othersReadUpTo(group([member('me', null), member('bob', 'm5'), member('carol', 'm3')]), 'me'),
    ).toBe('m3');
    expect(othersReadUpTo(group([member('me', 'm9'), member('bob', null)]), 'me')).toBeNull();
  });

  it('makes the list preview: "You:" for you, the first name of the sender in a group', () => {
    const member = (id: string, displayName: string) => ({
      id,
      displayName,
      role: 'member' as const,
      lastReadId: null,
    });
    const last = (senderId: string, type: 'text' | 'system' = 'text') => ({
      id: 'm1',
      senderId,
      type,
      preview: type === 'system' ? 'Bob added Carol' : 'hello',
      createdAt: '',
    });
    const conversation = (type: 'direct' | 'group', lastMessage: ReturnType<typeof last> | null) =>
      ({
        type,
        members: [member('me', 'Me'), member('bob', 'Bob Stone')],
        lastMessage,
      }) as unknown as ConversationSummary;

    expect(previewText(conversation('direct', last('me')), 'me')).toBe('You: hello');
    expect(previewText(conversation('direct', last('bob')), 'me')).toBe('hello');
    expect(previewText(conversation('group', last('bob')), 'me')).toBe('Bob: hello');
    expect(previewText(conversation('group', last('bob', 'system')), 'me')).toBe('Bob added Carol');
    expect(previewText(conversation('group', null), 'me')).toBe('No messages yet');
  });

  it('shows a file size in B, KB or MB', () => {
    expect(fileSize(512)).toBe('512 B');
    expect(fileSize(1536)).toBe('1.5 KB');
    expect(fileSize(3.4 * 1024 * 1024)).toBe('3.4 MB');
  });

  it('shows a length as minutes and seconds', () => {
    expect(clockTime(0)).toBe('0:00');
    expect(clockTime(4_900)).toBe('0:04');
    expect(clockTime(65_000)).toBe('1:05');
    expect(clockTime(300_000)).toBe('5:00');
  });
});
