import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { useAuth } from '@/auth/AuthProvider';

vi.mock('@/auth/AuthProvider', () => ({ useAuth: vi.fn() }));
vi.mock('@/components/ChatShell', () => ({ ChatShell: () => null }));

function renderWith(status: 'offline' | 'guest') {
  const retry = vi.fn();
  vi.mocked(useAuth).mockReturnValue({
    state: { status },
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    updateProfile: vi.fn(),
    renewSession: vi.fn(),
    retry,
  });
  render(<App />);
  return retry;
}

describe('App', () => {
  it('says that the server cannot be reached, instead of the login form, and tries again', () => {
    const retry = renderWith('offline');

    expect(screen.getByRole('alert')).toHaveTextContent('Cannot reach the server');
    expect(screen.queryByRole('button', { name: /log in/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });
});
