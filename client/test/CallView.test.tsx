import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CallState } from '@/calls/useCall';
import { CallView, endText } from '@/components/CallView';

const info = {
  callId: 'k1',
  conversationId: 'c1',
  peerId: 'bob',
  kind: 'video' as const,
  direction: 'incoming' as const,
};

function renderCall(call: Exclude<CallState, { phase: 'idle' }>, extra = {}) {
  const handlers = {
    onAccept: vi.fn(),
    onDecline: vi.fn(),
    onHangUp: vi.fn(),
    onToggleMute: vi.fn(),
    onToggleCamera: vi.fn(),
  };
  render(
    <CallView
      call={call}
      peerName="Bob Smith"
      localStream={null}
      remoteStream={null}
      muted={false}
      cameraOff={false}
      {...handlers}
      {...extra}
    />,
  );
  return handlers;
}

describe('CallView', () => {
  afterEach(() => vi.useRealTimers());

  it('rings with Accept and Decline', () => {
    const { onAccept, onDecline } = renderCall({ ...info, phase: 'incoming' });

    expect(screen.getByRole('dialog', { name: 'Call with Bob Smith' })).toHaveTextContent(
      'Incoming video call',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(onAccept).toHaveBeenCalled();
    expect(onDecline).toHaveBeenCalled();
  });

  it('shows "Calling" with a Cancel button for an outgoing call', () => {
    const { onHangUp } = renderCall({ ...info, direction: 'outgoing', phase: 'outgoing' });
    expect(screen.getByText('Calling…')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onHangUp).toHaveBeenCalled();
  });

  it('shows the time and the controls of an active call', () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    const { onToggleMute, onToggleCamera, onHangUp } = renderCall(
      { ...info, phase: 'active', startedAt: 100_000 - 65_000 },
      { muted: true },
    );

    expect(screen.getByRole('timer')).toHaveTextContent('1:05');
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('timer')).toHaveTextContent('1:06');

    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn camera off' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hang up' }));
    expect(onToggleMute).toHaveBeenCalled();
    expect(onToggleCamera).toHaveBeenCalled();
    expect(onHangUp).toHaveBeenCalled();
  });

  it('has no camera button in a voice call', () => {
    renderCall({ ...info, kind: 'audio', phase: 'active', startedAt: Date.now() });
    expect(screen.queryByRole('button', { name: /camera/ })).toBeNull();
  });

  it('explains why a call ended', () => {
    renderCall({ ...info, direction: 'outgoing', phase: 'ended', reason: 'declined' });
    expect(screen.getByRole('status')).toHaveTextContent('Bob Smith declined the call');
  });
});

describe('endText', () => {
  it('words each reason for the person who called and the person who was called', () => {
    const out = { direction: 'outgoing' as const };
    const inc = { direction: 'incoming' as const };
    expect(endText({ ...out, reason: 'missed' }, 'Bob')).toBe('No answer');
    expect(endText({ ...inc, reason: 'missed' }, 'Bob')).toBe('Missed call from Bob');
    expect(endText({ ...out, reason: 'busy' }, 'Bob')).toBe('Bob is in another call');
    expect(endText({ ...out, reason: 'media' }, 'Bob')).toBe(
      'Allow the microphone (and the camera for video) to make calls',
    );
    expect(endText({ ...out, reason: 'error', error: 'Boom' }, 'Bob')).toBe('Boom');
  });
});
