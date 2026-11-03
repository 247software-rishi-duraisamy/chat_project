/** Calls: 1:1 voice and video calls in direct conversations, with WebRTC between the browsers. */

export type CallKind = 'audio' | 'video';

/** Why a call ended. */
export type CallEndReason =
  /** The other person hung up. */
  | 'ended'
  /** The person who was called refused the call. */
  | 'declined'
  /** Nobody answered in time. */
  | 'missed'
  /** The other person is in another call. */
  | 'busy'
  /** Another tab of the same user answered or refused the call. */
  | 'handled-elsewhere'
  /** The other person lost the connection. */
  | 'disconnected';

/** WebRTC data that the browsers exchange through the server to set up the connection. */
export type CallSignal =
  | { type: 'offer' | 'answer'; sdp: string }
  | {
      type: 'candidate';
      candidate: {
        candidate: string;
        sdpMid: string | null;
        sdpMLineIndex: number | null;
        usernameFragment?: string | null;
      };
    };

export interface CallInvitePayload {
  /** A unique id from the caller's client. */
  callId: string;
  conversationId: string;
  kind: CallKind;
}

export interface IncomingCallEvent extends CallInvitePayload {
  callerId: string;
}

export interface CallIdPayload {
  callId: string;
}

export interface CallSignalPayload extends CallIdPayload {
  signal: CallSignal;
}

export interface CallEndedEvent extends CallIdPayload {
  reason: CallEndReason;
}

export type CallInviteResult = { ok: true } | { ok: false; error: string };

/** The answer of GET /api/calls/ice-servers: STUN and TURN servers, with short-lived TURN keys. */
export interface IceServersResponse {
  iceServers: { urls: string[]; username?: string; credential?: string }[];
}

/** The invite error when the other person is in another call. */
export const CALL_BUSY_ERROR = 'The other person is in another call';

/** A call that nobody answers ends after this time. */
export const CALL_RING_TIMEOUT_MS = 30_000;
export const CALL_ID_MAX_LENGTH = 64;
/** The longest SDP text that the server passes on. */
export const CALL_SDP_MAX_LENGTH = 20_000;

/**
 * The line in the conversation history for a finished call, for example "Video call · 1:05" or
 * "Missed voice call".
 */
export function callSummaryText(call: {
  kind: CallKind;
  answered: boolean;
  durationMs: number;
}): string {
  const name = call.kind === 'video' ? 'video call' : 'voice call';
  if (!call.answered) return `Missed ${name}`;
  const seconds = Math.floor(call.durationMs / 1000);
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return `${name[0]!.toUpperCase()}${name.slice(1)} · ${time}`;
}
