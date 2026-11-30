import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  DATABASE_PATH: z.string().min(1).default('./data/liveplay.sqlite'),
  API_TOKEN: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGINS: z.string().default('http://127.0.0.1:8787'),
  DOCS_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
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
