import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationSummary, Message } from '@letschat/shared';
import { MessageSearch, searchSnippet } from '@/components/MessageSearch';
import { chatApi } from '@/lib/chatApi';

vi.mock('@/lib/chatApi', () => ({ chatApi: { searchMessages: vi.fn() } }));

function message(id: string, text: string, extra: Partial<Message> = {}): Message {
  return {
    id,
    conversationId: 'c1',
    senderId: 'bob',
    type: 'text',
    text,
    replyToId: null,
    replyTo: null,
    clientId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-10-28T12:00:00.000Z',
    attachments: [],
    reactions: [],
    ...extra,
  };
}

const conversations: ConversationSummary[] = [
  {
    id: 'c1',
    type: 'direct',
    name: null,
    members: [
      { id: 'me', displayName: 'Me', role: 'member', lastReadId: null },
      { id: 'bob', displayName: 'Bob Smith', role: 'member', lastReadId: null },
    ],
    lastMessage: null,
    lastActivityAt: '2026-10-28T12:00:00.000Z',
    createdAt: '2026-10-28T12:00:00.000Z',
    unreadCount: 0,
  },
];

function setup() {
  const onOpen = vi.fn();
  render(
    <MessageSearch conversations={conversations} myUserId="me" onOpen={onOpen}>
      <p>conversation list</p>
    </MessageSearch>,
  );
  const type = (value: string) =>
    fireEvent.change(screen.getByLabelText('Search messages'), { target: { value } });
  return { onOpen, type };
}

describe('searchSnippet', () => {
  it('cuts the text around the first match, with any letter case', () => {
    const text = `${'a'.repeat(50)} the Pizza place ${'b'.repeat(100)}`;
    const snippet = searchSnippet(text, 'pizza');
    expect(snippet.match).toBe('Pizza');
    expect(snippet.before.startsWith('…')).toBe(true);
    expect(snippet.before.endsWith('the ')).toBe(true);
    expect(snippet.after.startsWith(' place')).toBe(true);
    expect(snippet.after.length).toBeLessThan(100);
  });

  it('gives the whole text without a match, for example for a matching file name', () => {
    expect(searchSnippet('hello', 'report')).toEqual({ before: 'hello', match: '', after: '' });
  });
});

describe('MessageSearch', () => {
  beforeEach(() => {
    vi.mocked(chatApi.searchMessages).mockReset();
  });

  it('shows the children until the query is long enough', () => {
    const { type } = setup();
    expect(screen.getByText('conversation list')).toBeInTheDocument();
    type('p');
    expect(screen.getByText('conversation list')).toBeInTheDocument();
    expect(chatApi.searchMessages).not.toHaveBeenCalled();
  });

  it('shows the results with the conversation name, and opens a result', async () => {
    const found = message('m1', 'Pizza at 8?');
    vi.mocked(chatApi.searchMessages).mockResolvedValue({ messages: [found], nextCursor: null });
    const { onOpen, type } = setup();

    type('pizza');
    const result = await screen.findByRole('button', { name: /Bob Smith/ });

    expect(chatApi.searchMessages).toHaveBeenCalledWith('pizza', undefined);
    expect(screen.queryByText('conversation list')).toBeNull();
    expect(result).toHaveTextContent('Pizza at 8?');
    fireEvent.click(result);
    expect(onOpen).toHaveBeenCalledWith(found);
  });

  it('says when nothing matches, and goes back to the list on clear', async () => {
    vi.mocked(chatApi.searchMessages).mockResolvedValue({ messages: [], nextCursor: null });
    const { type } = setup();

    type('nothing');
    expect(await screen.findByText('No messages found')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByText('conversation list')).toBeInTheDocument();
  });

  it('loads more results with the cursor', async () => {
    vi.mocked(chatApi.searchMessages)
      .mockResolvedValueOnce({ messages: [message('m2', 'note 2')], nextCursor: 'm2' })
      .mockResolvedValueOnce({ messages: [message('m1', 'note 1')], nextCursor: null });
    const { type } = setup();

    type('note');
    fireEvent.click(await screen.findByRole('button', { name: 'More results' }));

    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: /Bob Smith/ })).toHaveLength(2),
    );
    expect(chatApi.searchMessages).toHaveBeenLastCalledWith('note', 'm2');
    expect(screen.queryByRole('button', { name: 'More results' })).toBeNull();
  });
});
