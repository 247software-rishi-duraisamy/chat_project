import { createMongoStore } from './auth/mongoStore.js';
import { createTokenService } from './auth/tokens.js';
import { createChatStore } from './chat/store.js';
import { loadConfig } from './config.js';
import { connectDatabase, disconnectDatabase, isDatabaseUp } from './db.js';
import { createHttpServer } from './httpServer.js';
import { createPresenceService } from './presence/service.js';
import { createPresenceTracker } from './presence/tracker.js';
import { createRedis } from './redis.js';

/** A connection that the server did not refresh in this time counts as closed. */
const SOCKET_TTL_MS = 60_000;
/** A page reload is faster than this, so a reload does not show the user as offline. */
const OFFLINE_GRACE_MS = 5_000;

const config = loadConfig();

const tokens = createTokenService({
  accessSecret: config.JWT_ACCESS_SECRET,
  refreshSecret: config.JWT_REFRESH_SECRET,
});

const chat = createChatStore();
const redis = createRedis(config.REDIS_URL);
const presence = createPresenceService({
  tracker: createPresenceTracker(redis, { prefix: 'letschat:', socketTtlMs: SOCKET_TTL_MS }),
  chat,
  offlineGraceMs: OFFLINE_GRACE_MS,
  refreshIntervalMs: SOCKET_TTL_MS / 3,
});

const { httpServer, io } = createHttpServer({
  clientOrigin: config.CLIENT_ORIGIN,
  isDatabaseUp,
  auth: {
    store: createMongoStore(),
    tokens,
    bcryptRounds: config.BCRYPT_ROUNDS,
    secureCookies: config.NODE_ENV === 'production',
  },
  chat,
  presence,
});

try {
  await connectDatabase(config.MONGO_URI);
  console.log('[db] connected');
} catch (err) {
  console.error('[db] connection failed, health will report degraded:', (err as Error).message);
}

httpServer.listen(config.PORT, () => {
  console.log(`[server] listening on http://localhost:${config.PORT}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`[server] ${signal} received, shutting down`);
  await io.close();
  await presence.stop();
  redis.destroy();
  await disconnectDatabase();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
