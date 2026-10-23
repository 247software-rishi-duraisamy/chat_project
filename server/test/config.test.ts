import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const secrets = {
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
};

describe('loadConfig', () => {
  it('applies defaults when optional variables are missing', () => {
    expect(loadConfig(secrets)).toMatchObject({
      PORT: 4000,
      NODE_ENV: 'development',
      BCRYPT_ROUNDS: 12,
    });
  });

  it('rejects an invalid port', () => {
    expect(() => loadConfig({ ...secrets, PORT: 'abc' })).toThrow();
  });

  it('requires both JWT secrets', () => {
    expect(() => loadConfig({})).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => loadConfig({ JWT_ACCESS_SECRET: secrets.JWT_ACCESS_SECRET })).toThrow(
      /JWT_REFRESH_SECRET/,
    );
  });

  it('rejects a JWT secret shorter than 32 characters', () => {
    expect(() => loadConfig({ ...secrets, JWT_ACCESS_SECRET: 'short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('rejects the same secret for both tokens', () => {
    expect(() =>
      loadConfig({ ...secrets, JWT_REFRESH_SECRET: secrets.JWT_ACCESS_SECRET }),
    ).toThrow();
  });
});
