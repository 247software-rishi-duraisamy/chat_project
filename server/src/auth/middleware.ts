import type { RequestHandler } from 'express';
import type { ApiError } from '@letschat/shared';
import { ACCESS_COOKIE } from './cookies.js';
import type { TokenService } from './tokens.js';

/** Rejects the request with 401 unless it has a valid access token. Sets res.locals.userId. */
export function requireAuth(tokens: TokenService): RequestHandler {
  return (req, res, next) => {
    const userId = tokens.verifyAccess(req.cookies?.[ACCESS_COOKIE]);
    if (!userId) {
      res.status(401).json({ error: 'Not logged in' } satisfies ApiError);
      return;
    }
    res.locals.userId = userId;
    next();
  };
}
