import { createClient, type RedisClientType } from 'redis';

/**
 * Creates a Redis client that connects in the background and tries again after a failure.
 * Commands fail at once while Redis is down, so that a request never waits for Redis.
 * @param url The Redis address, for example redis://localhost:6380.
 */
export function createRedis(url: string): RedisClientType {
  const client: RedisClientType = createClient({ url, disableOfflineQueue: true });
  // Log one warning for each outage, not one for each reconnect attempt.
  let warned = false;
  client.on('ready', () => {
    warned = false;
    console.log('[redis] connected');
  });
  client.on('error', (err: Error) => {
    if (warned) return;
    warned = true;
    console.warn('[redis] not available, presence is off until it is back:', err.message);
  });
  client.connect().catch((err: unknown) => {
    console.error('[redis] could not start the client:', err);
  });
  return client;
}
