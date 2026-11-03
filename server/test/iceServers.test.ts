import { createHmac } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ACCESS_COOKIE } from '../src/auth/cookies.js';
import { iceServersFor } from '../src/calls/iceServers.js';
import { createTestApp } from './support/testApp.js';

const config = {
  stunUrls: ['stun:turn.example.com:3478'],
  turnUrls: ['turn:turn.example.com:3478'],
  turnSecret: 'shared-secret',
};

describe('iceServersFor', () => {
  it('gives TURN keys that coturn accepts: user "expiry:id", password HMAC-SHA1 of it', () => {
    const now = Date.UTC(2026, 10, 3) / 1000;
    const { iceServers } = iceServersFor('user-1', config, now * 1000);

    const expiry = now + 6 * 60 * 60;
    const username = `${expiry}:user-1`;
    expect(iceServers).toEqual([
      { urls: config.stunUrls },
      {
        urls: config.turnUrls,
        username,
        credential: createHmac('sha1', 'shared-secret').update(username).digest('base64'),
      },
    ]);
  });

  it('leaves out TURN without TURN addresses', () => {
    expect(iceServersFor('u', { ...config, turnUrls: [] }).iceServers).toEqual([
      { urls: config.stunUrls },
    ]);
  });
});

describe('GET /api/calls/ice-servers', () => {
  it('needs a login, and gives the servers for the user', async () => {
    const { app, tokens } = createTestApp();

    expect((await request(app).get('/api/calls/ice-servers')).status).toBe(401);
    const res = await request(app)
      .get('/api/calls/ice-servers')
      .set('Cookie', `${ACCESS_COOKIE}=${tokens.signAccess('0123456789abcdef01234567')}`);

    expect(res.status).toBe(200);
    expect(res.body.iceServers[1].username).toMatch(/^\d+:0123456789abcdef01234567$/);
  });
});
