import { Pool } from 'pg';
import { env } from '../config/env';
import { logger } from '../logger';

let pool: Pool | null = null;

export function getPool(): Pool {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL est absente');
  }

  if (!pool) {
    pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
    });

    pool.on('error', (error: Error) => {
      logger.error(`Connexion Postgres interrompue : ${error.message}`);
    });
  }

  return pool;
}
