import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config({ path: resolve(process.cwd(), '.env') });

const email = process.argv[2]?.trim().toLowerCase();

if (!email || !email.includes('@')) {
  console.error('Usage : npm run create-agent -- agent@example.com');
  process.exit(1);
}

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error('SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont requis dans server/.env');
  process.exit(1);
}

async function main(): Promise<void> {
  const prompt = createInterface({ input: stdin, output: stdout });
  const password = (await prompt.question('Mot de passe : ')).trim();
  prompt.close();

  if (password.length < 8) {
    console.error('Le mot de passe doit contenir au moins 8 caractères.');
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  const created = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role: 'agent' },
  });

  if (!created.error) {
    console.log(`Agent créé : ${email}`);
    return;
  }

  const listed = await supabase.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (listed.error) {
    console.error(created.error.message);
    process.exit(1);
  }

  const existing = listed.data.users.find((user) => user.email?.toLowerCase() === email);
  if (!existing) {
    console.error(created.error.message);
    process.exit(1);
  }

  const updated = await supabase.auth.admin.updateUserById(existing.id, {
    password,
    email_confirm: true,
    app_metadata: { ...existing.app_metadata, role: 'agent' },
  });

  if (updated.error) {
    console.error(updated.error.message);
    process.exit(1);
  }

  console.log(`Rôle agent attribué à ${email}`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Création de l’agent impossible';
  console.error(message);
  process.exit(1);
});
