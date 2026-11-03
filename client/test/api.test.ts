import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiRequestError,
  authApi,
  isUnreachable,
  refreshSession,
  SERVER_UNREACHABLE,
} from '@/lib/api';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const user = {
  id: 'u1',
  email: 'alice@example.com',
  displayName: 'Alice',
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('api', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  const calledPaths = () => fetchMock.mock.calls.map(([path]) => path);

  it('sends JSON and returns the parsed body', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { user }));
    const res = await authApi.login({ email: user.email, password: 'secret-pw' });

    expect(res.user).toEqual(user);
    const [, init] = fetchMock.mock.calls[0]!;
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init?.body as string)).toEqual({ email: user.email, password: 'secret-pw' });
  });

  it('throws ApiRequestError with the status and field messages', async () => {
    fetchMock.mockResolvedValueOnce(
      json(409, { error: 'Email is already registered', fields: { email: 'taken' } }),
    );
    const err = await authApi
      .register({ email: user.email, password: 'secret-pw', displayName: 'Alice' })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({
      status: 409,
      message: 'Email is already registered',
      fields: { email: 'taken' },
    });
  });

  it('refreshes the session once and retries after a 401', async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { error: 'Not logged in' }))
      .mockResolvedValueOnce(json(200, { user }))
      .mockResolvedValueOnce(json(200, { user }));

    await expect(authApi.me()).resolves.toEqual({ user });
    expect(calledPaths()).toEqual(['/api/auth/me', '/api/auth/refresh', '/api/auth/me']);
  });

  it('gives up when the refresh fails', async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { error: 'Not logged in' }))
      .mockResolvedValueOnce(json(401, { error: 'Not logged in' }));

    await expect(authApi.me()).rejects.toMatchObject({ status: 401 });
    expect(calledPaths()).toEqual(['/api/auth/me', '/api/auth/refresh']);
  });

  it('sends one refresh request for parallel 401 responses', async () => {
    fetchMock.mockImplementation(async (path) =>
      path === '/api/auth/refresh' ? json(200, { user }) : json(401, { error: 'Not logged in' }),
    );

    await Promise.allSettled([authApi.me(), authApi.me()]);
    expect(calledPaths().filter((p) => p === '/api/auth/refresh')).toHaveLength(1);
  });

  it('does not try a refresh when log-in fails', async () => {
    fetchMock.mockResolvedValueOnce(json(401, { error: 'Invalid email or password' }));

    await expect(authApi.login({ email: user.email, password: 'wrong' })).rejects.toMatchObject({
      status: 401,
    });
    expect(calledPaths()).toEqual(['/api/auth/login']);
  });

  describe('when the server cannot be reached', () => {
    it('gives status 0 and a clear message for a network failure', async () => {
      fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

      const err = await authApi.login({ email: user.email, password: 'pw' }).catch((e) => e);

      expect(err).toBeInstanceOf(ApiRequestError);
      expect(err).toMatchObject({ status: 0, message: SERVER_UNREACHABLE });
      expect(isUnreachable(err)).toBe(true);
    });

    it('treats a 5xx answer without our JSON as unreachable, for example from a proxy', async () => {
      fetchMock.mockResolvedValueOnce(new Response('<html>Bad Gateway</html>', { status: 502 }));
      await expect(authApi.login({ email: user.email, password: 'pw' })).rejects.toMatchObject({
        status: 0,
      });
    });

    it('keeps a 500 error of our server', async () => {
      fetchMock.mockResolvedValueOnce(json(500, { error: 'Internal server error' }));
      await expect(authApi.login({ email: user.email, password: 'pw' })).rejects.toMatchObject({
        status: 500,
        message: 'Internal server error',
      });
    });

    it('does not report a refresh as failed, so that the session stays', async () => {
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
      await expect(refreshSession()).rejects.toMatchObject({ status: 0 });
    });
  });
});
