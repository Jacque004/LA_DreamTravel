import { Pool, type PoolClient } from 'pg';
import { env } from '../config/env';
import { logger } from '../logger';
import { retryTransient } from './transient';

let pool: Pool | null = null;

export function getPool(): Pool {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL est absente');
  }

  if (!pool) {
    pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 20_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      allowExitOnIdle: true,
    });

    pool.on('error', (error: Error) => {
      logger.error(`Connexion Postgres interrompue : ${error.message}`);
    });
    installTransientRetry(pool);
  }

  return pool;
}

function installTransientRetry(pool: Pool): void {
  const query = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
  const connect = pool.connect.bind(pool) as Pool['connect'] & (() => Promise<PoolClient>);

  pool.query = ((...args: unknown[]) => retryTransient(() => query(...args))) as Pool['query'];

  pool.connect = ((callback?: unknown) => {
    if (typeof callback === 'function') {
      return connect(callback as never);
    }
    return retryTransient(() => connect());
  }) as Pool['connect'];
}
