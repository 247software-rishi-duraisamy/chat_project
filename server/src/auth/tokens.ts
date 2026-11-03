import jwt from 'jsonwebtoken';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface RefreshClaims {
  sessionId: string;
  tokenId: string;
}

export interface AccessClaims {
  userId: string;
  /** The login session that issued the token. Null for a token without a session. */
  sessionId: string | null;
  /** The end of the token, in milliseconds since 1970. */
  expiresAt: number;
}

export interface TokenService {
  /** @param sessionId The login session, so that the end of the session can close its sockets. */
  signAccess(userId: string, sessionId?: string): string;
  /** Returns the user id, or null when the token is missing, expired or not valid. */
  verifyAccess(token: string | undefined): string | null;
  /** Returns the claims, or null when the token is missing, expired or not valid. */
  verifyAccessToken(token: string | undefined): AccessClaims | null;
  signRefresh(claims: RefreshClaims): string;
  verifyRefresh(token: string | undefined): RefreshClaims | null;
}

const ALGORITHM = 'HS256';

export function createTokenService(secrets: {
  accessSecret: string;
  refreshSecret: string;
}): TokenService {
  function verify(token: string | undefined, secret: string): jwt.JwtPayload | null {
    if (!token) return null;
    try {
      const payload = jwt.verify(token, secret, { algorithms: [ALGORITHM] });
      return typeof payload === 'object' ? payload : null;
    } catch {
      return null;
    }
  }

  function verifyAccessToken(token: string | undefined): AccessClaims | null {
    const payload = verify(token, secrets.accessSecret);
    if (typeof payload?.sub !== 'string' || typeof payload.exp !== 'number') return null;
    return {
      userId: payload.sub,
      sessionId: typeof payload.sid === 'string' ? payload.sid : null,
      expiresAt: payload.exp * 1000,
    };
  }

  return {
    signAccess(userId, sessionId) {
      return jwt.sign(sessionId ? { sid: sessionId } : {}, secrets.accessSecret, {
        algorithm: ALGORITHM,
        subject: userId,
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      });
    },
    verifyAccess: (token) => verifyAccessToken(token)?.userId ?? null,
    verifyAccessToken,
    signRefresh({ sessionId, tokenId }) {
      return jwt.sign({ sid: sessionId }, secrets.refreshSecret, {
        algorithm: ALGORITHM,
        jwtid: tokenId,
        expiresIn: REFRESH_TOKEN_TTL_SECONDS,
      });
    },
    verifyRefresh(token) {
      const payload = verify(token, secrets.refreshSecret);
      if (typeof payload?.sid !== 'string' || typeof payload.jti !== 'string') return null;
      return { sessionId: payload.sid, tokenId: payload.jti };
    },
  };
}
