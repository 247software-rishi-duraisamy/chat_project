import { createClient, type RedisClientType } from 'redis';
import { afterAll, beforeAll, beforeEach } from 'vitest';

// The Docker Redis from `npm run infra:up`.
const url = process.env.TEST_REDIS_URL ?? 'redis://localhost:6380';

/**
 * Connects to Redis for the tests in this file. All keys of the file start with `letschat_test_<name>:`,
 * and the keys are deleted before each test. Each test file needs its own name.
 */
export function useTestRedis(name: string): { client: () => RedisClientType; prefix: string } {
  const prefix = `letschat_test_${name}:`;
  const client: RedisClientType = createClient({ url });

  async function clear() {
    for await (const keys of client.scanIterator({ MATCH: `${prefix}*`, COUNT: 100 })) {
      if (keys.length > 0) await client.del(keys);
    }
  }

  beforeAll(async () => {
    await client.connect();
  });

  afterAll(async () => {
    await clear();
    client.destroy();
  });

  beforeEach(clear);

  return { client: () => client, prefix };
}
