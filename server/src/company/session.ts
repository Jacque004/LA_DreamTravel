import type { Pool, PoolClient } from 'pg';

/**
 * Le rôle postgres ignore la RLS. La transaction prend le rôle authenticated
 * et le sub du membre, pour que la RLS et l'historique s'appliquent.
 */
export async function withMemberSession<T>(
  pool: Pool,
  userId: string,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    await client.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: userId }),
    ]);
    await client.query('set local role authenticated');
    const value = await run(client);
    await client.query('commit');
    return value;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    await client.query('reset role').catch(() => undefined);
    client.release();
  }
}
