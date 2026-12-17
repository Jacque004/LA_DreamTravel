import { createClient } from '@supabase/supabase-js';
import type { Pool } from 'pg';

export class AccountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountError';
  }
}

export type AccountHit = { userId: string };

export type AccountDirectory = {
  findByEmail(email: string): Promise<AccountHit | null>;
  create(email: string, password: string): Promise<AccountHit>;
  setPassword(userId: string, password: string): Promise<void>;
  remove(userId: string): Promise<void>;
  emails(userIds: readonly string[]): Promise<Map<string, string>>;
};

export function createSupabaseAccountDirectory(
  supabaseUrl: string,
  serviceRoleKey: string,
  pool: Pool,
): AccountDirectory {
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  return {
    async findByEmail(email) {
      const result = await pool.query<{ id: string }>(
        `select id::text as id from auth.users where lower(email) = lower($1) limit 1`,
        [email],
      );
      const id = result.rows[0]?.id;
      return id ? { userId: id } : null;
    },

    async create(email, password) {
      const created = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (created.error || !created.data.user) {
        throw new AccountError(accountMessage(created.error?.message));
      }
      return { userId: created.data.user.id };
    },

    async setPassword(userId, password) {
      const updated = await supabase.auth.admin.updateUserById(userId, {
        password,
        email_confirm: true,
      });
      if (updated.error) {
        throw new AccountError(accountMessage(updated.error.message));
      }
    },

    async remove(userId) {
      const removed = await supabase.auth.admin.deleteUser(userId);
      if (removed.error) {
        throw new AccountError(accountMessage(removed.error.message));
      }
    },

    async emails(userIds) {
      const map = new Map<string, string>();
      if (userIds.length === 0) {
        return map;
      }
      const result = await pool.query<{ id: string; email: string | null }>(
        `select id::text as id, email from auth.users where id = any($1::uuid[])`,
        [userIds],
      );
      for (const row of result.rows) {
        if (row.email) {
          map.set(row.id, row.email);
        }
      }
      return map;
    },
  };
}

function accountMessage(message: string | undefined): string {
  if (!message) {
    return 'Création du compte impossible';
  }
  if (/already|registered|exists/i.test(message)) {
    return 'Ce compte existe déjà';
  }
  if (/password/i.test(message)) {
    return 'Mot de passe refusé';
  }
  return 'Création du compte impossible';
}
