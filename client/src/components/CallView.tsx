import { useEffect, useRef, useState } from 'react';
import type { CallEndCause, CallInfo, CallState } from '@/calls/useCall';
import { avatarColor, clockTime, initials } from '@/chat/format';

/** The text of the end screen. */
export function endText(
  ended: { direction: CallInfo['direction']; reason: CallEndCause; error?: string },
  peerName: string,
): string {
  switch (ended.reason) {
    case 'ended':
      return 'Call ended';
    case 'declined':
      return `${peerName} declined the call`;
    case 'missed':
      return ended.direction === 'outgoing' ? 'No answer' : `Missed call from ${peerName}`;
    case 'busy':
      return `${peerName} is in another call`;
    case 'disconnected':
      return 'The connection was lost';
    case 'media':
      return 'Allow the microphone (and the camera for video) to make calls';
    case 'failed':
      return 'Could not connect the call';
    case 'handled-elsewhere':
      return 'The call continues in another tab';
    case 'error':
      return ended.error ?? 'The call failed';
  }
}

/** Shows a stream in a video or audio element. */
function useStream<T extends HTMLMediaElement>(stream: MediaStream | null) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return ref;
}

/** The time since the answer, as "1:05". */
function CallTimer({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span role="timer" className="tabular-nums">
      {clockTime(Math.max(0, now - startedAt))}
    </span>
  );
}

interface CallViewProps {
  call: Exclude<CallState, { phase: 'idle' }>;
  peerName: string;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  muted: boolean;
  cameraOff: boolean;
  onAccept(): void;
  onDecline(): void;
  onHangUp(): void;
  onToggleMute(): void;
  onToggleCamera(): void;
}

const roundButton =
  'flex h-14 w-14 items-center justify-center rounded-full text-2xl shadow-lg transition-colors';

/** The call screen above the app: ringing, the call itself, and the end. */
export function CallView({
  call,
  peerName,
  localStream,
  remoteStream,
  muted,
  cameraOff,
  onAccept,
  onDecline,
  onHangUp,
  onToggleMute,
  onToggleCamera,
}: CallViewProps) {
  const remoteVideo = useStream<HTMLVideoElement>(remoteStream);
  const remoteAudio = useStream<HTMLAudioElement>(remoteStream);
  const localVideo = useStream<HTMLVideoElement>(localStream);
  const video = call.kind === 'video';
  const live = call.phase === 'connecting' || call.phase === 'active';
  const showRemoteVideo = video && live && remoteStream !== null;

  const status =
    call.phase === 'incoming'
      ? `Incoming ${video ? 'video' : 'voice'} call`
      : call.phase === 'outgoing'
        ? 'Calling…'
        : call.phase === 'connecting'
          ? 'Connecting…'
          : null;

  return (
    <div
      role="dialog"
      aria-label={`Call with ${peerName}`}
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-slate-900 p-6 text-white"
    >
      {showRemoteVideo ? (
        <video
          ref={remoteVideo}
          autoPlay
          playsInline
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        // A voice call, or a video call before the picture arrives, plays the sound here.
        live && <audio ref={remoteAudio} autoPlay />
      )}

      <div className="relative z-10 mt-10 flex flex-col items-center gap-3 text-center">
        {!showRemoteVideo && (
          <span
            className={`flex h-24 w-24 items-center justify-center rounded-full text-3xl font-semibold ${avatarColor(call.peerId)}`}
          >
            {initials(peerName)}
          </span>
        )}
        <h2 className="text-xl font-semibold drop-shadow">{peerName}</h2>
        <p className="text-sm text-slate-300 drop-shadow">
          {status}
          {call.phase === 'active' && <CallTimer startedAt={call.startedAt} />}
        </p>
        {call.phase === 'ended' && (
          <p role="status" className="text-sm text-slate-200">
            {endText(call, peerName)}
          </p>
        )}
      </div>

      {video && localStream && live && (
        <video
          ref={localVideo}
          autoPlay
          playsInline
          muted
          className={`absolute right-4 bottom-28 z-10 w-32 rounded-xl border border-white/20 object-cover shadow-lg sm:w-48 ${
            cameraOff ? 'opacity-30' : ''
          }`}
        />
      )}

      <div className="relative z-10 mb-6 flex items-center gap-6">
        {call.phase === 'incoming' && (
          <>
            <button
              type="button"
              aria-label="Decline"
              onClick={onDecline}
              className={`${roundButton} bg-rose-600 hover:bg-rose-500`}
            >
              ✕
            </button>
            <button
              type="button"
              aria-label="Accept"
              onClick={onAccept}
              className={`${roundButton} bg-emerald-600 hover:bg-emerald-500`}
            >
              {video ? '🎥' : '📞'}
            </button>
          </>
        )}
        {call.phase === 'outgoing' && (
          <button
            type="button"
            aria-label="Cancel"
            onClick={onHangUp}
            className={`${roundButton} bg-rose-600 hover:bg-rose-500`}
          >
            ✕
          </button>
        )}
        {live && (
          <>
            <button
              type="button"
              aria-label={muted ? 'Unmute' : 'Mute'}
              aria-pressed={muted}
              onClick={onToggleMute}
              className={`${roundButton} ${muted ? 'bg-white text-slate-900' : 'bg-white/15 hover:bg-white/25'}`}
            >
              {muted ? '🔇' : '🎙️'}
            </button>
            {video && (
              <button
                type="button"
                aria-label={cameraOff ? 'Turn camera on' : 'Turn camera off'}
                aria-pressed={cameraOff}
                onClick={onToggleCamera}
                className={`${roundButton} ${cameraOff ? 'bg-white text-slate-900' : 'bg-white/15 hover:bg-white/25'}`}
              >
                {cameraOff ? '🚫' : '📷'}
              </button>
            )}
            <button
              type="button"
              aria-label="Hang up"
              onClick={onHangUp}
              className={`${roundButton} bg-rose-600 hover:bg-rose-500`}
            >
              ✕
            </button>
          </>
        )}
      </div>
    </div>
  );
}
