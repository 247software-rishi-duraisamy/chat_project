import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CALL_RING_TIMEOUT_MS } from '@letschat/shared';
import { createCallService, type CallOutcome } from '../src/calls/service.js';

const ALICE = 'alice';
const BOB = 'bob';
const DIRECT = 'direct-ab';

type Sent = { to: string; event: string; payload: unknown; except?: string };

function setup() {
  const sent: Sent[] = [];
  const finished: CallOutcome[] = [];
  const calls = createCallService({
    // Alice and Bob share one direct conversation.
    directPeer: async (conversationId, userId) => {
      if (conversationId !== DIRECT) return null;
      if (userId === ALICE) return BOB;
      if (userId === BOB) return ALICE;
      return null;
    },
    toUser: (userId, event, payload, exceptSocketId) =>
      sent.push({ to: `user:${userId}`, event, payload, except: exceptSocketId }),
    toSocket: (socketId, event, payload) => sent.push({ to: socketId, event, payload }),
    onFinished: (outcome) => void finished.push(outcome),
  });
  const invite = (callId = 'call-1', socketId = 'alice-tab', userId = ALICE) =>
    calls.invite(socketId, userId, { callId, conversationId: DIRECT, kind: 'video' });
  const events = (event: string) => sent.filter((s) => s.event === event);
  return { calls, sent, finished, invite, events };
}

describe('call service', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('rings all tabs of the other member', async () => {
    const { invite, events } = setup();

    expect(await invite()).toEqual({ ok: true });

    expect(events('call:incoming')).toEqual([
      {
        to: `user:${BOB}`,
        event: 'call:incoming',
        payload: { callId: 'call-1', conversationId: DIRECT, kind: 'video', callerId: ALICE },
        except: undefined,
      },
    ]);
  });

  it('refuses a call outside a direct conversation, and a repeated call id', async () => {
    const { calls, invite } = setup();
    const outside = await calls.invite('carol-tab', 'carol', {
      callId: 'x',
      conversationId: DIRECT,
      kind: 'audio',
    });
    expect(outside).toEqual({ ok: false, error: 'Calls work only in direct conversations' });

    await invite('same');
    expect(await invite('same')).toMatchObject({ ok: false });
  });

  it('reports "busy" when the other member is in a call', async () => {
    const { calls, invite } = setup();
    await invite('first');
    const second = await calls.invite('bob-tab', BOB, {
      callId: 'second',
      conversationId: DIRECT,
      kind: 'audio',
    });
    expect(second).toEqual({ ok: false, error: 'You are already in a call' });
    calls.end('alice-tab', 'first');

    // Only one call at a time for each user: Bob is free again.
    expect(await invite('third')).toEqual({ ok: true });
  });

  it('connects the answering tab, stops the other tabs, and relays signals between the two tabs', async () => {
    const { calls, invite, events, sent } = setup();
    await invite();

    expect(calls.accept('bob-tab-2', BOB, 'call-1')).toEqual({ ok: true });

    expect(events('call:accepted')).toEqual([
      { to: 'alice-tab', event: 'call:accepted', payload: { callId: 'call-1' } },
    ]);
    expect(events('call:ended')).toEqual([
      {
        to: `user:${BOB}`,
        event: 'call:ended',
        payload: { callId: 'call-1', reason: 'handled-elsewhere' },
        except: 'bob-tab-2',
      },
    ]);

    const offer = { type: 'offer' as const, sdp: 'v=0' };
    calls.signal('alice-tab', 'call-1', offer);
    calls.signal('bob-tab-2', 'call-1', { type: 'answer', sdp: 'v=0' });
    calls.signal('bob-tab-1', 'call-1', offer);
    calls.signal('stranger', 'call-1', offer);

    expect(events('call:signal').map((s) => s.to)).toEqual(['bob-tab-2', 'alice-tab']);
    expect(sent.find((s) => s.event === 'call:signal')?.payload).toEqual({
      callId: 'call-1',
      signal: offer,
    });
  });

  it('lets only the called user accept', async () => {
    const { calls, invite } = setup();
    await invite();
    expect(calls.accept('alice-tab-2', ALICE, 'call-1')).toMatchObject({ ok: false });
    expect(calls.accept('bob-tab', BOB, 'unknown')).toMatchObject({ ok: false });
  });

  it('tells the caller about a decline, and records the call as not answered', async () => {
    const { calls, invite, events, finished } = setup();
    await invite();

    calls.decline(BOB, 'call-1');

    expect(events('call:ended').map((e) => [e.to, e.payload])).toEqual([
      ['alice-tab', { callId: 'call-1', reason: 'declined' }],
      [`user:${BOB}`, { callId: 'call-1', reason: 'handled-elsewhere' }],
    ]);
    expect(finished).toEqual([
      {
        callId: 'call-1',
        conversationId: DIRECT,
        callerId: ALICE,
        kind: 'video',
        answered: false,
        durationMs: 0,
      },
    ]);
  });

  it('ends a call that nobody answers as missed', async () => {
    const { invite, events, finished } = setup();
    await invite();

    vi.advanceTimersByTime(CALL_RING_TIMEOUT_MS);

    expect(events('call:ended').map((e) => [e.to, e.payload])).toEqual([
      ['alice-tab', { callId: 'call-1', reason: 'missed' }],
      [`user:${BOB}`, { callId: 'call-1', reason: 'missed' }],
    ]);
    expect(finished[0]).toMatchObject({ answered: false });
  });

  it('hangs up for the other side, and records the duration', async () => {
    const { calls, invite, events, finished } = setup();
    await invite();
    calls.accept('bob-tab', BOB, 'call-1');
    vi.advanceTimersByTime(65_000);

    calls.end('bob-tab', 'call-1');

    expect(events('call:ended').at(-1)).toMatchObject({
      to: 'alice-tab',
      payload: { callId: 'call-1', reason: 'ended' },
    });
    expect(finished).toEqual([expect.objectContaining({ answered: true, durationMs: 65_000 })]);
    // No missed-call timer after the end.
    vi.advanceTimersByTime(CALL_RING_TIMEOUT_MS);
    expect(finished).toHaveLength(1);
  });

  it('stops the ringing when the caller cancels', async () => {
    const { calls, invite, events } = setup();
    await invite();

    calls.end('alice-tab', 'call-1');

    expect(events('call:ended').map((e) => [e.to, e.payload])).toEqual([
      [`user:${BOB}`, { callId: 'call-1', reason: 'missed' }],
    ]);
  });

  it('ends the call when a tab of the call disconnects', async () => {
    const { calls, invite, events } = setup();
    await invite();
    calls.accept('bob-tab', BOB, 'call-1');

    calls.socketClosed('alice-tab');

    expect(events('call:ended').at(-1)).toMatchObject({
      to: 'bob-tab',
      payload: { callId: 'call-1', reason: 'disconnected' },
    });
  });
});
