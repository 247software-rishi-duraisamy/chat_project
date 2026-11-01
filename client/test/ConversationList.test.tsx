import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ConversationSummary } from '@letschat/shared';
import { ConversationList } from '@/components/ConversationList';

function conversation(id: string, extra: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id,
    type: 'direct',
    name: null,
    members: [
      { id: 'me', displayName: 'Me', role: 'member', lastReadId: null },
      { id: `user-${id}`, displayName: `User ${id}`, role: 'member', lastReadId: null },
    ],
    lastMessage: {
      id: 'm1',
      senderId: `user-${id}`,
      type: 'text',
      preview: 'last words',
      createdAt: '2026-10-28T12:00:00.000Z',
    },
    lastActivityAt: '2026-10-28T12:00:00.000Z',
    createdAt: '2026-10-01T00:00:00.000Z',
    unreadCount: 0,
    ...extra,
  };
}

function renderList(
  conversations: ConversationSummary[],
  extra: Partial<Parameters<typeof ConversationList>[0]> = {},
) {
  render(
    <ConversationList
      conversations={conversations}
      loaded
      error={false}
      onRetry={vi.fn()}
      selectedId={null}
      myUserId="me"
      onSelect={vi.fn()}
      typing={{}}
      presence={{}}
      {...extra}
    />,
  );
}

const row = (name: string) => screen.getByRole('button', { name: new RegExp(name) });

describe('ConversationList', () => {
  it('shows the unread count, with 99+ for a large count', () => {
    renderList([conversation('a', { unreadCount: 3 }), conversation('b', { unreadCount: 250 })]);

    expect(within(row('User a')).getByLabelText('3 unread messages')).toHaveTextContent('3');
    expect(within(row('User b')).getByLabelText('250 unread messages')).toHaveTextContent('99+');
  });

  it('marks a muted conversation', () => {
    renderList([conversation('a'), conversation('b')], { muted: ['b'] });

    expect(within(row('User a')).queryByLabelText('muted')).toBeNull();
    expect(within(row('User b')).getByLabelText('muted')).toBeInTheDocument();
  });

  it('shows no unread count for the open conversation', () => {
    renderList([conversation('a', { unreadCount: 3 })], { selectedId: 'a' });
    expect(screen.queryByLabelText(/unread/)).toBeNull();
  });

  it('shows typing instead of the last message', () => {
    renderList([conversation('a')], { typing: { a: ['user-a'] } });

    expect(within(row('User a')).getByText('typing…')).toBeInTheDocument();
    expect(within(row('User a')).queryByText('last words')).toBeNull();
  });

  it('marks the other person of a direct conversation as online', () => {
    renderList([conversation('a'), conversation('b')], {
      presence: { 'user-a': { userId: 'user-a', online: true, lastSeenAt: null } },
    });

    expect(within(row('User a')).getByLabelText('online')).toBeInTheDocument();
    expect(within(row('User b')).queryByLabelText('online')).toBeNull();
  });
});
