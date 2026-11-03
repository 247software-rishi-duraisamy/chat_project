import { describe, expect, it } from 'vitest';
import { callSummaryText } from '@letschat/shared';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { useTestDatabase } from './support/mongo.js';
import { useSocketServer } from './support/socketServer.js';

describe('socket: calls', () => {
  useTestDatabase('socket_calls');
  const { chat, connected, collect, waitForLength } = useSocketServer('socket_calls');
  const users = createMongoStore();

  async function setup() {
    const [alice, bob, carol] = await Promise.all(
      ['Alice', 'Bob', 'Carol'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    const { conversation } = (await chat.openDirect(alice!.id, bob!.id))!;
    return { alice: alice!, bob: bob!, carol: carol!, conversationId: conversation.id };
  }

  it('rings, connects, passes WebRTC data, hangs up, and writes the call in the history', async () => {
    const { alice, bob, conversationId } = await setup();
    const aliceTab = await connected(alice.id);
    const bobTab = await connected(bob.id);
    const bobOtherTab = await connected(bob.id);
    const incoming = collect(bobTab, 'call:incoming');
    const otherTabEnded = collect(bobOtherTab, 'call:ended');
    const accepted = collect(aliceTab, 'call:accepted');
    const bobSignals = collect(bobTab, 'call:signal');
    const bobEnded = collect(bobTab, 'call:ended');
    const history = collect(bobTab, 'message:new');

    const invite = { callId: 'call-1', conversationId, kind: 'video' as const };
    expect(await aliceTab.timeout(2000).emitWithAck('call:invite', invite)).toEqual({ ok: true });
    await waitForLength(incoming, 1);
    expect(incoming[0]).toEqual({ ...invite, callerId: alice.id });

    expect(await bobTab.timeout(2000).emitWithAck('call:accept', { callId: 'call-1' })).toEqual({
      ok: true,
    });
    await waitForLength(accepted, 1);
    await waitForLength(otherTabEnded, 1);
    expect(otherTabEnded[0]).toEqual({ callId: 'call-1', reason: 'handled-elsewhere' });

    const offer = { type: 'offer' as const, sdp: 'v=0\r\n' };
    aliceTab.emit('call:signal', { callId: 'call-1', signal: offer });
    await waitForLength(bobSignals, 1);
    expect(bobSignals[0]).toEqual({ callId: 'call-1', signal: offer });

    aliceTab.emit('call:end', { callId: 'call-1' });
    await waitForLength(bobEnded, 1);
    expect(bobEnded[0]).toEqual({ callId: 'call-1', reason: 'ended' });

    await waitForLength(history, 1);
    expect(history[0]).toMatchObject({
      type: 'system',
      senderId: alice.id,
      text: expect.stringMatching(/^Video call · 0:0\d$/),
    });
  });

  it('refuses a call from a non-member and an invalid payload', async () => {
    const { carol, conversationId } = await setup();
    const carolTab = await connected(carol.id);

    const outsider = await carolTab
      .timeout(2000)
      .emitWithAck('call:invite', { callId: 'c', conversationId, kind: 'audio' });
    const invalid = await carolTab
      .timeout(2000)
      .emitWithAck('call:invite', { callId: '', conversationId, kind: 'audio' });

    expect(outsider).toEqual({ ok: false, error: 'Calls work only in direct conversations' });
    expect(invalid).toEqual({ ok: false, error: 'Invalid call' });
  });

  it('ends the call for the other side when a tab disconnects, and records a missed call', async () => {
    const { alice, bob, conversationId } = await setup();
    const aliceTab = await connected(alice.id);
    const bobTab = await connected(bob.id);
    const ended = collect(bobTab, 'call:ended');
    const history = collect(bobTab, 'message:new');
    await aliceTab
      .timeout(2000)
      .emitWithAck('call:invite', { callId: 'call-2', conversationId, kind: 'audio' });

    aliceTab.disconnect();

    await waitForLength(ended, 1);
    expect(ended[0]).toEqual({ callId: 'call-2', reason: 'missed' });
    await waitForLength(history, 1);
    expect(history[0]?.text).toBe(
      callSummaryText({ kind: 'audio', answered: false, durationMs: 0 }),
    );
    expect(history[0]?.text).toBe('Missed voice call');
  });
});
