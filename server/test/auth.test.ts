import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ACCESS_COOKIE, REFRESH_COOKIE } from '../src/auth/cookies.js';
import { RATE_LIMITS } from '../src/rateLimit.js';
import { createTestApp, testSecrets } from './support/testApp.js';

const alice = { email: 'Alice@Example.com', password: 'correct-horse', displayName: 'Alice' };

function cookieNamed(res: request.Response, name: string): string | undefined {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  return header?.find((c) => c.startsWith(`${name}=`));
}

/** The value of a cookie from a Set-Cookie header. */
function cookieValue(res: request.Response, name: string): string {
  const cookie = cookieNamed(res, name);
  if (!cookie) throw new Error(`no ${name} cookie`);
  return cookie.slice(name.length + 1).split(';')[0]!;
}

describe('POST /api/auth/register', () => {
  it('creates the user, returns it without the password and sets httpOnly cookies', async () => {
    const { app } = createTestApp();
    const res = await request(app).post('/api/auth/register').send(alice);

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'alice@example.com', displayName: 'Alice' });
    expect(res.body.user.id).toEqual(expect.any(String));
    expect(JSON.stringify(res.body)).not.toContain('password');
    expect(cookieNamed(res, ACCESS_COOKIE)).toMatch(/HttpOnly/i);
    expect(cookieNamed(res, REFRESH_COOKIE)).toMatch(/HttpOnly/i);
    expect(cookieNamed(res, REFRESH_COOKIE)).toMatch(/Path=\/api\/auth/);
  });

  it('stores a bcrypt hash, not the plain password', async () => {
    const { app, store } = createTestApp();
    await request(app).post('/api/auth/register').send(alice);

    const [user] = store.users;
    expect(user!.passwordHash).not.toBe(alice.password);
    expect(await bcrypt.compare(alice.password, user!.passwordHash)).toBe(true);
  });

  it('returns 409 when the email is already registered, in any letter case', async () => {
    const { app } = createTestApp();
    await request(app).post('/api/auth/register').send(alice);
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...alice, email: 'ALICE@example.com' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already/i);
  });

  it('returns 400 with field messages for invalid input', async () => {
    const { app } = createTestApp();
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'not-an-email', password: 'short', displayName: '  ' });

    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fields).sort()).toEqual(['displayName', 'email', 'password']);
  });

  it('rejects a password longer than 72 bytes, because bcrypt ignores the rest', async () => {
    const { app } = createTestApp();
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...alice, password: 'é'.repeat(40) });

    expect(res.status).toBe(400);
    expect(res.body.fields).toHaveProperty('password');
  });
});

describe('POST /api/auth/login', () => {
  it('logs in with the correct password and email in any letter case', async () => {
    const { app } = createTestApp();
    await request(app).post('/api/auth/register').send(alice);
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'alice@EXAMPLE.com', password: alice.password });

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('alice@example.com');
    expect(cookieNamed(res, ACCESS_COOKIE)).toBeDefined();
  });

  it('returns the same 401 for a wrong password and an unknown email', async () => {
    const { app } = createTestApp();
    await request(app).post('/api/auth/register').send(alice);
    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: alice.email, password: 'wrong-password' });
    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: 'bob@example.com', password: alice.password });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
    expect(cookieNamed(wrongPassword, ACCESS_COOKIE)).toBeUndefined();
  });
});

describe('GET /api/auth/me', () => {
  it('returns 401 without an access token', async () => {
    const { app } = createTestApp();
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('returns the current user with a valid access token', async () => {
    const { app } = createTestApp();
    const agent = request.agent(app);
    await agent.post('/api/auth/register').send(alice);
    const res = await agent.get('/api/auth/me');

    expect(res.status).toBe(200);
    expect(res.body.user.displayName).toBe('Alice');
  });

  it('returns 401 for an expired access token', async () => {
    const { app, store } = createTestApp();
    await request(app).post('/api/auth/register').send(alice);
    const expired = jwt.sign(
      { sub: store.users[0]!.id, exp: Math.floor(Date.now() / 1000) - 10 },
      testSecrets.accessSecret,
    );
    const res = await request(app).get('/api/auth/me').set('Cookie', `${ACCESS_COOKIE}=${expired}`);

    expect(res.status).toBe(401);
  });

  it('returns 401 when a refresh token is sent as the access token', async () => {
    const { app } = createTestApp();
    const register = await request(app).post('/api/auth/register').send(alice);
    const refresh = cookieValue(register, REFRESH_COOKIE);
    const res = await request(app).get('/api/auth/me').set('Cookie', `${ACCESS_COOKIE}=${refresh}`);

    expect(res.status).toBe(401);
  });
});

describe('PATCH /api/auth/me', () => {
  it('changes the display name and returns the user', async () => {
    const { app, store } = createTestApp();
    const agent = request.agent(app);
    await agent.post('/api/auth/register').send(alice);
    const res = await agent.patch('/api/auth/me').send({ displayName: '  Alice Smith  ' });

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ displayName: 'Alice Smith', email: 'alice@example.com' });
    expect(store.users[0]!.displayName).toBe('Alice Smith');
  });

  it('reports the new name, so that contacts can get it at once', async () => {
    const updates: unknown[] = [];
    const { app, store } = createTestApp({ onProfileUpdated: (user) => void updates.push(user) });
    const agent = request.agent(app);
    await agent.post('/api/auth/register').send(alice);
    await agent.patch('/api/auth/me').send({ displayName: 'Alice Smith' });
    await agent.patch('/api/auth/me').send({ displayName: '' });

    expect(updates).toEqual([{ id: store.users[0]!.id, displayName: 'Alice Smith' }]);
  });

  it('returns 400 for an empty or too long display name', async () => {
    const { app } = createTestApp();
    const agent = request.agent(app);
    await agent.post('/api/auth/register').send(alice);

    expect((await agent.patch('/api/auth/me').send({ displayName: '   ' })).status).toBe(400);
    expect((await agent.patch('/api/auth/me').send({ displayName: 'x'.repeat(51) })).status).toBe(
      400,
    );
  });

  it('does not change other fields', async () => {
    const { app, store } = createTestApp();
    const agent = request.agent(app);
    await agent.post('/api/auth/register').send(alice);
    const hash = store.users[0]!.passwordHash;
    await agent
      .patch('/api/auth/me')
      .send({ displayName: 'New', email: 'evil@example.com', passwordHash: 'x' });

    expect(store.users[0]).toMatchObject({
      email: 'alice@example.com',
      passwordHash: hash,
      displayName: 'New',
    });
  });

  it('returns 401 without a login', async () => {
    const { app } = createTestApp();
    const res = await request(app).patch('/api/auth/me').send({ displayName: 'New' });
    expect(res.status).toBe(401);
  });
});

describe('POST /api/auth/refresh', () => {
  it('issues new tokens for a valid refresh token', async () => {
    const { app } = createTestApp();
    const agent = request.agent(app);
    const register = await agent.post('/api/auth/register').send(alice);
    const res = await agent.post('/api/auth/refresh');

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('alice@example.com');
    expect(cookieValue(res, REFRESH_COOKIE)).not.toBe(cookieValue(register, REFRESH_COOKIE));
  });

  it('returns 401 without a refresh token', async () => {
    const { app } = createTestApp();
    const res = await request(app).post('/api/auth/refresh');
    expect(res.status).toBe(401);
  });

  it('ends the session when an old refresh token is used again', async () => {
    const { app, store } = createTestApp();
    const register = await request(app).post('/api/auth/register').send(alice);
    const oldToken = cookieValue(register, REFRESH_COOKIE);

    const first = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE}=${oldToken}`);
    const newToken = cookieValue(first, REFRESH_COOKIE);

    const reuse = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE}=${oldToken}`);
    expect(reuse.status).toBe(401);
    expect(store.sessions).toHaveLength(0);

    const afterReuse = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE}=${newToken}`);
    expect(afterReuse.status).toBe(401);
  });
});

describe('rate limits', () => {
  it('returns 429 after too many logins for one email, and still allows other emails', async () => {
    const { app } = createTestApp();
    const login = (email: string) =>
      request(app).post('/api/auth/login').send({ email, password: 'wrong-password' });

    for (let i = 0; i < RATE_LIMITS.login.limit; i++) {
      expect((await login('alice@example.com')).status).toBe(401);
    }
    const limited = await login('ALICE@example.com');

    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect((await login('bob@example.com')).status).toBe(401);
  });

  it('returns 429 after too many sign-ups from one address', async () => {
    const { app } = createTestApp();
    const register = (n: number) =>
      request(app)
        .post('/api/auth/register')
        .send({ ...alice, email: `user${n}@example.com` });

    for (let i = 0; i < RATE_LIMITS.register.limit; i++) {
      expect((await register(i)).status).toBe(201);
    }
    expect((await register(99)).status).toBe(429);
  });
});

describe('POST /api/auth/logout', () => {
  it('ends the session and clears both cookies', async () => {
    const { app, store } = createTestApp();
    const agent = request.agent(app);
    await agent.post('/api/auth/register').send(alice);
    const res = await agent.post('/api/auth/logout');

    expect(res.status).toBe(204);
    expect(store.sessions).toHaveLength(0);
    expect(cookieNamed(res, ACCESS_COOKIE)).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(cookieNamed(res, REFRESH_COOKIE)).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect((await agent.post('/api/auth/refresh')).status).toBe(401);
  });

  it('succeeds without a session', async () => {
    const { app } = createTestApp();
    const res = await request(app).post('/api/auth/logout');
    expect(res.status).toBe(204);
  });

  it('reports the ended session, so that its sockets can close', async () => {
    const ended: string[] = [];
    const { app, store, tokens } = createTestApp({
      onLoggedOut: (sessionId) => void ended.push(sessionId),
    });
    const agent = request.agent(app);
    const registered = await agent.post('/api/auth/register').send(alice);
    const sessionId = store.sessions[0]!.id;

    await agent.post('/api/auth/logout');

    expect(ended).toEqual([sessionId]);
    const access = cookieValue(registered, ACCESS_COOKIE);
    expect(tokens.verifyAccessToken(access)?.sessionId).toBe(sessionId);
  });
});
