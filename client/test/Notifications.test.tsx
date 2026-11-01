import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MuteButton, NotificationPrompt } from '@/components/Notifications';

describe('NotificationPrompt', () => {
  it('offers to turn on notifications while the browser has not asked', () => {
    const onEnable = vi.fn();
    const onDismiss = vi.fn();
    render(<NotificationPrompt permission="default" onEnable={onEnable} onDismiss={onDismiss} />);

    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));

    expect(onEnable).toHaveBeenCalled();
    expect(onDismiss).toHaveBeenCalled();
  });

  it.each(['granted', 'denied', 'unsupported'] as const)('shows nothing when %s', (permission) => {
    render(<NotificationPrompt permission={permission} onEnable={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull();
  });
});

describe('MuteButton', () => {
  it('shows the mute state and toggles it', () => {
    const onToggle = vi.fn();
    const { rerender } = render(<MuteButton muted={false} onToggle={onToggle} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mute notifications' }));
    expect(onToggle).toHaveBeenCalled();

    rerender(<MuteButton muted onToggle={onToggle} />);
    expect(screen.getByRole('button', { name: 'Unmute notifications' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
