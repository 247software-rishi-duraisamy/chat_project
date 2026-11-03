import {
  CALL_BUSY_ERROR,
  CALL_RING_TIMEOUT_MS,
  type CallEndReason,
  type CallInvitePayload,
  type CallInviteResult,
  type CallKind,
  type CallSignal,
  type ServerToClientEvents,
} from '@letschat/shared';

type CallEvent = 'call:incoming' | 'call:accepted' | 'call:signal' | 'call:ended';
type Payload<E extends CallEvent> = Parameters<ServerToClientEvents[E]>[0];

/** A finished call, for the call history in the conversation. */
export interface CallOutcome {
  callId: string;
  conversationId: string;
  callerId: string;
  kind: CallKind;
  answered: boolean;
  /** The time from the answer to the end. 0 for a call without an answer. */
  durationMs: number;
}

export interface CallDeps {
  /** The other member of a direct conversation of the user, or null. */
  directPeer(conversationId: string, userId: string): Promise<string | null>;
  /** Sends to all tabs of a user, except one tab. */
  toUser<E extends CallEvent>(
    userId: string,
    event: E,
    payload: Payload<E>,
    exceptSocketId?: string,
  ): void;
  toSocket<E extends CallEvent>(socketId: string, event: E, payload: Payload<E>): void;
  onFinished?(outcome: CallOutcome): void;
}

interface Call {
  id: string;
  conversationId: string;
  kind: CallKind;
  callerId: string;
  calleeId: string;
  /** The tab that called. Only this tab and the answering tab take part. */
  callerSocket: string;
  /** The tab that answered. Null while the call rings. */
  calleeSocket: string | null;
  answeredAt: number | null;
  ringTimer: ReturnType<typeof setTimeout> | null;
}

const refused = (error: string): CallInviteResult => ({ ok: false, error });

/**
 * The state of the calls. The browsers connect directly with WebRTC; the server only rings,
 * passes the WebRTC data between the two tabs of a call, and ends calls. Each user has at most
 * one call. The state is in the memory of this process.
 */
export function createCallService(deps: CallDeps) {
  const calls = new Map<string, Call>();
  /** user id → the id of the call of the user. */
  const callOfUser = new Map<string, string>();

  function finish(call: Call) {
    if (call.ringTimer) clearTimeout(call.ringTimer);
    calls.delete(call.id);
    callOfUser.delete(call.callerId);
    callOfUser.delete(call.calleeId);
    deps.onFinished?.({
      callId: call.id,
      conversationId: call.conversationId,
      callerId: call.callerId,
      kind: call.kind,
      answered: call.answeredAt !== null,
      durationMs: call.answeredAt === null ? 0 : Date.now() - call.answeredAt,
    });
  }

  const ended = (call: Call, reason: CallEndReason) => ({ callId: call.id, reason });

  /** The other tab of an answered call, or null when the socket is not a tab of the call. */
  function otherSocket(call: Call, socketId: string): string | null {
    if (call.calleeSocket === null) return null;
    if (socketId === call.callerSocket) return call.calleeSocket;
    if (socketId === call.calleeSocket) return call.callerSocket;
    return null;
  }

  /** Ends a call because a tab of the call left it. */
  function leave(call: Call, socketId: string, reason: 'ended' | 'disconnected') {
    if (call.calleeSocket === null) {
      if (socketId !== call.callerSocket) return;
      // The caller stopped before an answer: for the called user, this is a missed call.
      deps.toUser(call.calleeId, 'call:ended', ended(call, 'missed'));
      return finish(call);
    }
    const other = otherSocket(call, socketId);
    if (!other) return;
    deps.toSocket(other, 'call:ended', ended(call, reason));
    finish(call);
  }

  return {
    /** Starts a call from one tab of the caller. All tabs of the other member ring. */
    async invite(
      socketId: string,
      userId: string,
      payload: CallInvitePayload,
    ): Promise<CallInviteResult> {
      const { callId, conversationId, kind } = payload;
      if (calls.has(callId)) return refused('This call exists already');
      const calleeId = await deps.directPeer(conversationId, userId);
      if (!calleeId) return refused('Calls work only in direct conversations');
      if (callOfUser.has(userId)) return refused('You are already in a call');
      if (callOfUser.has(calleeId)) return refused(CALL_BUSY_ERROR);

      const call: Call = {
        id: callId,
        conversationId,
        kind,
        callerId: userId,
        calleeId,
        callerSocket: socketId,
        calleeSocket: null,
        answeredAt: null,
        ringTimer: null,
      };
      call.ringTimer = setTimeout(() => {
        deps.toSocket(call.callerSocket, 'call:ended', ended(call, 'missed'));
        deps.toUser(call.calleeId, 'call:ended', ended(call, 'missed'));
        finish(call);
      }, CALL_RING_TIMEOUT_MS);
      calls.set(callId, call);
      callOfUser.set(userId, callId);
      callOfUser.set(calleeId, callId);

      deps.toUser(calleeId, 'call:incoming', { callId, conversationId, kind, callerId: userId });
      return { ok: true };
    },

    /** Answers a ringing call in one tab of the called user. */
    accept(socketId: string, userId: string, callId: string): CallInviteResult {
      const call = calls.get(callId);
      if (!call || call.calleeId !== userId || call.calleeSocket !== null) {
        return refused('The call is not available');
      }
      if (call.ringTimer) clearTimeout(call.ringTimer);
      call.ringTimer = null;
      call.calleeSocket = socketId;
      call.answeredAt = Date.now();
      deps.toSocket(call.callerSocket, 'call:accepted', { callId });
      deps.toUser(userId, 'call:ended', ended(call, 'handled-elsewhere'), socketId);
      return { ok: true };
    },

    /** Refuses a ringing call. Any tab of the called user can refuse. */
    decline(userId: string, callId: string): void {
      const call = calls.get(callId);
      if (!call || call.calleeId !== userId || call.calleeSocket !== null) return;
      deps.toSocket(call.callerSocket, 'call:ended', ended(call, 'declined'));
      deps.toUser(userId, 'call:ended', ended(call, 'handled-elsewhere'));
      finish(call);
    },

    /** Hangs up an answered call, or stops a call that rings. Only a tab of the call can do it. */
    end(socketId: string, callId: string): void {
      const call = calls.get(callId);
      if (call) leave(call, socketId, 'ended');
    },

    /** Passes WebRTC data to the other tab of an answered call. */
    signal(socketId: string, callId: string, signal: CallSignal): void {
      const call = calls.get(callId);
      const other = call ? otherSocket(call, socketId) : null;
      if (other) deps.toSocket(other, 'call:signal', { callId, signal });
    },

    /** Ends the calls of a tab that disconnected. */
    socketClosed(socketId: string): void {
      for (const call of [...calls.values()]) leave(call, socketId, 'disconnected');
    },
  };
}

export type CallService = ReturnType<typeof createCallService>;
