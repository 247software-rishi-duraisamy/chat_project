import { z } from 'zod';

const secret = (name: string) =>
  z.string({ error: `${name} is required` }).min(32, `${name} must be at least 32 characters`);

const DEV_S3_ACCESS_KEY_ID = 'letschat-dev';
const DEV_S3_SECRET_ACCESS_KEY = 'letschat-dev-secret';
/** The secret of the local coturn container in docker-compose.yml. */
const DEV_TURN_SECRET = 'letschat-dev-turn-secret';

/** A comma-separated list of addresses. */
const urlList = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((value) =>
      value
        .split(',')
        .map((url) => url.trim())
        .filter(Boolean),
    );

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    MONGO_URI: z.string().default('mongodb://localhost:27018/letschat'),
    REDIS_URL: z.string().default('redis://localhost:6380'),
    /** The S3 address that the server uses. */
    S3_ENDPOINT: z.string().default('http://localhost:8333'),
    /** The S3 address in the upload and download links for browsers. Default: S3_ENDPOINT. */
    S3_PUBLIC_URL: z.string().optional(),
    S3_REGION: z.string().default('us-east-1'),
    S3_BUCKET: z.string().default('letschat-media'),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
    JWT_ACCESS_SECRET: secret('JWT_ACCESS_SECRET'),
    JWT_REFRESH_SECRET: secret('JWT_REFRESH_SECRET'),
    BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    STUN_URLS: urlList('stun:localhost:3478'),
    /** Empty for calls without a TURN relay. */
    TURN_URLS: urlList('turn:localhost:3478?transport=udp,turn:localhost:3478?transport=tcp'),
    TURN_SECRET: z.string().min(1).optional(),
  })
  .refine((c) => c.JWT_ACCESS_SECRET !== c.JWT_REFRESH_SECRET, {
    message: 'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different',
  })
  .refine((c) => c.NODE_ENV !== 'production' || (c.S3_ACCESS_KEY_ID && c.S3_SECRET_ACCESS_KEY), {
    message: 'S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required in production',
  })
  .refine((c) => c.NODE_ENV !== 'production' || c.TURN_URLS.length === 0 || c.TURN_SECRET, {
    message: 'TURN_SECRET is required in production when TURN_URLS is set',
  })
  // The keys of the local SeaweedFS container in docker-compose.yml. Production must set its own keys.
  .transform((c) => ({
    ...c,
    S3_PUBLIC_URL: c.S3_PUBLIC_URL ?? c.S3_ENDPOINT,
    S3_ACCESS_KEY_ID: c.S3_ACCESS_KEY_ID ?? DEV_S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: c.S3_SECRET_ACCESS_KEY ?? DEV_S3_SECRET_ACCESS_KEY,
    TURN_SECRET: c.TURN_SECRET ?? DEV_TURN_SECRET,
  }));

export type Config = z.output<typeof schema>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid server configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
