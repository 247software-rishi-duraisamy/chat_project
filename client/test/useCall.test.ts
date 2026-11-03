import { act, renderHook } from '@testing-library/react';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallInviteResult, CallSignal } from '@letschat/shared';
import { useCall, type CallDeps } from '@/calls/useCall';
import type { ChatSocket } from '@/lib/socket';

type Ack = (err: Error | null, result?: CallInviteResult) => void;

function fakeSocket() {
  const emitter = new EventEmitter();
  const requests: { event: string; payload: unknown; ack: Ack }[] = [];
  const emitted: { event: string; payload: unknown }[] = [];
  const socket = Object.assign(emitter, {
    timeout: () => ({
      emit: (event: string, payload: unknown, ack: Ack) => requests.push({ event, payload, ack }),
    }),
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
      return true;
    },
  });
  const serverEmit = (event: string, payload: unknown) =>
    act(() => void EventEmitter.prototype.emit.call(emitter, event, payload));
  return { socket: socket as unknown as ChatSocket, requests, emitted, serverEmit };
}

class FakeTrack {
  enabled = true;
  stop = vi.fn();
  constructor(readonly kind: 'audio' | 'video') {}
}

class FakeStream {
  constructor(readonly tracks: FakeTrack[]) {}
  getTracks = () => this.tracks;
  getAudioTracks = () => this.tracks.filter((t) => t.kind === 'audio');
  getVideoTracks = () => this.tracks.filter((t) => t.kind === 'video');
}

class FakePeer {
  static last: FakePeer | null = null;
  added: FakeTrack[] = [];
  remoteDescription: RTCSessionDescriptionInit | null = null;
  localDescription: RTCSessionDescriptionInit | null = null;
  candidates: RTCIceCandidateInit[] = [];
  connectionState: RTCPeerConnectionState = 'new';
  onicecandidate: ((e: { candidate: { toJSON(): RTCIceCandidateInit } | null }) => void) | null =
    null;
  ontrack: ((e: { streams: FakeStream[] }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  close = vi.fn();
  constructor(readonly config: RTCConfiguration) {
    FakePeer.last = this;
  }
  addTrack(track: FakeTrack) {
    this.added.push(track);
  }
  async createOffer() {
    return { type: 'offer' as const, sdp: 'offer-sdp' };
  }
  async createAnswer() {
    return { type: 'answer' as const, sdp: 'answer-sdp' };
  }
  async setLocalDescription(d: RTCSessionDescriptionInit) {
    this.localDescription = d;
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remoteDescription = d;
  }
  async addIceCandidate(c: RTCIceCandidateInit) {
    this.candidates.push(c);
  }
  /** Simulates a change of the connection state. */
  setState(state: RTCPeerConnectionState) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}

const ice = { iceServers: [{ urls: ['stun:localhost:3478'] }] };
const candidate = { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 };

function setup(options: { denyMedia?: boolean } = {}) {
  const fake = fakeSocket();
  const stream = new FakeStream([new FakeTrack('audio'), new FakeTrack('video')]);
  const deps: CallDeps = {
    getUserMedia: vi.fn(async () => {
      if (options.denyMedia) throw new DOMException('denied', 'NotAllowedError');
      return stream as unknown as MediaStream;
    }),
    createPeer: (config) => new FakePeer(config) as unknown as RTCPeerConnection,
    iceServers: vi.fn(async () => ice),
  };
  const hook = renderHook(() => useCall(fake.socket, deps));
  /** Lets the promises of the hook finish. */
  const settle = () => act(async () => {});
  const signals = () =>
    fake.emitted
      .filter((e) => e.event === 'call:signal')
      .map((e) => (e.payload as { signal: CallSignal }).signal);
  return { ...hook, ...fake, stream, deps, settle, signals };
}

describe('useCall', () => {
  beforeEach(() => {
    FakePeer.last = null;
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-0000-0000-000000000001');
  });
  afterEach(() => vi.restoreAllMocks());

  it('calls: invites, sends an offer after the answer, and becomes active when connected', async () => {
    const { result, requests, serverEmit, settle, signals, deps } = setup();

    await act(() => result.current.start('c1', 'bob', 'video'));
    expect(deps.getUserMedia).toHaveBeenCalledWith({ audio: true, video: true });
    expect(requests[0]).toMatchObject({
      event: 'call:invite',
      payload: { conversationId: 'c1', kind: 'video' },
    });
    const callId = (requests[0]!.payload as { callId: string }).callId;
    act(() => requests[0]!.ack(null, { ok: true }));
    expect(result.current.call).toMatchObject({ phase: 'outgoing', peerId: 'bob' });

    serverEmit('call:accepted', { callId });
    await settle();
    const peer = FakePeer.last!;
    expect(peer.config).toEqual(ice);
    expect(peer.added.map((t) => t.kind)).toEqual(['audio', 'video']);
    expect(signals()).toEqual([{ type: 'offer', sdp: 'offer-sdp' }]);
    expect(result.current.call.phase).toBe('connecting');

    // A candidate before the answer waits until the answer arrives.
    serverEmit('call:signal', { callId, signal: { type: 'candidate', candidate } });
    await settle();
    expect(peer.candidates).toEqual([]);
    serverEmit('call:signal', { callId, signal: { type: 'answer', sdp: 'answer-sdp' } });
    await settle();
    expect(peer.remoteDescription).toEqual({ type: 'answer', sdp: 'answer-sdp' });
    expect(peer.candidates).toEqual([candidate]);

    peer.onicecandidate!({ candidate: { toJSON: () => candidate } });
    expect(signals().at(-1)).toEqual({ type: 'candidate', candidate });

    act(() => peer.setState('connected'));
    expect(result.current.call).toMatchObject({ phase: 'active', startedAt: expect.any(Number) });
  });

  it('answers: accepts, answers the offer, and shows the remote stream', async () => {
    const { result, requests, serverEmit, settle, signals } = setup();
    serverEmit('call:incoming', {
      callId: 'k1',
      conversationId: 'c1',
      kind: 'audio',
      callerId: 'bob',
    });
    expect(result.current.call).toMatchObject({ phase: 'incoming', peerId: 'bob', kind: 'audio' });

    await act(() => result.current.accept());
    expect(requests[0]).toMatchObject({ event: 'call:accept', payload: { callId: 'k1' } });
    act(() => requests[0]!.ack(null, { ok: true }));
    await settle();

    serverEmit('call:signal', { callId: 'k1', signal: { type: 'offer', sdp: 'offer-sdp' } });
    await settle();
    expect(signals()).toEqual([{ type: 'answer', sdp: 'answer-sdp' }]);

    const remote = new FakeStream([new FakeTrack('audio')]);
    act(() => FakePeer.last!.ontrack!({ streams: [remote] }));
    expect(result.current.remoteStream).toBe(remote);
  });

  it('declines an incoming call, and ignores a second call while busy', async () => {
    const { result, emitted, serverEmit } = setup();
    serverEmit('call:incoming', {
      callId: 'k1',
      conversationId: 'c1',
      kind: 'audio',
      callerId: 'bob',
    });
    serverEmit('call:incoming', {
      callId: 'k2',
      conversationId: 'c2',
      kind: 'audio',
      callerId: 'eve',
    });
    expect(result.current.call).toMatchObject({ callId: 'k1' });

    act(() => result.current.decline());

    expect(emitted).toEqual([{ event: 'call:decline', payload: { callId: 'k1' } }]);
    expect(result.current.call.phase).toBe('idle');
  });

  it('hangs up: tells the server, stops the camera and closes the connection', async () => {
    const { result, requests, emitted, serverEmit, settle, stream } = setup();
    await act(() => result.current.start('c1', 'bob', 'video'));
    const callId = (requests[0]!.payload as { callId: string }).callId;
    act(() => requests[0]!.ack(null, { ok: true }));
    serverEmit('call:accepted', { callId });
    await settle();

    act(() => result.current.hangUp());
    await settle();

    expect(emitted.at(-1)).toEqual({ event: 'call:end', payload: { callId } });
    expect(stream.tracks.every((t) => t.stop.mock.calls.length === 1)).toBe(true);
    expect(FakePeer.last!.close).toHaveBeenCalled();
    expect(result.current.call.phase).toBe('idle');
  });

  it('shows why the other side ended the call, then goes back to idle', async () => {
    vi.useFakeTimers();
    try {
      const { result, serverEmit } = setup();
      serverEmit('call:incoming', {
        callId: 'k1',
        conversationId: 'c1',
        kind: 'audio',
        callerId: 'bob',
      });

      serverEmit('call:ended', { callId: 'k1', reason: 'missed' });
      expect(result.current.call).toMatchObject({ phase: 'ended', reason: 'missed' });

      act(() => vi.advanceTimersByTime(5000));
      expect(result.current.call.phase).toBe('idle');
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends with "busy" or the server error when the invite is refused', async () => {
    const { result, requests, stream } = setup();
    await act(() => result.current.start('c1', 'bob', 'audio'));

    act(() => requests[0]!.ack(null, { ok: false, error: 'The other person is in another call' }));

    expect(result.current.call).toMatchObject({
      phase: 'ended',
      reason: 'busy',
    });
    expect(stream.tracks.every((t) => t.stop.mock.calls.length === 1)).toBe(true);
  });

  it('ends with "media" when the browser gives no microphone', async () => {
    const { result, requests } = setup({ denyMedia: true });

    await act(() => result.current.start('c1', 'bob', 'audio'));

    expect(requests).toEqual([]);
    expect(result.current.call).toMatchObject({ phase: 'ended', reason: 'media' });
  });

  it('mutes the microphone and turns the camera off', async () => {
    const { result, stream } = setup();
    await act(() => result.current.start('c1', 'bob', 'video'));

    act(() => result.current.toggleMute());
    act(() => result.current.toggleCamera());

    expect(result.current.muted).toBe(true);
    expect(result.current.cameraOff).toBe(true);
    expect(stream.tracks.map((t) => t.enabled)).toEqual([false, false]);
  });
});
