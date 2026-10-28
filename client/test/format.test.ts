import { describe, expect, it } from 'vitest';
import { avatarColor, conversationTitle, initials } from '@/chat/format';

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
        { id: 'me', displayName: 'Me', role: 'member' as const },
        { id: 'bob', displayName: 'Bob', role: 'member' as const },
      ],
      lastMessage: null,
      lastActivityAt: '',
      createdAt: '',
    };
    expect(conversationTitle(conversation, 'me')).toBe('Bob');
  });
});
