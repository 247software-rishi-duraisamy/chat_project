import { createServer } from 'node:http';
import { createApp } from './app.js';
import { createMongoStore } from './auth/mongoStore.js';
import { createTokenService } from './auth/tokens.js';
import { createChatStore } from './chat/store.js';
import { loadConfig } from './config.js';
import { connectDatabase, disconnectDatabase, isDatabaseUp } from './db.js';
import { createSocketServer } from './socket.js';

const config = loadConfig();

const tokens = createTokenService({
  accessSecret: config.JWT_ACCESS_SECRET,
  refreshSecret: config.JWT_REFRESH_SECRET,
});

const chat = createChatStore();

const app = createApp({
  clientOrigin: config.CLIENT_ORIGIN,
  isDatabaseUp,
  auth: {
    store: createMongoStore(),
    tokens,
    bcryptRounds: config.BCRYPT_ROUNDS,
    secureCookies: config.NODE_ENV === 'production',
  },
  chat,
});
const httpServer = createServer(app);
const io = createSocketServer(httpServer, { clientOrigin: config.CLIENT_ORIGIN, tokens, chat });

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
  await disconnectDatabase();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
