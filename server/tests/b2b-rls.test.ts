import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { bootCluster, shutdownCluster, type EmbeddedCluster } from './postgres-cluster';

jest.setTimeout(120_000);

const DATABASE = 'la_dream_travel_b2b_test';
const NORD_ADMIN = '10000000-0000-4000-8000-000000000001';
const NORD_COLLAB = '10000000-0000-4000-8000-000000000003';
const SUD_COLLAB = '20000000-0000-4000-8000-000000000003';

type Fixture = {
  companyA: string;
  companyB: string;
  adminA: string;
  managerA: string;
  managerA2: string;
  collabA: string;
  collabA2: string;
  adminB: string;
  collabB: string;
  requestCollabA: string;
  requestCollabA2: string;
  requestManagerA: string;
  requestAdminA: string;
  requestCollabB: string;
};

type PgError = { code: string; message: string };

let cluster: EmbeddedCluster | undefined;
let port = 0;
let client!: Client;
let fixture: Fixture;

beforeAll(async () => {
  const booted = await bootCluster('la-dream-b2b-');
  cluster = booted.cluster;
  port = booted.port;
  await cluster.createDatabase(DATABASE);

  client = cluster.getPgClient(DATABASE, '127.0.0.1');
  await client.connect();
  if (client.host.includes('supabase')) {
    throw new Error('Les tests RLS ne doivent pas utiliser la base de démo');
  }
  expect(client.host).toBe('127.0.0.1');

  const where = await client.query<{ name: string; addr: string | null }>(
    `select current_database() as name, inet_server_addr()::text as addr`,
  );
  expect(where.rows[0]?.name).toBe(DATABASE);
  expect(where.rows[0]?.addr ?? '127.0.0.1').toMatch(/^(127\.|::1)/);

  await client.query(`set statement_timeout = '10s'`);
  await client.query(`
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
  await client.query('grant anon, authenticated to current_user');
  await runSql(
    client,
    `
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
    `,
  );

  const supabaseDir = join(__dirname, '..', '..', 'supabase');
  const migrationsDir = join(supabaseDir, 'migrations');
  const files = readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  for (const name of files) {
    await runSql(client, readFileSync(join(migrationsDir, name), 'utf8'));
  }
  await runSql(client, readFileSync(join(supabaseDir, 'seed.sql'), 'utf8'));
});

afterAll(async () => {
  await client?.end().catch(() => undefined);
  if (cluster) {
    await shutdownCluster(cluster, port);
  }
});

beforeEach(async () => {
  await client.query('rollback').catch(() => undefined);
  await client.query('begin');
  await client.query('reset role');
  fixture = await buildFixture(client);
});

afterEach(async () => {
  await client?.query('rollback').catch(() => undefined);
});

describe('isolation B2B', () => {
  it('isole les demandes de démo de chaque entreprise', async () => {
    await assume(client, NORD_COLLAB);
    const own = await client.query<{ label: string }>(
      `select label from public.booking_requests order by label`,
    );
    expect(own.rows.map((row) => row.label)).toEqual(['Demande collaborateur Nord']);
    const history = await client.query<{ from_status: string | null; to_status: string }>(
      `select from_status, to_status from public.booking_request_history order by id`,
    );
    expect(history.rows).toEqual([{ from_status: null, to_status: 'pending' }]);

    await restore(client);
    const sud = await client.query<{ id: string }>(
      `select id::text from public.booking_requests where label = 'Demande collaborateur Sud'`,
    );
    await assume(client, NORD_COLLAB);
    expect(await visibleRequest(client, sud.rows[0].id)).toBe(0);

    await assume(client, NORD_ADMIN);
    const company = await client.query<{ label: string }>(
      `select label from public.booking_requests order by label`,
    );
    expect(company.rows.map((row) => row.label)).toEqual([
      'Demande collaborateur Nord',
      'Demande manager Nord',
    ]);

    await assume(client, SUD_COLLAB);
    const south = await client.query<{ label: string }>(
      `select label from public.booking_requests order by label`,
    );
    expect(south.rows.map((row) => row.label)).toEqual(['Demande collaborateur Sud']);
  });

  it("refuse la lecture et la modification d'une autre entreprise", async () => {
    expect(await visibleRequest(client, fixture.requestCollabB)).toBe(1);
    await assume(client, fixture.collabA);
    expect(await visibleRequest(client, fixture.requestCollabB)).toBe(0);
    await expectUntouched(client, fixture.collabA, fixture.requestCollabB, 'approved');
    await expectUntouched(client, fixture.adminA, fixture.requestCollabB, 'refused');

    await assume(client, fixture.adminA);
    const membership = await client.query(
      `update public.memberships set role = 'manager' where user_id = $1`,
      [fixture.adminB],
    );
    expect(membership.rowCount).toBe(0);
    await restore(client);
    const role = await client.query<{ role: string }>(
      `select role from public.memberships where user_id = $1`,
      [fixture.adminB],
    );
    expect(role.rows[0]?.role).toBe('admin');

    await assume(client, fixture.adminA);
    await expectDenied(
      client,
      () =>
        client.query(
          `insert into public.booking_requests (company_id, author_id, label)
           values ($1, $2, 'autre entreprise')`,
          [fixture.companyB, fixture.collabB],
        ),
      { code: '42501' },
    );
    await expectDenied(
      client,
      () =>
        client.query(
          `insert into public.memberships (user_id, company_id, role)
           values ($1, $2, 'admin')`,
          [randomUUID(), fixture.companyB],
        ),
      { code: '42501' },
    );
    await restore(client);
    const leftover = await client.query(
      `select id from public.booking_requests where label = 'autre entreprise'`,
    );
    expect(leftover.rowCount).toBe(0);
  });

  it("empêche un collaborateur d'approuver ou de changer son rôle", async () => {
    await expectUntouched(client, fixture.collabA, fixture.requestCollabA, 'approved');
    await assume(client, fixture.collabA);
    const roleUpdate = await client.query(
      `update public.memberships
       set role = 'admin', manager_id = null
       where user_id = $1`,
      [fixture.collabA],
    );
    expect(roleUpdate.rowCount).toBe(0);
    await restore(client);
    const role = await client.query<{ role: string; manager_id: string }>(
      `select role, manager_id::text from public.memberships where user_id = $1`,
      [fixture.collabA],
    );
    expect(role.rows[0]).toEqual({ role: 'collaborateur', manager_id: fixture.managerA });
  });

  it("empêche un manager de décider la demande d'une autre équipe", async () => {
    await assume(client, fixture.managerA);
    expect(await visibleRequest(client, fixture.requestCollabA)).toBe(1);
    expect(await visibleRequest(client, fixture.requestCollabA2)).toBe(0);
    await expectUntouched(client, fixture.managerA, fixture.requestCollabA2, 'approved');
  });

  it("laisse l'admin lire la demande d'un collaborateur sans la décider", async () => {
    await assume(client, fixture.adminA);
    expect(await visibleRequest(client, fixture.requestCollabA)).toBe(1);
    await expectUntouched(client, fixture.adminA, fixture.requestCollabA, 'approved');
  });

  it('interdit de décider sa propre demande', async () => {
    await expectUntouched(client, fixture.collabA, fixture.requestCollabA, 'approved');
    await expectUntouched(client, fixture.managerA, fixture.requestManagerA, 'refused');
    await expectUntouched(client, fixture.adminA, fixture.requestAdminA, 'approved');
  });

  it('enregistre chaque décision autorisée dans la même transaction', async () => {
    await assume(client, fixture.managerA);
    const approved = await client.query(
      `update public.booking_requests set status = 'approved' where id = $1`,
      [fixture.requestCollabA],
    );
    expect(approved.rowCount).toBe(1);

    await restore(client);
    const request = await client.query<{ status: string; bumped: boolean }>(
      `select status, updated_at > created_at as bumped
       from public.booking_requests where id = $1`,
      [fixture.requestCollabA],
    );
    expect(request.rows[0]).toEqual({ status: 'approved', bumped: true });
    const history = await client.query<{
      from_status: string | null;
      to_status: string;
      actor_id: string;
    }>(
      `select from_status, to_status, actor_id::text
       from public.booking_request_history
       where request_id = $1
       order by id`,
      [fixture.requestCollabA],
    );
    expect(history.rows).toEqual([
      { from_status: null, to_status: 'pending', actor_id: fixture.collabA },
      { from_status: 'pending', to_status: 'approved', actor_id: fixture.managerA },
    ]);
    await expectUntouched(client, fixture.managerA, fixture.requestCollabA, 'refused');

    await assume(client, fixture.adminA);
    const refused = await client.query(
      `update public.booking_requests set status = 'refused' where id = $1`,
      [fixture.requestManagerA],
    );
    expect(refused.rowCount).toBe(1);
    await restore(client);
    const managerRequest = await client.query<{ status: string }>(
      `select status from public.booking_requests where id = $1`,
      [fixture.requestManagerA],
    );
    expect(managerRequest.rows[0]?.status).toBe('refused');
    const decision = await client.query<{ to_status: string; actor_id: string }>(
      `select to_status, actor_id::text
       from public.booking_request_history
       where request_id = $1 and from_status = 'pending'`,
      [fixture.requestManagerA],
    );
    expect(decision.rows).toEqual([{ to_status: 'refused', actor_id: fixture.adminA }]);
    await expectUntouched(client, fixture.adminA, fixture.requestManagerA, 'approved');
  });

  it("refuse une demande créée au nom d'autrui ou déjà approuvée", async () => {
    await assume(client, fixture.collabA);
    await expectDenied(
      client,
      () =>
        client.query(
          `insert into public.booking_requests (company_id, author_id, label)
           values ($1, $2, 'usurpation')`,
          [fixture.companyA, fixture.managerA],
        ),
      { code: '42501' },
    );
    await expectDenied(
      client,
      () =>
        client.query(
          `insert into public.booking_requests (company_id, author_id, label, status)
           values ($1, $2, 'deja approuvee', 'approved')`,
          [fixture.companyA, fixture.collabA],
        ),
      { message: 'Création uniquement au statut pending' },
    );
    await restore(client);
    const leftover = await client.query(
      `select id from public.booking_requests where label in ('usurpation', 'deja approuvee')`,
    );
    expect(leftover.rowCount).toBe(0);
  });

  it("interdit l'écriture directe dans l'historique", async () => {
    await assume(client, fixture.collabA);
    await expectDenied(
      client,
      () =>
        client.query(
          `insert into public.booking_request_history (request_id, to_status, actor_id)
           values ($1, 'approved', $2)`,
          [fixture.requestCollabA, fixture.collabA],
        ),
      { code: '42501' },
    );
    await expectDenied(
      client,
      () =>
        client.query(
          `update public.booking_request_history set to_status = 'refused' where request_id = $1`,
          [fixture.requestCollabA],
        ),
      { code: '42501' },
    );
    await expectDenied(
      client,
      () =>
        client.query(`delete from public.booking_request_history where request_id = $1`, [
          fixture.requestCollabA,
        ]),
      { code: '42501' },
    );
    await restore(client);
    const history = await client.query<{ to_status: string }>(
      `select to_status from public.booking_request_history where request_id = $1 order by id`,
      [fixture.requestCollabA],
    );
    expect(history.rows).toEqual([{ to_status: 'pending' }]);
  });

  it("refuse l'accès du rôle anon", async () => {
    await client.query('set local role anon');
    const who = await client.query<{ current_user: string }>('select current_user');
    expect(who.rows[0]?.current_user).toBe('anon');
    for (const table of ['companies', 'memberships', 'booking_requests', 'booking_request_history']) {
      await expectDenied(client, () => client.query(`select * from public.${table}`), { code: '42501' });
    }
    await restore(client);
  });

  it("interdit de modifier autre chose que le statut", async () => {
    await assume(client, fixture.managerA);
    await expectDenied(
      client,
      () =>
        client.query(`update public.booking_requests set label = 'pirate' where id = $1`, [
          fixture.requestCollabA,
        ]),
      { code: '42501' },
    );
    await restore(client);
    const label = await client.query<{ label: string }>(
      `select label from public.booking_requests where id = $1`,
      [fixture.requestCollabA],
    );
    expect(label.rows[0]?.label).toBe('Demande collaborateur');
  });

  it('protège le dernier administrateur', async () => {
    await assume(client, fixture.adminA);
    await expectDenied(
      client,
      () =>
        client.query(`update public.memberships set role = 'manager' where user_id = $1`, [
          fixture.adminA,
        ]),
      { message: 'Impossible de rétrograder le dernier administrateur' },
    );
    await expectDenied(
      client,
      () => client.query(`delete from public.memberships where user_id = $1`, [fixture.adminA]),
      { message: 'Impossible de supprimer le dernier administrateur' },
    );

    const second = randomUUID();
    await client.query(
      `insert into public.memberships (user_id, company_id, role) values ($1, $2, 'admin')`,
      [second, fixture.companyA],
    );
    const demoted = await client.query(
      `update public.memberships set role = 'manager' where user_id = $1`,
      [fixture.adminA],
    );
    expect(demoted.rowCount).toBe(1);
    await restore(client);
    const roles = await client.query<{ user_id: string; role: string }>(
      `select user_id::text, role from public.memberships
       where company_id = $1 and role = 'admin'`,
      [fixture.companyA],
    );
    expect(roles.rows).toEqual([{ user_id: second, role: 'admin' }]);
  });

  it('protège le rôle d’un manager qui a encore une équipe', async () => {
    await assume(client, fixture.adminA);
    await expectDenied(
      client,
      () =>
        client.query(`update public.memberships set role = 'admin' where user_id = $1`, [
          fixture.managerA,
        ]),
      { message: 'Impossible de changer le rôle d\'un manager qui a encore des collaborateurs' },
    );
    await restore(client);
    const before = await client.query<{ role: string }>(
      `select role from public.memberships where user_id = $1`,
      [fixture.managerA],
    );
    expect(before.rows[0]?.role).toBe('manager');

    await assume(client, fixture.adminA);
    await client.query(`update public.memberships set manager_id = $2 where user_id = $1`, [
      fixture.collabA,
      fixture.managerA2,
    ]);
    const promoted = await client.query(
      `update public.memberships set role = 'admin' where user_id = $1`,
      [fixture.managerA],
    );
    expect(promoted.rowCount).toBe(1);
  });
});

async function buildFixture(db: Client): Promise<Fixture> {
  const stamp = randomUUID().slice(0, 8);
  const adminA = randomUUID();
  const managerA = randomUUID();
  const managerA2 = randomUUID();
  const collabA = randomUUID();
  const collabA2 = randomUUID();
  const adminB = randomUUID();
  const collabB = randomUUID();
  const companyA = await insertCompany(db, `Entreprise A ${stamp}`);
  const companyB = await insertCompany(db, `Entreprise B ${stamp}`);

  await insertMember(db, adminA, companyA, 'admin');
  await insertMember(db, managerA, companyA, 'manager');
  await insertMember(db, managerA2, companyA, 'manager');
  await insertMember(db, collabA, companyA, 'collaborateur', managerA);
  await insertMember(db, collabA2, companyA, 'collaborateur', managerA2);
  await insertMember(db, adminB, companyB, 'admin');
  await insertMember(db, collabB, companyB, 'collaborateur', await insertManagerB(db, companyB));

  return {
    companyA,
    companyB,
    adminA,
    managerA,
    managerA2,
    collabA,
    collabA2,
    adminB,
    collabB,
    requestCollabA: await insertRequest(db, companyA, collabA, 'Demande collaborateur'),
    requestCollabA2: await insertRequest(db, companyA, collabA2, 'Demande autre équipe'),
    requestManagerA: await insertRequest(db, companyA, managerA, 'Demande manager'),
    requestAdminA: await insertRequest(db, companyA, adminA, 'Demande admin'),
    requestCollabB: await insertRequest(db, companyB, collabB, 'Demande autre entreprise'),
  };
}

async function insertManagerB(db: Client, companyId: string): Promise<string> {
  const managerB = randomUUID();
  await insertMember(db, managerB, companyId, 'manager');
  return managerB;
}

async function insertCompany(db: Client, name: string): Promise<string> {
  const result = await db.query<{ id: string }>(
    `insert into public.companies (name) values ($1) returning id::text`,
    [name],
  );
  return result.rows[0].id;
}

async function insertMember(
  db: Client,
  userId: string,
  companyId: string,
  role: 'admin' | 'manager' | 'collaborateur',
  managerId?: string,
): Promise<void> {
  await db.query(
    `insert into public.memberships (user_id, company_id, role, manager_id)
     values ($1, $2, $3, $4)`,
    [userId, companyId, role, managerId ?? null],
  );
}

async function insertRequest(
  db: Client,
  companyId: string,
  authorId: string,
  label: string,
): Promise<string> {
  const result = await db.query<{ id: string }>(
    `insert into public.booking_requests
       (company_id, author_id, label, created_at, updated_at)
     values ($1, $2, $3, clock_timestamp() - interval '1 hour', clock_timestamp() - interval '1 hour')
     returning id::text`,
    [companyId, authorId, label],
  );
  return result.rows[0].id;
}

async function assume(db: Client, userId: string): Promise<void> {
  await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
  await db.query(`select set_config('request.jwt.claims', $1, true)`, [
    JSON.stringify({ sub: userId, role: 'authenticated' }),
  ]);
  await db.query('set local role authenticated');
  const who = await db.query<{ current_user: string; bypass: boolean }>(
    `select current_user, rolbypassrls as bypass
     from pg_roles
     where rolname = current_user`,
  );
  if (who.rows[0]?.current_user !== 'authenticated' || who.rows[0]?.bypass !== false) {
    throw new Error('La session de test doit être authenticated, sans contournement de la RLS');
  }
}

async function restore(db: Client): Promise<void> {
  await db.query('reset role');
}

async function visibleRequest(db: Client, requestId: string): Promise<number> {
  const result = await db.query(`select id from public.booking_requests where id = $1`, [requestId]);
  return result.rowCount ?? 0;
}

async function expectUntouched(
  db: Client,
  userId: string,
  requestId: string,
  nextStatus: 'approved' | 'refused',
): Promise<void> {
  await restore(db);
  const before = await db.query<{ status: string; n: number }>(
    `select b.status,
            (select count(*)::int from public.booking_request_history h where h.request_id = b.id) as n
     from public.booking_requests b
     where b.id = $1`,
    [requestId],
  );
  await assume(db, userId);
  const updated = await db.query(`update public.booking_requests set status = $2 where id = $1`, [
    requestId,
    nextStatus,
  ]);
  expect(updated.rowCount).toBe(0);
  await restore(db);
  const after = await db.query<{ status: string; n: number }>(
    `select b.status,
            (select count(*)::int from public.booking_request_history h where h.request_id = b.id) as n
     from public.booking_requests b
     where b.id = $1`,
    [requestId],
  );
  expect(after.rows[0]).toEqual(before.rows[0]);
}

async function expectDenied(
  db: Client,
  run: () => Promise<unknown>,
  expected: { code?: string; message?: string },
): Promise<void> {
  await db.query('savepoint expected_error');
  try {
    await run();
  } catch (error) {
    const pgError = asPg(error);
    await db.query('rollback to savepoint expected_error');
    if (expected.code) {
      expect(pgError.code).toBe(expected.code);
    }
    if (expected.message) {
      expect(pgError.message).toContain(expected.message);
    }
    return;
  }
  throw new Error('La requête aurait dû être refusée');
}

function asPg(error: unknown): PgError {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    'message' in error &&
    typeof error.code === 'string' &&
    typeof error.message === 'string'
  ) {
    return { code: error.code, message: error.message };
  }
  throw error;
}

function statements(sql: string): string[] {
  const out: string[] = [];
  let current = '';
  let index = 0;
  let dollar: string | null = null;

  while (index < sql.length) {
    if (dollar) {
      if (sql.startsWith(dollar, index)) {
        current += dollar;
        index += dollar.length;
        dollar = null;
        continue;
      }
      current += sql[index];
      index += 1;
      continue;
    }

    if (sql.startsWith('--', index)) {
      const end = sql.indexOf('\n', index);
      index = end === -1 ? sql.length : end + 1;
      continue;
    }

    if (sql[index] === "'") {
      current += "'";
      index += 1;
      while (index < sql.length) {
        if (sql[index] === "'" && sql[index + 1] === "'") {
          current += "''";
          index += 2;
          continue;
        }
        current += sql[index];
        if (sql[index] === "'") {
          index += 1;
          break;
        }
        index += 1;
      }
      continue;
    }

    const marker = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(index));
    if (marker) {
      dollar = marker[0];
      current += dollar;
      index += dollar.length;
      continue;
    }

    if (sql[index] === ';') {
      const statement = current.trim();
      if (statement) {
        out.push(statement);
      }
      current = '';
      index += 1;
      continue;
    }

    current += sql[index];
    index += 1;
  }

  const tail = current.trim();
  if (tail) {
    out.push(tail);
  }
  return out;
}

async function runSql(db: Client, sql: string): Promise<void> {
  for (const statement of statements(sql)) {
    try {
      await db.query(statement);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${message}\nSQL: ${statement.slice(0, 200)}`);
    }
  }
}
