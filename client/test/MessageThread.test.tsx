import { act, fireEvent, render, screen } from '@testing-library/react';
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
    replyTo: null,
    clientId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-10-28T12:00:00.000Z',
    attachments: [],
    reactions: [],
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
    // A width in px lets the bubble shrink to the image, so a sent image sits at the right side.
    expect(screen.getByRole('img', { name: 'cat.png' })).toHaveStyle({ width: '288px' });
    const file = screen.getByRole('link', { name: /report\.pdf/ });
    expect(file).toHaveAttribute('href', '/api/attachments/a2');
    expect(file).toHaveTextContent('1.5 KB');
  });

  describe('edit and delete', () => {
    function renderWithActions(messages: ChatMessage[]) {
      const onEdit = vi.fn<(id: string, text: string) => Promise<string | null>>(async () => null);
      const onDelete = vi.fn<(id: string) => Promise<string | null>>(async () => null);
      render(
        <MessageThread
          thread={thread(messages)}
          myUserId="me"
          readUpTo={null}
          onLoadOlder={vi.fn()}
          onRetry={vi.fn()}
          onRead={vi.fn()}
          onEdit={onEdit}
          onDelete={onDelete}
        />,
      );
      return { onEdit, onDelete };
    }

    const options = () => screen.getByRole('button', { name: 'Message options' });

    it('edits an own message with Enter, and cancels with Escape', async () => {
      const { onEdit } = renderWithActions([msg('m1', 'me', { text: 'helo' })]);

      fireEvent.click(options());
      fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
      const box = screen.getByRole('textbox', { name: 'Edit message' });
      expect(box).toHaveValue('helo');
      fireEvent.keyDown(box, { key: 'Escape' });
      expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull();
      expect(onEdit).not.toHaveBeenCalled();

      fireEvent.click(options());
      fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Edit message' }), {
        target: { value: 'hello' },
      });
      await act(async () => {
        fireEvent.keyDown(screen.getByRole('textbox', { name: 'Edit message' }), { key: 'Enter' });
      });
      expect(onEdit).toHaveBeenCalledWith('m1', 'hello');
      expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull();
    });

    it('keeps the edit box open and shows the error of a refused edit', async () => {
      const { onEdit } = renderWithActions([msg('m1', 'me', { text: 'helo' })]);
      onEdit.mockResolvedValue('Message not found');

      fireEvent.click(options());
      fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });

      expect(screen.getByRole('alert')).toHaveTextContent('Message not found');
      expect(screen.getByRole('textbox', { name: 'Edit message' })).toBeInTheDocument();
    });

    it('deletes an own message after a confirmation', async () => {
      const { onDelete } = renderWithActions([msg('m1', 'me')]);

      fireEvent.click(options());
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
      expect(onDelete).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Delete for everyone' }));
      });

      expect(onDelete).toHaveBeenCalledWith('m1');
    });

    it('has no options for messages of others, unsent messages and deleted messages', () => {
      renderWithActions([
        msg('m1', 'bob'),
        msg('m2', 'me', { text: '', deletedAt: '2026-10-28T12:05:00.000Z' }),
        msg('local:x', 'me', { status: 'sending', clientId: 'x' }),
      ]);
      expect(screen.queryByRole('button', { name: 'Message options' })).toBeNull();
    });

    it('marks an edited message and shows a placeholder for a deleted message', () => {
      renderThread(
        [
          msg('m1', 'bob', { text: 'fixed', editedAt: '2026-10-28T12:01:00.000Z' }),
          msg('m2', 'me', { text: '', deletedAt: '2026-10-28T12:05:00.000Z' }),
        ],
        null,
      );
      expect(screen.getByText('edited')).toBeInTheDocument();
      expect(screen.getByText('This message was deleted')).toBeInTheDocument();
    });
  });

  describe('replies', () => {
    function renderWithReply(messages: ChatMessage[]) {
      const onReply = vi.fn();
      render(
        <MessageThread
          thread={thread(messages)}
          myUserId="me"
          readUpTo={null}
          memberNames={{ me: 'Me', bob: 'Bob Smith' }}
          onLoadOlder={vi.fn()}
          onRetry={vi.fn()}
          onRead={vi.fn()}
          onReply={onReply}
        />,
      );
      return onReply;
    }

    it('offers Reply for the message of another member', () => {
      const original = msg('m1', 'bob', { text: 'question?' });
      const onReply = renderWithReply([original]);

      fireEvent.click(screen.getByRole('button', { name: 'Message options' }));
      expect(screen.queryByRole('menuitem', { name: 'Edit' })).toBeNull();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Reply' }));

      expect(onReply).toHaveBeenCalledWith(original);
    });

    it('shows the quote of the original, and scrolls to it on a click', () => {
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      renderWithReply([
        msg('m1', 'bob', { text: 'question?' }),
        msg('m2', 'me', {
          text: 'answer',
          replyToId: 'm1',
          replyTo: { id: 'm1', senderId: 'bob', preview: 'question?', deleted: false },
        }),
      ]);

      const quote = screen.getByRole('button', { name: /Reply to Bob Smith: question\?/ });
      fireEvent.click(quote);

      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
    });

    it('names your own message "You" in a quote', () => {
      renderWithReply([
        msg('m2', 'bob', {
          text: 'ok',
          replyToId: 'm1',
          replyTo: { id: 'm1', senderId: 'me', preview: 'my plan', deleted: false },
        }),
      ]);
      expect(screen.getByRole('button', { name: 'Reply to You: my plan' })).toBeInTheDocument();
    });
  });

  describe('reactions', () => {
    function renderWithReact(messages: ChatMessage[]) {
      const onReact = vi.fn<(id: string, emoji: string, on: boolean) => void>();
      render(
        <MessageThread
          thread={thread(messages)}
          myUserId="me"
          readUpTo={null}
          memberNames={{ me: 'Me', bob: 'Bob Smith' }}
          onLoadOlder={vi.fn()}
          onRetry={vi.fn()}
          onRead={vi.fn()}
          onReact={onReact}
        />,
      );
      return onReact;
    }

    it('shows each emoji with its count and the names, and marks your own reaction', () => {
      renderWithReact([
        msg('m1', 'bob', {
          reactions: [
            { emoji: '👍', userIds: ['bob', 'me'] },
            { emoji: '😂', userIds: ['bob'] },
          ],
        }),
      ]);

      const thumbs = screen.getByRole('button', { name: '👍 2: Bob Smith, You' });
      expect(thumbs).toHaveAttribute('aria-pressed', 'true');
      const laugh = screen.getByRole('button', { name: '😂 1: Bob Smith' });
      expect(laugh).toHaveAttribute('aria-pressed', 'false');
    });

    it('removes your reaction or adds one with a click on a chip', () => {
      const onReact = renderWithReact([
        msg('m1', 'bob', {
          reactions: [
            { emoji: '👍', userIds: ['me'] },
            { emoji: '😂', userIds: ['bob'] },
          ],
        }),
      ]);

      fireEvent.click(screen.getByRole('button', { name: /^👍/ }));
      fireEvent.click(screen.getByRole('button', { name: /^😂/ }));

      expect(onReact.mock.calls).toEqual([
        ['m1', '👍', false],
        ['m1', '😂', true],
      ]);
    });

    it('adds a reaction from the message menu', () => {
      const onReact = renderWithReact([msg('m1', 'bob', { reactions: [] })]);

      fireEvent.click(screen.getByRole('button', { name: 'Message options' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'React with ❤️' }));

      expect(onReact).toHaveBeenCalledWith('m1', '❤️', true);
      expect(screen.queryByRole('menu')).toBeNull();
    });

    it('offers no reactions for deleted and unsent messages', () => {
      renderWithReact([
        msg('m1', 'bob', { deletedAt: '2026-10-28T12:01:00.000Z', text: '' }),
        msg('local:x', 'me', { status: 'sending', clientId: 'x' }),
      ]);
      expect(screen.queryByRole('button', { name: 'Message options' })).toBeNull();
    });
  });

  describe('jump to a message', () => {
    it('loads older pages until the message is there, then shows it', async () => {
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      const onJumped = vi.fn();
      const older = msg('m1', 'bob', { text: 'the old one' });
      let current: Thread = { messages: [msg('m5', 'bob')], nextCursor: 'm5', loaded: true };
      const props = {
        myUserId: 'me',
        readUpTo: null,
        onRetry: vi.fn(),
        onRead: vi.fn(),
        jumpToId: 'm1',
        onJumped,
      };
      const onLoadOlder = vi.fn(async () => {
        // The first call comes from an effect of the first render, before render() returns.
        await Promise.resolve();
        current = { messages: [older, ...current.messages], nextCursor: null, loaded: true };
        view.rerender(<MessageThread {...props} thread={current} onLoadOlder={onLoadOlder} />);
      });
      const view = render(<MessageThread {...props} thread={current} onLoadOlder={onLoadOlder} />);

      await act(async () => {});

      expect(onLoadOlder).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
      expect(onJumped).toHaveBeenCalled();
    });

    it('stops when an older page does not load', async () => {
      const onJumped = vi.fn();
      const onLoadOlder = vi.fn().mockRejectedValue(new Error('offline'));
      render(
        <MessageThread
          thread={{ messages: [msg('m5', 'bob')], nextCursor: 'm5', loaded: true }}
          myUserId="me"
          readUpTo={null}
          onLoadOlder={onLoadOlder}
          onRetry={vi.fn()}
          onRead={vi.fn()}
          jumpToId="m1"
          onJumped={onJumped}
        />,
      );
      await act(async () => {});
      expect(onLoadOlder).toHaveBeenCalledTimes(1);
      expect(onJumped).toHaveBeenCalled();
    });

    it('stops when the message is not in the conversation', async () => {
      const onJumped = vi.fn();
      const onLoadOlder = vi.fn();
      render(
        <MessageThread
          thread={thread([msg('m5', 'bob')])}
          myUserId="me"
          readUpTo={null}
          onLoadOlder={onLoadOlder}
          onRetry={vi.fn()}
          onRead={vi.fn()}
          jumpToId="gone"
          onJumped={onJumped}
        />,
      );
      await act(async () => {});
      expect(onLoadOlder).not.toHaveBeenCalled();
      expect(onJumped).toHaveBeenCalled();
    });
  });
});
