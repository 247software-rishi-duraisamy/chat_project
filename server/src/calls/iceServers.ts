import { createHmac } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { IceServersResponse } from '@letschat/shared';
import { requireAuth } from '../auth/middleware.js';
import type { TokenService } from '../auth/tokens.js';

export interface IceConfig {
  stunUrls: string[];
  /** Empty for no TURN server. */
  turnUrls: string[];
  /** The static-auth-secret of coturn. */
  turnSecret: string;
}

/** A TURN key works for this time. A call that is open keeps its relay after the end. */
const TURN_KEY_TTL_SECONDS = 6 * 60 * 60;

/**
 * The STUN and TURN servers for a user, with a TURN key in the coturn "REST API" format:
 * the user name is "expiry:userId" and the password is the HMAC-SHA1 of it with the shared secret.
 * @param nowMs The clock, for tests.
 */
export function iceServersFor(
  userId: string,
  config: IceConfig,
  nowMs = Date.now(),
): IceServersResponse {
  const iceServers: IceServersResponse['iceServers'] = [{ urls: config.stunUrls }];
  if (config.turnUrls.length > 0) {
    const username = `${Math.floor(nowMs / 1000) + TURN_KEY_TTL_SECONDS}:${userId}`;
    const credential = createHmac('sha1', config.turnSecret).update(username).digest('base64');
    iceServers.push({ urls: config.turnUrls, username, credential });
  }
  return { iceServers };
}

/** GET /api/calls/ice-servers */
export function createCallRouter(deps: { tokens: TokenService; ice: IceConfig }): Router {
  const router = Router();
  router.use(requireAuth(deps.tokens));
  router.get('/ice-servers', (_req: Request, res: Response) => {
    const body: IceServersResponse = iceServersFor(res.locals.userId as string, deps.ice);
    res.json(body);
  });
  return router;
}
