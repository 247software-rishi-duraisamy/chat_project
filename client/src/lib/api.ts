import type {
  ApiError,
  AuthResponse,
  LoginRequest,
  RegisterRequest,
  UpdateProfileRequest,
} from '@letschat/shared';

export class ApiRequestError extends Error {
  readonly status: number;
  readonly fields: Record<string, string>;

  constructor(status: number, body: ApiError) {
    super(body.error);
    this.status = status;
    this.fields = body.fields ?? {};
  }
}

export const SERVER_UNREACHABLE = 'Cannot reach the server. Check your connection and try again.';

/** The status of an ApiRequestError when the server did not answer. */
const UNREACHABLE_STATUS = 0;

/** True for an error without an answer from the server: the network or the server is down. */
export const isUnreachable = (err: unknown) =>
  err instanceof ApiRequestError && err.status === UNREACHABLE_STATUS;

const unreachable = () => new ApiRequestError(UNREACHABLE_STATUS, { error: SERVER_UNREACHABLE });

/** The auth cookies are httpOnly, so the browser sends them and this code never sees them. */
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('Content-Type', 'application/json');

  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  } catch {
    // fetch fails only when no answer arrives.
    throw unreachable();
  }
  if (res.status === 204) return undefined as T;

  const body = (await res.json().catch(() => null)) as ApiError | null;
  // Our server always answers errors with JSON. A 5xx without it comes from a proxy, for example
  // the dev proxy when the server is down.
  if (!body && res.status >= 500) throw unreachable();
  if (!res.ok)
    throw new ApiRequestError(res.status, body ?? { error: res.statusText || 'Request failed' });
  return body as T;
}

let refreshing: Promise<boolean> | null = null;

/**
 * Gets new tokens with the refresh cookie. Parallel calls share one request.
 * @returns False when the session has ended.
 * @throws ApiRequestError when the server cannot be reached, because the session can still be valid.
 */
export function refreshSession(): Promise<boolean> {
  refreshing ??= request<AuthResponse>('/api/auth/refresh', { method: 'POST' })
    .then(
      () => true,
      (err: unknown) => {
        if (isUnreachable(err)) throw err;
        return false;
      },
    )
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/** For endpoints that need a login: after a 401, refreshes the tokens once and tries again. */
export async function authedRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  try {
    return await request<T>(path, init);
  } catch (err) {
    if (!(err instanceof ApiRequestError) || err.status !== 401) throw err;
    if (!(await refreshSession())) throw err;
    return request<T>(path, init);
  }
}

const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const authApi = {
  register: (input: RegisterRequest) => request<AuthResponse>('/api/auth/register', post(input)),
  login: (input: LoginRequest) => request<AuthResponse>('/api/auth/login', post(input)),
  logout: () => request<void>('/api/auth/logout', post()),
  me: () => authedRequest<AuthResponse>('/api/auth/me'),
  updateProfile: (input: UpdateProfileRequest) =>
    authedRequest<AuthResponse>('/api/auth/me', { method: 'PATCH', body: JSON.stringify(input) }),
};
