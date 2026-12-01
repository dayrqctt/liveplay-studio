import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.literal('127.0.0.1').default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  DATABASE_PATH: z.string().min(1).default('./data/liveplay.sqlite'),
  API_TOKEN: z.string().optional(),
  EVENT_MAX_BYTES: z.coerce.number().int().min(256).max(65536).default(16384),
  QUEUE_CAPACITY: z.coerce.number().int().min(1).max(10000).default(512),
  QUEUE_WORKERS: z.coerce.number().int().min(1).max(8).default(2),
  EVENT_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  DEDUP_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  STREAK_TIMEOUT_MS: z.coerce.number().int().min(100).max(3600000).default(10000),
  STREAK_CAPACITY: z.coerce.number().int().min(1).max(100000).default(10000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGINS: z.string().default('http://127.0.0.1:8787'),
  DOCS_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  GAME_COMMAND_TTL_MS: z.coerce.number().int().min(1000).max(3600000).default(30000),
  GAME_ACK_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(3000),
  GAME_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(100).default(16),
  GAME_MAX_BYTES: z.coerce.number().int().min(1024).max(65536).default(16384),
  TIKTOK_PROVIDER: z.enum(['direct', 'euler']).default('direct'),
  TIKTOK_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  TIKTOK_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(16).default(4),
  TIKTOK_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
  TIKTOK_RETRY_BASE_MS: z.coerce.number().int().min(1000).max(120000).default(2000),
  TIKTOK_QUEUE_CAPACITY: z.coerce.number().int().min(1).max(2048).default(128),
  TIKTOK_QUEUE_WAIT_MS: z.coerce.number().int().min(100).max(30000).default(2000),
  TIKTOK_EULER_API_KEY: z.string().min(1).max(512).optional(),
  SIMULATOR_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  SIMULATOR_MAX_EVENTS: z.coerce.number().int().min(1).max(100000).default(20000),
  SIMULATOR_MAX_RATE: z.coerce.number().int().min(1).max(2000).default(200),
});

export type AppConfig = Omit<z.infer<typeof envSchema>, 'API_TOKEN' | 'CORS_ORIGINS'> & {
  API_TOKEN: string;
  CORS_ORIGINS: string[];
};

export function loadConfig(input: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(input);
  if (!parsed.success)
    throw new Error(
      `Invalid environment configuration: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  const value = parsed.data;
  if (
    value.TIKTOK_ENABLED &&
    value.TIKTOK_PROVIDER === 'euler' &&
    !value.TIKTOK_EULER_API_KEY?.trim()
  ) {
    throw new Error('TIKTOK_EULER_API_KEY is required when the Euler provider is enabled');
  }
  let token = value.API_TOKEN;
  if (!token && value.NODE_ENV === 'production')
    throw new Error('API_TOKEN is required in production');
  if (!token) token = randomBytes(32).toString('base64url');
  if (value.NODE_ENV === 'production' && token.length < 32)
    throw new Error('API_TOKEN must be at least 32 characters in production');
  const origins = value.CORS_ORIGINS.split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (origins.includes('*')) throw new Error('Wildcard CORS origins are not allowed');
  return { ...value, API_TOKEN: token, CORS_ORIGINS: origins };
}
