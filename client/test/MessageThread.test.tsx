import { fireEvent, render, screen } from '@testing-library/react';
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
    attachments: [],
    status: 'sent',
    ...extra,
  };
}

const thread = (messages: ChatMessage[]): Thread => ({ messages, nextCursor: null, loaded: true });

function renderThread(
  messages: ChatMessage[],
  readUpTo: string | null,
  onRead = vi.fn(),
  senderNames?: Record<string, string>,
) {
  render(
    <MessageThread
      thread={thread(messages)}
      myUserId="me"
      readUpTo={readUpTo}
      senderNames={senderNames}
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

  it('shows a system message as plain text without ticks', () => {
    renderThread([msg('m1', 'me', { type: 'system', text: 'Me created the group "Team"' })], null);
    expect(screen.getByText('Me created the group "Team"')).toBeInTheDocument();
    expect(screen.queryByLabelText('Sent')).toBeNull();
  });

  it('names the sender above the first message of a group in a group conversation', () => {
    renderThread(
      [msg('m1', 'bob'), msg('m2', 'bob'), msg('m3', 'gone'), msg('m4', 'me')],
      null,
      vi.fn(),
      { bob: 'Bob', me: 'Me' },
    );
    expect(screen.getAllByText('Bob')).toHaveLength(1);
    expect(screen.getByText('Former member')).toBeInTheDocument();
    expect(screen.queryByText('Me')).toBeNull();
  });

  it('shows no sender names in a direct conversation', () => {
    renderThread([msg('m1', 'bob')], null);
    expect(screen.queryByText('Former member')).toBeNull();
  });

  it('shows a video with a player', () => {
    renderThread(
      [
        msg('m1', 'bob', {
          text: '',
          attachments: [
            {
              id: 'v1',
              fileName: 'clip.webm',
              contentType: 'video/webm',
              size: 4096,
              width: null,
              height: null,
              durationMs: null,
            },
          ],
        }),
      ],
      null,
    );

    const video = screen.getByLabelText('clip.webm');
    expect(video.tagName).toBe('VIDEO');
    expect(video).toHaveAttribute('src', '/api/attachments/v1');
    expect(video).toHaveAttribute('controls');
  });

  it('shows a voice message with a play button and its length', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    renderThread(
      [
        msg('m1', 'bob', {
          text: '',
          attachments: [
            {
              id: 'v2',
              fileName: 'Voice message.webm',
              contentType: 'audio/webm',
              size: 4096,
              width: null,
              height: null,
              durationMs: 42_000,
            },
          ],
        }),
      ],
      null,
    );

    expect(screen.getByText('0:42')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Play voice message' });
    fireEvent.click(button);
    expect(play).toHaveBeenCalled();

    const audio = document.querySelector('audio')!;
    expect(audio).toHaveAttribute('src', '/api/attachments/v2');
    fireEvent.play(audio);
    expect(screen.getByRole('button', { name: 'Pause voice message' })).toBeInTheDocument();
    play.mockRestore();
  });

  it('shows images and download cards for attachments', () => {
    renderThread(
      [
        msg('m1', 'bob', {
          text: '',
          attachments: [
            {
              id: 'a1',
              fileName: 'cat.png',
              contentType: 'image/png',
              size: 2048,
              width: 400,
              height: 300,
              durationMs: null,
            },
            {
              id: 'a2',
              fileName: 'report.pdf',
              contentType: 'application/pdf',
              size: 1536,
              width: null,
              height: null,
              durationMs: null,
            },
          ],
        }),
      ],
      null,
    );

    expect(screen.getByRole('img', { name: 'cat.png' })).toHaveAttribute(
      'src',
      '/api/attachments/a1',
    );
    const file = screen.getByRole('link', { name: /report\.pdf/ });
    expect(file).toHaveAttribute('href', '/api/attachments/a2');
    expect(file).toHaveTextContent('1.5 KB');
  });
});
