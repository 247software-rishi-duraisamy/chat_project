import { act, renderHook } from '@testing-library/react';
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { Presence } from '@letschat/shared';
import { usePresence } from '@/chat/usePresence';
import type { ChatSocket } from '@/lib/socket';

type Ack = (presence: Presence[]) => void;

function setup(connected: boolean, userIds: string[]) {
  const emitter = new EventEmitter();
  const requests: { userIds: string[]; ack: Ack }[] = [];
  const socket = Object.assign(emitter, {
    connected,
    emit: (_event: string, ids: string[], ack: Ack) => requests.push({ userIds: ids, ack }),
  }) as unknown as ChatSocket;
  const serverEmit = (event: string, payload?: unknown) =>
    act(() => void EventEmitter.prototype.emit.call(emitter, event, payload));
  const hook = renderHook(({ ids }) => usePresence(socket, ids), {
    initialProps: { ids: userIds },
  });
  return { ...hook, requests, serverEmit };
}

const bobOnline: Presence = { userId: 'bob', online: true, lastSeenAt: null };

describe('usePresence', () => {
  it('asks for the presence of the users when the socket is connected', () => {
    const { result, requests } = setup(true, ['carol', 'bob', 'bob']);
    expect(requests.map((r) => r.userIds)).toEqual([['bob', 'carol']]);

    act(() => requests[0]!.ack([bobOnline]));
    expect(result.current).toEqual({ bob: bobOnline });
  });

  it('asks again after each connect, because presence can change while offline', () => {
    const { requests, serverEmit } = setup(false, ['bob']);
    expect(requests).toEqual([]);

    serverEmit('connect');
    serverEmit('connect');
    expect(requests).toHaveLength(2);
  });

  it('applies presence changes from the server', () => {
    const { result, serverEmit } = setup(true, ['bob']);
    serverEmit('presence', bobOnline);
    const offline = { userId: 'bob', online: false, lastSeenAt: '2026-10-28T12:00:00.000Z' };
    serverEmit('presence', offline);

    expect(result.current).toEqual({ bob: offline });
  });

  it('asks for new users when the list changes', () => {
    const { requests, rerender } = setup(true, ['bob']);
    rerender({ ids: ['bob'] });
    rerender({ ids: ['bob', 'dave'] });

    expect(requests.map((r) => r.userIds)).toEqual([['bob'], ['bob', 'dave']]);
  });
});
