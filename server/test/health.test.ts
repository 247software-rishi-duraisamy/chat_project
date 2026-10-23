import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createTestApp } from './support/testApp.js';

describe('GET /api/health', () => {
  it('returns 200 and ok when the database is up', async () => {
    const { app } = createTestApp({ isDatabaseUp: () => true });
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', services: { database: 'up' } });
  });

  it('returns 503 and degraded when the database is down', async () => {
    const { app } = createTestApp({ isDatabaseUp: () => false });
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: 'degraded', services: { database: 'down' } });
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const { app } = createTestApp({ isDatabaseUp: () => true });
    const res = await request(app).get('/api/nope');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });
});
