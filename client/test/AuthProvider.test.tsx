import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '@/auth/AuthProvider';
import { ApiRequestError, authApi, refreshSession } from '@/lib/api';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    authApi: {
      me: vi.fn(),
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(),
      updateProfile: vi.fn(),
    },
    refreshSession: vi.fn(),
  };
});

const user = {
  id: 'u1',
  email: 'alice@example.com',
  displayName: 'Alice',
  createdAt: '2026-01-01T00:00:00.000Z',
};
const notLoggedIn = () => new ApiRequestError(401, { error: 'Not logged in' });
const unreachable = () => new ApiRequestError(0, { error: 'Cannot reach the server' });

function renderAuth() {
  return renderHook(() => useAuth(), { wrapper: AuthProvider });
}

describe('AuthProvider', () => {
  beforeEach(() => vi.clearAllMocks());

  it('is loading, then has the user when the session is valid', async () => {
    vi.mocked(authApi.me).mockResolvedValue({ user });
    const { result } = renderAuth();

    expect(result.current.state.status).toBe('loading');
    await waitFor(() => expect(result.current.state).toEqual({ status: 'authenticated', user }));
  });

  it('becomes guest when there is no session', async () => {
    vi.mocked(authApi.me).mockRejectedValue(notLoggedIn());
    const { result } = renderAuth();

    await waitFor(() => expect(result.current.state.status).toBe('guest'));
  });

  it('logs in and logs out', async () => {
    vi.mocked(authApi.me).mockRejectedValue(notLoggedIn());
    vi.mocked(authApi.login).mockResolvedValue({ user });
    vi.mocked(authApi.logout).mockResolvedValue(undefined);
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.state.status).toBe('guest'));

    await act(() => result.current.login({ email: user.email, password: 'secret-pw' }));
    expect(result.current.state).toEqual({ status: 'authenticated', user });

    await act(() => result.current.logout());
    expect(result.current.state.status).toBe('guest');
  });

  it('becomes guest when a session renewal fails', async () => {
    vi.mocked(authApi.me).mockResolvedValue({ user });
    vi.mocked(refreshSession).mockResolvedValue(false);
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.state.status).toBe('authenticated'));

    let renewed: boolean | undefined;
    await act(async () => {
      renewed = await result.current.renewSession();
    });
    expect(renewed).toBe(false);
    expect(result.current.state.status).toBe('guest');
  });

  it('shows "offline" when the server cannot be reached at the start, and tries again', async () => {
    vi.mocked(authApi.me).mockRejectedValueOnce(unreachable()).mockResolvedValueOnce({ user });
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.state.status).toBe('offline'));

    await act(() => result.current.retry());

    expect(result.current.state).toEqual({ status: 'authenticated', user });
  });

  it('stays logged in when a renewal cannot reach the server', async () => {
    vi.mocked(authApi.me).mockResolvedValue({ user });
    vi.mocked(refreshSession).mockRejectedValue(unreachable());
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.state.status).toBe('authenticated'));

    let renewed: boolean | undefined;
    await act(async () => {
      renewed = await result.current.renewSession();
    });
    expect(renewed).toBe(false);
    expect(result.current.state.status).toBe('authenticated');
  });

  it('updates the user after a profile change', async () => {
    vi.mocked(authApi.me).mockResolvedValue({ user });
    vi.mocked(authApi.updateProfile).mockResolvedValue({
      user: { ...user, displayName: 'Alice Smith' },
    });
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.state.status).toBe('authenticated'));

    await act(() => result.current.updateProfile('Alice Smith'));

    expect(authApi.updateProfile).toHaveBeenCalledWith({ displayName: 'Alice Smith' });
    expect(result.current.state).toEqual({
      status: 'authenticated',
      user: { ...user, displayName: 'Alice Smith' },
    });
  });
});
