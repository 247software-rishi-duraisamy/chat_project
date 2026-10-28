import { act, renderHook } from '@testing-library/react';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TYPING_REPEAT_MS, TYPING_TIMEOUT_MS } from '@letschat/shared';
import { useTyping } from '@/chat/useTyping';
import type { ChatSocket } from '@/lib/socket';

function setup() {
  const emitter = new EventEmitter();
  const emitted: unknown[] = [];
  const socket = Object.assign(emitter, {
    emit: (event: string, payload: unknown) => emitted.push({ event, payload }),
  }) as unknown as ChatSocket;
  const serverEmit = (event: string, payload: unknown) =>
    act(() => void EventEmitter.prototype.emit.call(emitter, event, payload));
  const hook = renderHook(() => useTyping(socket));
  return { ...hook, emitted, serverEmit };
}

describe('useTyping', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows a typist until the timeout, when no new signal arrives', () => {
    const { result, serverEmit } = setup();
    serverEmit('typing', { conversationId: 'c1', userId: 'bob', typing: true });
    expect(result.current.typing).toEqual({ c1: ['bob'] });

    act(() => void vi.advanceTimersByTime(TYPING_TIMEOUT_MS - 100));
    serverEmit('typing', { conversationId: 'c1', userId: 'bob', typing: true });
    act(() => void vi.advanceTimersByTime(TYPING_TIMEOUT_MS - 100));
    expect(result.current.typing).toEqual({ c1: ['bob'] });

    act(() => void vi.advanceTimersByTime(1100));
    expect(result.current.typing).toEqual({});
  });

  it('hides a typist who stops typing or sends the message', () => {
    const { result, serverEmit } = setup();
    serverEmit('typing', { conversationId: 'c1', userId: 'bob', typing: true });
    serverEmit('typing', { conversationId: 'c1', userId: 'carol', typing: true });

    serverEmit('typing', { conversationId: 'c1', userId: 'bob', typing: false });
    expect(result.current.typing).toEqual({ c1: ['carol'] });

    serverEmit('message:new', { conversationId: 'c1', senderId: 'carol' });
    expect(result.current.typing).toEqual({});
  });

  it('sends typing at most once in each repeat interval, and a stop for an empty box', () => {
    const { result, emitted } = setup();
    const notify = (text: string) => act(() => result.current.notifyTyping('c1', text));

    notify('h');
    notify('he');
    act(() => void vi.advanceTimersByTime(TYPING_REPEAT_MS));
    notify('hel');
    notify('');
    notify('');

    expect(emitted).toEqual([
      { event: 'typing', payload: { conversationId: 'c1', typing: true } },
      { event: 'typing', payload: { conversationId: 'c1', typing: true } },
      { event: 'typing', payload: { conversationId: 'c1', typing: false } },
    ]);
  });
});
