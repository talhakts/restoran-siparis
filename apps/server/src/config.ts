import { z } from 'zod';

const DEFAULT_SECRET = 'change-me-in-production';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().min(1).default('0.0.0.0'),
  DATABASE_PATH: z.string().min(1).default('./data/pos.db'),
  APP_SECRET: z.string().min(8).default(DEFAULT_SECRET),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  BACKUP_INTERVAL_HOURS: z.coerce.number().min(0).max(168).default(6),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(env);

  if (parsed.NODE_ENV === 'production' && parsed.APP_SECRET === DEFAULT_SECRET) {
    throw new Error('Production ortamında varsayılan APP_SECRET kullanılamaz.');
  }

  return parsed;
}
