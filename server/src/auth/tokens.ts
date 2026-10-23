import jwt from 'jsonwebtoken';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface RefreshClaims {
  sessionId: string;
  tokenId: string;
}

export interface TokenService {
  signAccess(userId: string): string;
  /** Returns the user id, or null when the token is missing, expired or not valid. */
  verifyAccess(token: string | undefined): string | null;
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

  return {
    signAccess(userId) {
      return jwt.sign({}, secrets.accessSecret, {
        algorithm: ALGORITHM,
        subject: userId,
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      });
    },
    verifyAccess(token) {
      const payload = verify(token, secrets.accessSecret);
      return typeof payload?.sub === 'string' ? payload.sub : null;
    },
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
