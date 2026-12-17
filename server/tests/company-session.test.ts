import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, Pool } from 'pg';
import request from 'supertest';
import { createApp } from '../src/app';
import { createPostgresCompanyRepository } from '../src/company/postgres';
import { bootCluster, shutdownCluster, type EmbeddedCluster } from './postgres-cluster';

jest.setTimeout(120_000);

const DATABASE = 'la_dream_travel_company_test';

let cluster: EmbeddedCluster | undefined;
let port = 0;
let password = '';
let admin: Client;
let pool: Pool;

beforeAll(async () => {
  const booted = await bootCluster('la-dream-company-');
  cluster = booted.cluster;
  port = booted.port;
  password = booted.password;
  await cluster.createDatabase(DATABASE);

  admin = cluster.getPgClient(DATABASE, '127.0.0.1');
  await admin.connect();
  if (admin.host.includes('supabase')) {
    throw new Error('Le test entreprise ne doit pas utiliser la base de démo');
  }

  const where = await admin.query<{ name: string; addr: string | null }>(
    `select current_database() as name, inet_server_addr()::text as addr`,
  );
  expect(where.rows[0]?.name).toBe(DATABASE);
  expect(where.rows[0]?.addr ?? '127.0.0.1').toMatch(/^(127\.|::1)/);

  await admin.query(`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin noinherit;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin noinherit;
      end if;
    end
    $$
  `);
  await admin.query('grant anon, authenticated to current_user');
  await admin.query(`
    create schema if not exists auth;

    create or replace function auth.uid()
    returns uuid
    language sql
    stable
    as $$
      select coalesce(
        nullif(current_setting('request.jwt.claim.sub', true), ''),
        (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
      )::uuid
    $$;

    create or replace function auth.jwt()
    returns jsonb
    language sql
    stable
    as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb
    $$;

    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    grant execute on function auth.jwt() to anon, authenticated;
  `);

  const migrationsDir = join(__dirname, '..', '..', 'supabase', 'migrations');
  const files = readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  for (const name of files) {
    await admin.query(readFileSync(join(migrationsDir, name), 'utf8'));
  }

  pool = new Pool({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    password,
    database: DATABASE,
    max: 2,
    allowExitOnIdle: true,
  });
  pool.on('error', () => undefined);
  const probe = await pool.query<{ addr: string | null }>(`select inet_server_addr()::text as addr`);
  expect(probe.rows[0]?.addr ?? '127.0.0.1').toMatch(/^(127\.|::1)/);
});

afterAll(async () => {
  await pool?.end().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  if (cluster) {
    await shutdownCluster(cluster, port);
  }
});

describe('session entreprise', () => {
  it("enregistre le décideur dans l'historique et bloque le collaborateur", async () => {
    const managerA = randomUUID();
    const collabA = randomUUID();
    const managerB = randomUUID();
    const collabB = randomUUID();

    const companyA = await admin.query<{ id: string }>(
      `insert into public.companies (name) values ($1) returning id::text as id`,
      [`Session Nord ${managerA}`],
    );
    const companyB = await admin.query<{ id: string }>(
      `insert into public.companies (name) values ($1) returning id::text as id`,
      [`Session Sud ${managerB}`],
    );
    const nord = companyA.rows[0].id;
    const sud = companyB.rows[0].id;

    await admin.query(
      `insert into public.memberships (user_id, company_id, role) values ($1::uuid, $2::bigint, 'manager'), ($3::uuid, $4::bigint, 'manager')`,
      [managerA, nord, managerB, sud],
    );
    await admin.query(
      `insert into public.memberships (user_id, company_id, role, manager_id) values ($1::uuid, $2::bigint, 'collaborateur', $3::uuid), ($4::uuid, $5::bigint, 'collaborateur', $6::uuid)`,
      [collabA, nord, managerA, collabB, sud, managerB],
    );
    const own = await admin.query<{ id: string }>(
      `insert into public.booking_requests (company_id, author_id, label) values ($1::bigint, $2::uuid, 'Demande équipe') returning id::text as id`,
      [nord, collabA],
    );
    await admin.query(
      `insert into public.booking_requests (company_id, author_id, label) values ($1::bigint, $2::uuid, 'Demande sud')`,
      [sud, collabB],
    );
    const requestId = Number(own.rows[0].id);

    const repository = createPostgresCompanyRepository(pool);
    const collab = await repository.findMembership(collabA);
    const manager = await repository.findMembership(managerA);
    if (!collab || !manager) {
      throw new Error('Membres absents');
    }

    const visible = await repository.listVisible(collab);
    expect(visible.map((row) => row.label)).toEqual(['Demande équipe']);

    expect(await repository.updateStatus(collab, requestId, 'approved')).toBeNull();
    const untouched = await admin.query<{ status: string }>(
      `select status from public.booking_requests where id = $1::bigint`,
      [requestId],
    );
    expect(untouched.rows[0]?.status).toBe('pending');

    const app = createApp({
      agent: async () => false,
      company: {
        repository,
        verify: async (token) => (token === 'manager-a' ? managerA : null),
        accounts: null,
      },
    });
    const decided = await request(app)
      .post(`/api/company/requests/${requestId}/decision`)
      .set('Authorization', 'Bearer manager-a')
      .send({ status: 'approved' });
    expect(decided.status).toBe(200);
    expect(decided.body.status).toBe('approved');

    const history = await admin.query<{ from_status: string | null; to_status: string; actor_id: string }>(
      `
      select from_status, to_status, actor_id::text as actor_id
      from public.booking_request_history
      where request_id = $1::bigint
      order by id
      `,
      [requestId],
    );
    expect(history.rows).toEqual([
      { from_status: null, to_status: 'pending', actor_id: collabA },
      { from_status: 'pending', to_status: 'approved', actor_id: managerA },
    ]);

    const again = await request(app)
      .post(`/api/company/requests/${requestId}/decision`)
      .set('Authorization', 'Bearer manager-a')
      .send({ status: 'refused' });
    expect(again.status).toBe(409);
  });
});
