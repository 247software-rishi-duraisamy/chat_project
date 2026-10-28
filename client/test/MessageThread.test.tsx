import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage, Thread } from '@/chat/chatReducer';
import { MessageThread } from '@/components/MessageThread';

function msg(id: string, senderId: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id,
    conversationId: 'c1',
    senderId,
    type: 'text',
    text: `text ${id}`,
    replyToId: null,
    clientId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-10-28T12:00:00.000Z',
    status: 'sent',
    ...extra,
  };
}

const thread = (messages: ChatMessage[]): Thread => ({ messages, nextCursor: null, loaded: true });

function renderThread(messages: ChatMessage[], readUpTo: string | null, onRead = vi.fn()) {
  render(
    <MessageThread
      thread={thread(messages)}
      myUserId="me"
      readUpTo={readUpTo}
      onLoadOlder={vi.fn()}
      onRetry={vi.fn()}
      onRead={onRead}
    />,
  );
  return onRead;
}

describe('MessageThread', () => {
  it('shows one tick for a sent message and two ticks for a read message', () => {
    // Different senders in between, so that each message ends its own group and shows its status.
    renderThread([msg('m1', 'me'), msg('m2', 'bob'), msg('m3', 'me')], 'm2');

    expect(screen.getAllByLabelText('Read')).toHaveLength(1);
    expect(screen.getAllByLabelText('Sent')).toHaveLength(1);
  });

  it('reports the newest stored message as read when the reader is at the bottom', () => {
    const onRead = renderThread(
      [msg('m1', 'bob'), msg('local:x', 'me', { status: 'sending', clientId: 'x' })],
      null,
    );
    expect(onRead).toHaveBeenCalledWith('m1');
  });

  it('reports nothing while the page is hidden', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const onRead = renderThread([msg('m1', 'bob')], null);
    expect(onRead).not.toHaveBeenCalled();
    visibility.mockRestore();
  });
});
