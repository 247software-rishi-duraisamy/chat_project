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

  it('uses the local SeaweedFS keys and address outside production', () => {
    expect(loadConfig(secrets)).toMatchObject({
      S3_ENDPOINT: 'http://localhost:8333',
      S3_PUBLIC_URL: 'http://localhost:8333',
      S3_ACCESS_KEY_ID: 'letschat-dev',
    });
    expect(
      loadConfig({ ...secrets, S3_PUBLIC_URL: 'https://files.example.com' }).S3_PUBLIC_URL,
    ).toBe('https://files.example.com');
  });

  it('requires the S3 keys in production', () => {
    expect(() => loadConfig({ ...secrets, NODE_ENV: 'production' })).toThrow(/S3_ACCESS_KEY_ID/);
    expect(
      loadConfig({
        ...secrets,
        NODE_ENV: 'production',
        S3_ACCESS_KEY_ID: 'key',
        S3_SECRET_ACCESS_KEY: 'secret',
      }).S3_ACCESS_KEY_ID,
    ).toBe('key');
  });
});
