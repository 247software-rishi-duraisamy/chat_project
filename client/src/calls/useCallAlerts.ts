import { useEffect, useRef, useState } from 'react';
import type { CallState } from '@/calls/useCall';
import { createRinger, RINGBACK, RINGTONE, type Ringer } from '@/calls/ringer';

/** The browser functions that the hook uses. Tests give fakes. */
export interface CallAlertDeps {
  ringer: Ringer;
  /** Shows a browser notification, or returns null when the user did not allow notifications. */
  notify(title: string, options: NotificationOptions): Notification | null;
}

const browserNotify: CallAlertDeps['notify'] = (title, options) =>
  typeof Notification !== 'undefined' && Notification.permission === 'granted'
    ? new Notification(title, options)
    : null;

/**
 * Rings for an incoming call, and plays a quiet tone while your call waits for an answer.
 * When you cannot see the page, an incoming call also shows a browser notification.
 * Calls ring also in muted conversations: a mute stops only the message notifications.
 * @param call The call state from useCall.
 * @param peerName The name of the other person, for the notification.
 */
export function useCallAlerts(call: CallState, peerName: string, deps?: CallAlertDeps) {
  const [defaults] = useState<CallAlertDeps>(() => ({
    ringer: createRinger(),
    notify: browserNotify,
  }));
  const { ringer, notify } = deps ?? defaults;
  // The notification shows once for each call, so a late name does not show it again.
  const peerNameRef = useRef(peerName);
  useEffect(() => {
    peerNameRef.current = peerName;
  });

  const ringing = call.phase === 'incoming' || call.phase === 'outgoing' ? call : null;
  const phase = ringing?.phase ?? null;
  const callId = ringing?.callId ?? null;
  const kind = ringing?.kind ?? null;

  useEffect(() => {
    if (!phase) return;
    ringer.play(phase === 'incoming' ? RINGTONE : RINGBACK);
    return () => ringer.stop();
  }, [ringer, phase, callId]);

  useEffect(() => {
    if (phase !== 'incoming' || !callId) return;
    if (document.visibilityState === 'visible' && document.hasFocus()) return;
    const notification = notify(`Incoming ${kind === 'video' ? 'video' : 'voice'} call`, {
      body: peerNameRef.current,
      tag: `call:${callId}`,
      requireInteraction: true,
    });
    if (!notification) return;
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
    return () => notification.close();
  }, [notify, phase, callId, kind]);
}
