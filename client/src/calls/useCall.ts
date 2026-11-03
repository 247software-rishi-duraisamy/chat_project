import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CALL_BUSY_ERROR,
  type CallEndedEvent,
  type CallEndReason,
  type CallIdPayload,
  type CallKind,
  type CallSignal,
  type CallSignalPayload,
  type IceServersResponse,
  type IncomingCallEvent,
} from '@letschat/shared';
import { chatApi } from '@/lib/chatApi';
import type { ChatSocket } from '@/lib/socket';

/** After this time without an acknowledgement, a call request counts as failed. */
const REQUEST_TIMEOUT_MS = 10_000;
/** The end screen shows for this time. */
const ENDED_SHOW_MS = 3_000;

export interface CallInfo {
  callId: string;
  conversationId: string;
  /** The other person. */
  peerId: string;
  kind: CallKind;
  /** "outgoing" when you called. */
  direction: 'outgoing' | 'incoming';
}

/** Why the call ended. "media": no microphone or camera. "failed": no connection. */
export type CallEndCause = CallEndReason | 'media' | 'failed' | 'error';

export type CallState =
  | { phase: 'idle' }
  | ({ phase: 'outgoing' | 'incoming' | 'connecting' } & CallInfo)
  | ({ phase: 'active'; startedAt: number } & CallInfo)
  | ({ phase: 'ended'; reason: CallEndCause; error?: string } & CallInfo);

/** The browser functions that the hook uses. Tests give fakes. */
export interface CallDeps {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  createPeer(config: RTCConfiguration): RTCPeerConnection;
  iceServers(): Promise<IceServersResponse>;
}

const browserDeps: CallDeps = {
  getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
  createPeer: (config) => new RTCPeerConnection(config),
  iceServers: () => chatApi.iceServers(),
};

const IDLE: CallState = { phase: 'idle' };

const infoOf = (call: CallState): CallInfo | null =>
  call.phase === 'idle'
    ? null
    : {
        callId: call.callId,
        conversationId: call.conversationId,
        peerId: call.peerId,
        kind: call.kind,
        direction: call.direction,
      };

/**
 * One call at a time, with WebRTC between the browsers. The socket rings the other person and
 * passes the WebRTC data. The caller sends the offer after the answer.
 */
export function useCall(socket: ChatSocket, deps: CallDeps = browserDeps) {
  const [call, setCall] = useState<CallState>(IDLE);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);

  // The socket listeners and the WebRTC callbacks read the current values from refs.
  const callRef = useRef<CallState>(IDLE);
  const depsRef = useRef(deps);
  const streamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<Promise<RTCPeerConnection> | null>(null);
  const iceRef = useRef<Promise<RTCConfiguration> | null>(null);
  /** Candidates that arrive before the remote description. */
  const pendingRef = useRef<RTCIceCandidateInit[]>([]);

  const update = useCallback((next: CallState) => {
    callRef.current = next;
    setCall(next);
  }, []);

  const isCurrent = (callId: string) => infoOf(callRef.current)?.callId === callId;

  /** Stops the microphone and the camera, and closes the connection. */
  const release = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void peerRef.current?.then((peer) => peer.close());
    peerRef.current = null;
    pendingRef.current = [];
    setLocalStream(null);
    setRemoteStream(null);
    setMuted(false);
    setCameraOff(false);
  }, []);

  /** Ends the call and shows the reason for a moment. */
  const finish = useCallback(
    (reason: CallEndCause, error?: string) => {
      const info = infoOf(callRef.current);
      release();
      update(info ? { ...info, phase: 'ended', reason, ...(error && { error }) } : IDLE);
    },
    [release, update],
  );

  const sendSignal = useCallback(
    (callId: string, signal: CallSignal) => socket.emit('call:signal', { callId, signal }),
    [socket],
  );

  /** Asks for the microphone, and the camera for a video call. */
  const openMedia = useCallback(async (kind: CallKind) => {
    const stream = await depsRef.current.getUserMedia({ audio: true, video: kind === 'video' });
    streamRef.current = stream;
    setLocalStream(stream);
    return stream;
  }, []);

  const loadIceServers = useCallback(() => {
    iceRef.current = depsRef.current.iceServers().then(
      ({ iceServers }) => ({ iceServers }),
      // Without the list, a direct connection can still work, for example on the same network.
      () => ({}),
    );
  }, []);

  /** Creates the connection with the local tracks. The answer or the offer comes later. */
  const startPeer = useCallback(
    (callId: string) => {
      peerRef.current = (async () => {
        const peer = depsRef.current.createPeer((await iceRef.current) ?? {});
        const stream = streamRef.current;
        stream?.getTracks().forEach((track) => peer.addTrack(track, stream));
        peer.onicecandidate = (event) => {
          if (!event.candidate) return;
          const c = event.candidate.toJSON();
          sendSignal(callId, {
            type: 'candidate',
            candidate: {
              candidate: c.candidate ?? '',
              sdpMid: c.sdpMid ?? null,
              sdpMLineIndex: c.sdpMLineIndex ?? null,
              ...(c.usernameFragment && { usernameFragment: c.usernameFragment }),
            },
          });
        };
        peer.ontrack = (event) => setRemoteStream(event.streams[0] ?? null);
        peer.onconnectionstatechange = () => {
          const current = callRef.current;
          if (!isCurrent(callId)) return;
          if (peer.connectionState === 'connected' && current.phase === 'connecting') {
            update({ ...infoOf(current)!, phase: 'active', startedAt: Date.now() });
          }
          if (peer.connectionState === 'failed') {
            socket.emit('call:end', { callId });
            finish('failed');
          }
        };
        return peer;
      })();
      return peerRef.current;
    },
    [socket, sendSignal, update, finish],
  );

  const flushCandidates = async (peer: RTCPeerConnection) => {
    const pending = pendingRef.current;
    pendingRef.current = [];
    for (const candidate of pending) await peer.addIceCandidate(candidate);
  };

  /** Calls the other member of a direct conversation. */
  const start = useCallback(
    async (conversationId: string, peerId: string, kind: CallKind) => {
      if (callRef.current.phase !== 'idle' && callRef.current.phase !== 'ended') return;
      const callId = crypto.randomUUID();
      update({ phase: 'outgoing', callId, conversationId, peerId, kind, direction: 'outgoing' });
      loadIceServers();
      try {
        await openMedia(kind);
      } catch {
        finish('media');
        return;
      }
      // The user can cancel while the browser asks for the permission.
      if (!isCurrent(callId)) return release();
      socket
        .timeout(REQUEST_TIMEOUT_MS)
        .emit('call:invite', { callId, conversationId, kind }, (err, result) => {
          if (!isCurrent(callId)) return;
          if (err || !result) return finish('error', 'The server did not answer.');
          if (!result.ok) finish(result.error === CALL_BUSY_ERROR ? 'busy' : 'error', result.error);
        });
    },
    [socket, update, loadIceServers, openMedia, finish, release],
  );

  /** Answers the incoming call. */
  const accept = useCallback(async () => {
    const current = callRef.current;
    if (current.phase !== 'incoming') return;
    const { callId, kind } = current;
    loadIceServers();
    try {
      await openMedia(kind);
    } catch {
      socket.emit('call:decline', { callId });
      finish('media');
      return;
    }
    if (!isCurrent(callId)) return release();
    socket.timeout(REQUEST_TIMEOUT_MS).emit('call:accept', { callId }, (err, result) => {
      if (!isCurrent(callId)) return;
      if (err || !result?.ok)
        return finish('error', result?.ok === false ? result.error : undefined);
      update({ ...current, phase: 'connecting' });
      void startPeer(callId);
    });
  }, [socket, loadIceServers, openMedia, finish, release, update, startPeer]);

  const decline = useCallback(() => {
    const current = callRef.current;
    if (current.phase !== 'incoming') return;
    socket.emit('call:decline', { callId: current.callId });
    update(IDLE);
  }, [socket, update]);

  /** Hangs up, or stops calling before an answer. */
  const hangUp = useCallback(() => {
    const info = infoOf(callRef.current);
    if (!info || callRef.current.phase === 'ended') return;
    socket.emit('call:end', { callId: info.callId });
    release();
    update(IDLE);
  }, [socket, release, update]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    streamRef.current?.getAudioTracks().forEach((track) => (track.enabled = !next));
    setMuted(next);
  }, [muted]);

  const toggleCamera = useCallback(() => {
    const next = !cameraOff;
    streamRef.current?.getVideoTracks().forEach((track) => (track.enabled = !next));
    setCameraOff(next);
  }, [cameraOff]);

  useEffect(() => {
    const onIncoming = (event: IncomingCallEvent) => {
      // The server rings only a user without a call. Another tab can still have one.
      if (callRef.current.phase !== 'idle' && callRef.current.phase !== 'ended') return;
      const { callId, conversationId, kind, callerId } = event;
      update({
        phase: 'incoming',
        callId,
        conversationId,
        peerId: callerId,
        kind,
        direction: 'incoming',
      });
    };

    const onAccepted = async ({ callId }: CallIdPayload) => {
      const current = callRef.current;
      if (!isCurrent(callId) || current.phase !== 'outgoing') return;
      update({ ...current, phase: 'connecting' });
      try {
        const peer = await startPeer(callId);
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        if (isCurrent(callId)) sendSignal(callId, { type: 'offer', sdp: offer.sdp ?? '' });
      } catch (err) {
        console.warn('[call] could not start the connection', err);
        socket.emit('call:end', { callId });
        finish('failed');
      }
    };

    const onSignal = async ({ callId, signal }: CallSignalPayload) => {
      if (!isCurrent(callId)) return;
      const peer = await peerRef.current;
      if (!peer || !isCurrent(callId)) return;
      try {
        if (signal.type === 'candidate') {
          if (peer.remoteDescription) await peer.addIceCandidate(signal.candidate);
          else pendingRef.current.push(signal.candidate);
          return;
        }
        await peer.setRemoteDescription({ type: signal.type, sdp: signal.sdp });
        await flushCandidates(peer);
        if (signal.type === 'offer') {
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          sendSignal(callId, { type: 'answer', sdp: answer.sdp ?? '' });
        }
      } catch (err) {
        console.warn('[call] invalid WebRTC data', err);
        socket.emit('call:end', { callId });
        finish('failed');
      }
    };

    const onEnded = ({ callId, reason }: CallEndedEvent) => {
      if (!isCurrent(callId)) return;
      // Another tab answered or refused: this tab has nothing to show.
      if (reason === 'handled-elsewhere') {
        release();
        update(IDLE);
        return;
      }
      finish(reason);
    };

    // The server ends the calls of a socket that disconnects.
    const onDisconnect = () => {
      if (callRef.current.phase !== 'idle' && callRef.current.phase !== 'ended') {
        finish('disconnected');
      }
    };

    socket.on('call:incoming', onIncoming);
    socket.on('call:accepted', onAccepted);
    socket.on('call:signal', onSignal);
    socket.on('call:ended', onEnded);
    socket.on('disconnect', onDisconnect);
    return () => {
      socket.off('call:incoming', onIncoming);
      socket.off('call:accepted', onAccepted);
      socket.off('call:signal', onSignal);
      socket.off('call:ended', onEnded);
      socket.off('disconnect', onDisconnect);
    };
  }, [socket, update, startPeer, sendSignal, finish, release]);

  // The end screen goes away by itself.
  useEffect(() => {
    if (call.phase !== 'ended') return;
    const timer = setTimeout(() => update(IDLE), ENDED_SHOW_MS);
    return () => clearTimeout(timer);
  }, [call, update]);

  // A page that closes during a call hangs up.
  useEffect(
    () => () => {
      const info = infoOf(callRef.current);
      if (info && callRef.current.phase !== 'ended')
        socket.emit('call:end', { callId: info.callId });
      release();
    },
    [socket, release],
  );

  return {
    call,
    localStream,
    remoteStream,
    muted,
    cameraOff,
    start,
    accept,
    decline,
    hangUp,
    toggleMute,
    toggleCamera,
  };
}
