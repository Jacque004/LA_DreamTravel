import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const postgresUrl = z.string().refine((value) => {
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'postgres:' || protocol === 'postgresql:';
  } catch {
    return false;
  }
}, 'DATABASE_URL doit être une URL postgres:// ou postgresql://');

function blankToUndefined(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
}

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
  DATABASE_URL: z.preprocess(blankToUndefined, postgresUrl.optional()),
  DUFFEL_API_TOKEN: z.preprocess(blankToUndefined, z.string().min(1).optional()),
  FLIGHT_MARGIN_CENTS: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().nonnegative().default(1500),
  ),
  FLIGHT_SEARCH_TIMEOUT_MS: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().positive().max(120_000).default(30_000),
  ),
  STRIPE_SECRET_KEY: z.preprocess(blankToUndefined, z.string().min(1).optional()),
  STRIPE_WEBHOOK_SECRET: z.preprocess(blankToUndefined, z.string().min(1).optional()),
  QUOTE_SIGNING_SECRET: z.preprocess(blankToUndefined, z.string().min(16).optional()),
  SUPABASE_URL: z.preprocess(blankToUndefined, z.string().url().optional()),
  SUPABASE_SERVICE_ROLE_KEY: z.preprocess(blankToUndefined, z.string().min(1).optional()),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const fields = parsed.error.flatten().fieldErrors;
  console.error('Variables d’environnement invalides', fields);
  throw new Error('Variables d’environnement invalides');
}

export const env = parsed.data;
