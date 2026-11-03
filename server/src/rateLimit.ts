import type { NextFunction, Request, Response } from 'express';
import type { ApiError } from '@letschat/shared';

export interface RateLimitResult {
  allowed: boolean;
  /** The time until the window of the key ends. 0 when the hit is allowed. */
  retryAfterMs: number;
}

export interface RateLimiter {
  /** Counts one hit for the key. */
  hit(key: string): RateLimitResult;
  /** Removes the keys whose window has ended. */
  prune(): void;
  /** The number of keys in memory. */
  size(): number;
}

const MINUTE = 60_000;

/** The limits of the server. Each limit counts in its own window. */
export const RATE_LIMITS = {
  /** Log-in attempts for one email from one address. Slows down password guessing. */
  login: { limit: 10, windowMs: 15 * MINUTE },
  /** Log-in attempts from one address, for all emails. */
  loginPerAddress: { limit: 100, windowMs: 15 * MINUTE },
  /** New accounts from one address. */
  register: { limit: 10, windowMs: 60 * MINUTE },
  /** Upload links for one user. */
  upload: { limit: 60, windowMs: MINUTE },
  /** New messages of one user, in all tabs. */
  messageSend: { limit: 30, windowMs: 10_000 },
  /** Edits, deletes and reactions of one user. */
  messageChange: { limit: 30, windowMs: 10_000 },
  /** New calls of one user. */
  callInvite: { limit: 10, windowMs: MINUTE },
  /** Typing, read and presence events of one connection. Extra events are dropped. */
  signal: { limit: 60, windowMs: 10_000 },
} as const;

/** After this number of hits, the limiter removes the keys whose window has ended. */
const PRUNE_EVERY_HITS = 1_000;

/**
 * Allows `limit` hits for each key in a fixed time window. The counts are in the memory of this
 * process: each server counts separately.
 * @param options.now The clock, for tests.
 */
export function createRateLimiter(options: {
  limit: number;
  windowMs: number;
  now?: () => number;
}): RateLimiter {
  const { limit, windowMs, now = Date.now } = options;
  const windows = new Map<string, { count: number; resetAt: number }>();
  let hitsSincePrune = 0;

  function prune() {
    const time = now();
    for (const [key, window] of windows) {
      if (window.resetAt <= time) windows.delete(key);
    }
    hitsSincePrune = 0;
  }

  return {
    hit(key) {
      if (++hitsSincePrune >= PRUNE_EVERY_HITS) prune();
      const time = now();
      const window = windows.get(key);
      if (!window || window.resetAt <= time) {
        windows.set(key, { count: 1, resetAt: time + windowMs });
        return { allowed: true, retryAfterMs: 0 };
      }
      if (window.count >= limit) return { allowed: false, retryAfterMs: window.resetAt - time };
      window.count++;
      return { allowed: true, retryAfterMs: 0 };
    },
    prune,
    size: () => windows.size,
  };
}

/** "1 minute", "15 minutes" or "30 seconds", rounded up. */
function waitText(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

/** The error text for a refused hit, for an HTTP answer or a socket acknowledgement. */
export function tooManyText(retryAfterMs: number): string {
  return `Too many requests. Try again in ${waitText(retryAfterMs)}.`;
}

/**
 * Express middleware that answers 429 with a Retry-After header when the key has no hits left.
 * @param keyOf The key of the request, for example the IP address or the user id.
 */
export function rateLimit(limiter: RateLimiter, keyOf: (req: Request, res: Response) => string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const { allowed, retryAfterMs } = limiter.hit(keyOf(req, res));
    if (allowed) return next();
    res.setHeader('Retry-After', String(Math.ceil(retryAfterMs / 1000)));
    res.status(429).json({ error: tooManyText(retryAfterMs) } satisfies ApiError);
  };
}
