import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createRateLimiter, rateLimit } from '../src/rateLimit.js';

describe('createRateLimiter', () => {
  it('allows the limit in each window, for each key separately', () => {
    let now = 1_000;
    const limiter = createRateLimiter({ limit: 2, windowMs: 1_000, now: () => now });

    expect(limiter.hit('a').allowed).toBe(true);
    expect(limiter.hit('a').allowed).toBe(true);
    expect(limiter.hit('a')).toEqual({ allowed: false, retryAfterMs: 1_000 });
    expect(limiter.hit('b').allowed).toBe(true);

    now += 400;
    expect(limiter.hit('a')).toEqual({ allowed: false, retryAfterMs: 600 });
    now += 600;
    expect(limiter.hit('a').allowed).toBe(true);
  });

  it('forgets expired keys, so that the memory does not grow', () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 10, now: () => now });
    for (let i = 0; i < 100; i++) limiter.hit(`key-${i}`);
    expect(limiter.size()).toBe(100);

    now = 11;
    limiter.prune();
    expect(limiter.size()).toBe(0);
  });
});

describe('rateLimit middleware', () => {
  it('answers 429 with Retry-After when the limit is used up', async () => {
    const app = express();
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    app.get(
      '/',
      rateLimit(limiter, () => 'one-key'),
      (_req, res) => void res.send('ok'),
    );

    expect((await request(app).get('/')).status).toBe(200);
    const limited = await request(app).get('/');

    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBe('60');
    expect(limited.body).toEqual({ error: 'Too many requests. Try again in 1 minute.' });
  });
});
