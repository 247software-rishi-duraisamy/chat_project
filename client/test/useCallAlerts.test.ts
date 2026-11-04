import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRinger, RINGBACK, RINGTONE } from '@/calls/ringer';
import type { CallState } from '@/calls/useCall';
import { useCallAlerts, type CallAlertDeps } from '@/calls/useCallAlerts';

const info = {
  callId: 'k1',
  conversationId: 'c1',
  peerId: 'bob',
  kind: 'video' as const,
};
const incoming: CallState = { phase: 'incoming', direction: 'incoming', ...info };
const outgoing: CallState = { phase: 'outgoing', direction: 'outgoing', ...info };
const active: CallState = { phase: 'active', direction: 'incoming', startedAt: 1, ...info };
const idle: CallState = { phase: 'idle' };

function setup(initial: CallState) {
  const notification = { onclick: null as (() => void) | null, close: vi.fn() };
  const deps: CallAlertDeps = {
    ringer: { play: vi.fn(), stop: vi.fn() },
    notify: vi.fn(() => notification as unknown as Notification),
  };
  const hook = renderHook(({ call }) => useCallAlerts(call, 'Bob Smith', deps), {
    initialProps: { call: initial },
  });
  return { ...hook, deps, notification };
}

/** Makes the page look hidden or visible. */
function pageVisible(visible: boolean) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visible ? 'visible' : 'hidden');
  vi.spyOn(document, 'hasFocus').mockReturnValue(visible);
}

describe('useCallAlerts', () => {
  afterEach(() => vi.restoreAllMocks());

  it('rings for an incoming call and stops when the call is answered', () => {
    pageVisible(true);
    const { deps, rerender } = setup(incoming);
    expect(deps.ringer.play).toHaveBeenCalledWith(RINGTONE);

    rerender({ call: active });

    expect(deps.ringer.stop).toHaveBeenCalledTimes(1);
    expect(deps.ringer.play).toHaveBeenCalledTimes(1);
  });

  it('plays the ringback tone while an outgoing call waits, and stops at the end', () => {
    pageVisible(true);
    const { deps, rerender } = setup(outgoing);
    expect(deps.ringer.play).toHaveBeenCalledWith(RINGBACK);

    rerender({ call: idle });

    expect(deps.ringer.stop).toHaveBeenCalledTimes(1);
  });

  it('shows no notification while you look at the page', () => {
    pageVisible(true);
    const { deps } = setup(incoming);
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it('shows a notification when the page is hidden, and closes it when the ringing stops', () => {
    pageVisible(false);
    const { deps, notification, rerender } = setup(incoming);

    expect(deps.notify).toHaveBeenCalledWith('Incoming video call', {
      body: 'Bob Smith',
      tag: 'call:k1',
      requireInteraction: true,
    });
    rerender({ call: { ...incoming } });
    expect(deps.notify).toHaveBeenCalledTimes(1);

    rerender({ call: idle });
    expect(notification.close).toHaveBeenCalled();
  });

  it('shows no notification for an outgoing call', () => {
    pageVisible(false);
    const { deps } = setup(outgoing);
    expect(deps.notify).not.toHaveBeenCalled();
  });
});

class FakeOscillator {
  frequency = { value: 0 };
  onended: (() => void) | null = null;
  connect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}

function fakeContext() {
  const oscillators: FakeOscillator[] = [];
  const param = () => ({ setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() });
  const context = {
    currentTime: 10,
    destination: {},
    resume: vi.fn(async () => undefined),
    createGain: () => ({ gain: param(), connect: vi.fn(), disconnect: vi.fn() }),
    createOscillator: () => {
      const oscillator = new FakeOscillator();
      oscillators.push(oscillator);
      return oscillator;
    },
  };
  return { context: context as unknown as AudioContext, oscillators };
}

describe('createRinger', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('plays each burst of the tone, and plays the tone again after each period', () => {
    const { context, oscillators } = fakeContext();
    const ringer = createRinger(() => context);

    ringer.play(RINGTONE);

    // Two bursts with two notes each.
    expect(oscillators.map((o) => o.frequency.value)).toEqual([523.25, 659.25, 523.25, 659.25]);
    expect(oscillators.map((o) => o.start.mock.calls[0]![0])).toEqual([10, 10, 10.6, 10.6]);
    expect(context.resume).toHaveBeenCalled();

    vi.advanceTimersByTime(RINGTONE.periodMs);
    expect(oscillators).toHaveLength(8);
  });

  it('stops the sound and the repeats', () => {
    const { context, oscillators } = fakeContext();
    const ringer = createRinger(() => context);
    ringer.play(RINGBACK);

    ringer.stop();
    vi.advanceTimersByTime(RINGBACK.periodMs * 3);

    expect(oscillators).toHaveLength(2);
    expect(oscillators.every((o) => o.stop.mock.calls.length === 2)).toBe(true);
  });

  it('is silent without the Web Audio API', () => {
    const ringer = createRinger(() => null);
    expect(() => {
      ringer.play(RINGTONE);
      ringer.stop();
    }).not.toThrow();
  });
});
