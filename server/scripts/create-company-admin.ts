import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import { Pool } from 'pg';

dotenv.config({ path: resolve(process.cwd(), '.env') });

const email = process.argv[2]?.trim().toLowerCase();
const companyName = process.argv[3]?.trim();

if (!email || !email.includes('@') || !companyName) {
  console.error('Usage : npm run create-company-admin -- admin@example.com "Nord Voyages"');
  process.exit(1);
}

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const databaseUrl = process.env.DATABASE_URL;

if (!supabaseUrl || !serviceRoleKey || !databaseUrl) {
  console.error('SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY et DATABASE_URL sont requis dans server/.env');
  process.exit(1);
}

async function main(): Promise<void> {
  const password = await readPassword();
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const created = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });

  let userId = created.data.user?.id;
  if (!userId) {
    const listed = await supabase.auth.admin.listUsers({ page: 1, perPage: 200 });
    if (listed.error) {
      console.error(created.error?.message ?? 'Création du compte impossible');
      process.exit(1);
    }
    userId = listed.data.users.find((user) => user.email?.toLowerCase() === email)?.id;
    if (!userId) {
      console.error(created.error?.message ?? 'Création du compte impossible');
      process.exit(1);
    }
    const updated = await supabase.auth.admin.updateUserById(userId, {
      password,
      email_confirm: true,
    });
    if (updated.error) {
      console.error(updated.error.message);
      process.exit(1);
    }
  }

  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const company = await pool.query<{ id: string }>(
      `select id::text as id from public.companies where name = $1`,
      [companyName],
    );
    const companyId = company.rows[0]?.id;
    if (!companyId) {
      console.error(`Entreprise introuvable : ${companyName}`);
      process.exit(1);
    }

    const existing = await pool.query<{ company_id: string; role: string }>(
      `select company_id::text as company_id, role from public.memberships where user_id = $1::uuid`,
      [userId],
    );
    const row = existing.rows[0];
    if (row && (row.company_id !== companyId || row.role !== 'admin')) {
      console.error('Ce compte appartient déjà à une entreprise');
      process.exit(1);
    }
    if (!row) {
      await pool.query(
        `insert into public.memberships (user_id, company_id, role) values ($1::uuid, $2::bigint, 'admin')`,
        [userId, companyId],
      );
    }
  } finally {
    await pool.end();
  }

  console.log(`Administrateur prêt : ${email} · ${companyName}`);
}

async function readPassword(): Promise<string> {
  const fromEnv = process.env.COMPANY_ADMIN_PASSWORD?.trim();
  if (fromEnv) {
    if (fromEnv.length < 8) {
      console.error('Le mot de passe doit contenir au moins 8 caractères.');
      process.exit(1);
    }
    return fromEnv;
  }

  const prompt = createInterface({ input: stdin, output: stdout });
  const password = (await prompt.question('Mot de passe : ')).trim();
  prompt.close();
  if (password.length < 8) {
    console.error('Le mot de passe doit contenir au moins 8 caractères.');
    process.exit(1);
  }
  return password;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Création de l'administrateur impossible";
  console.error(message);
  process.exit(1);
});
