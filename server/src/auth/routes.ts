import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router, type Request, type Response } from 'express';
import type { ApiError, AuthResponse, PublicUser, UserSummary } from '@letschat/shared';
import { REFRESH_COOKIE, clearAuthCookies, setAuthCookies } from './cookies.js';
import { requireAuth } from './middleware.js';
import { createRateLimiter, rateLimit, RATE_LIMITS } from '../rateLimit.js';
import { EmailTakenError, type AuthStore, type UserRecord } from './store.js';
import { REFRESH_TOKEN_TTL_SECONDS, type TokenService } from './tokens.js';
import { fieldErrors, loginSchema, profileSchema, registerSchema } from './validation.js';

export interface AuthDeps {
  store: AuthStore;
  tokens: TokenService;
  bcryptRounds: number;
  /** Send cookies only over HTTPS. True in production. */
  secureCookies: boolean;
  /** Called after a display name change, so that contacts can get the new name at once. */
  onProfileUpdated?: (user: UserSummary) => Promise<void> | void;
  /** Called after a logout ends a session, for example to close the sockets of the session. */
  onLoggedOut?: (sessionId: string) => void;
}

const INVALID_CREDENTIALS: ApiError = { error: 'Invalid email or password' };
const UNAUTHORIZED: ApiError = { error: 'Not logged in' };

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt.toISOString(),
  };
}

export function createAuthRouter(deps: AuthDeps): Router {
  const { store, tokens, secureCookies } = deps;
  const router = Router();

  // Compared when the email is unknown, so that the response time does not show which emails exist.
  const dummyHash = bcrypt.hashSync(randomUUID(), deps.bcryptRounds);

  function refreshExpiry(): Date {
    return new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000);
  }

  async function startSession(res: Response, user: UserRecord): Promise<void> {
    const tokenId = randomUUID();
    const session = await store.createSession({
      userId: user.id,
      tokenId,
      expiresAt: refreshExpiry(),
    });
    setAuthCookies(
      res,
      {
        access: tokens.signAccess(user.id, session.id),
        refresh: tokens.signRefresh({ sessionId: session.id, tokenId }),
      },
      secureCookies,
    );
  }

  function sendUser(res: Response, user: UserRecord, status = 200): void {
    const body: AuthResponse = { user: toPublicUser(user) };
    res.status(status).json(body);
  }

  const loginLimiter = createRateLimiter(RATE_LIMITS.login);
  const loginAddressLimiter = createRateLimiter(RATE_LIMITS.loginPerAddress);
  const registerLimiter = createRateLimiter(RATE_LIMITS.register);
  const emailOf = (req: Request) =>
    typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';

  router.post(
    '/register',
    rateLimit(registerLimiter, (req) => req.ip ?? ''),
    async (req: Request, res: Response) => {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: 'Invalid input', fields: fieldErrors(parsed.error) } satisfies ApiError);
        return;
      }
      const { email, password, displayName } = parsed.data;

      let user: UserRecord;
      try {
        const passwordHash = await bcrypt.hash(password, deps.bcryptRounds);
        user = await store.createUser({ email, displayName, passwordHash });
      } catch (err) {
        if (err instanceof EmailTakenError) {
          res
            .status(409)
            .json({ error: err.message, fields: { email: err.message } } satisfies ApiError);
          return;
        }
        throw err;
      }

      await startSession(res, user);
      sendUser(res, user, 201);
    },
  );

  router.post(
    '/login',
    rateLimit(loginAddressLimiter, (req) => req.ip ?? ''),
    rateLimit(loginLimiter, (req) => `${req.ip ?? ''}|${emailOf(req)}`),
    async (req: Request, res: Response) => {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: 'Invalid input', fields: fieldErrors(parsed.error) } satisfies ApiError);
        return;
      }
      const { email, password } = parsed.data;

      const user = await store.findUserByEmail(email);
      const matches = await bcrypt.compare(password, user?.passwordHash ?? dummyHash);
      if (!user || !matches) {
        res.status(401).json(INVALID_CREDENTIALS);
        return;
      }

      await startSession(res, user);
      sendUser(res, user);
    },
  );

  router.post('/refresh', async (req: Request, res: Response) => {
    const claims = tokens.verifyRefresh(req.cookies?.[REFRESH_COOKIE]);
    const session = claims ? await store.findSession(claims.sessionId) : null;

    if (!claims || !session || session.expiresAt.getTime() <= Date.now()) {
      clearAuthCookies(res, secureCookies);
      res.status(401).json(UNAUTHORIZED);
      return;
    }

    // An old refresh token was used again: it was possibly stolen, so end the session.
    if (session.tokenId !== claims.tokenId) {
      await store.deleteSession(session.id);
      clearAuthCookies(res, secureCookies);
      res.status(401).json(UNAUTHORIZED);
      return;
    }

    const user = await store.findUserById(session.userId);
    if (!user) {
      await store.deleteSession(session.id);
      clearAuthCookies(res, secureCookies);
      res.status(401).json(UNAUTHORIZED);
      return;
    }

    const tokenId = randomUUID();
    await store.rotateSession(session.id, tokenId, refreshExpiry());
    setAuthCookies(
      res,
      {
        access: tokens.signAccess(user.id, session.id),
        refresh: tokens.signRefresh({ sessionId: session.id, tokenId }),
      },
      secureCookies,
    );
    sendUser(res, user);
  });

  router.post('/logout', async (req: Request, res: Response) => {
    const claims = tokens.verifyRefresh(req.cookies?.[REFRESH_COOKIE]);
    if (claims) {
      await store.deleteSession(claims.sessionId);
      deps.onLoggedOut?.(claims.sessionId);
    }
    clearAuthCookies(res, secureCookies);
    res.status(204).end();
  });

  router.get('/me', requireAuth(tokens), async (_req: Request, res: Response) => {
    const user = await store.findUserById(res.locals.userId as string);
    if (!user) {
      res.status(401).json(UNAUTHORIZED);
      return;
    }
    sendUser(res, user);
  });

  router.patch('/me', requireAuth(tokens), async (req: Request, res: Response) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: 'Invalid input', fields: fieldErrors(parsed.error) } satisfies ApiError);
      return;
    }
    const user = await store.updateDisplayName(
      res.locals.userId as string,
      parsed.data.displayName,
    );
    if (!user) {
      res.status(401).json(UNAUTHORIZED);
      return;
    }
    try {
      await deps.onProfileUpdated?.({ id: user.id, displayName: user.displayName });
    } catch (err) {
      // The name is saved. Contacts get it on their next reload.
      console.warn(`[auth] profile update notification failed for user ${user.id}:`, err);
    }
    sendUser(res, user);
  });

  return router;
}
