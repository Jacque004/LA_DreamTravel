import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const supabase = createSupabase();

export function endSession(): Promise<void> {
  if (!signingOut) {
    signingOut = (supabase?.auth.signOut({ scope: 'local' }) ?? Promise.resolve()).then(
      () => undefined,
      () => undefined,
    );
    void signingOut.finally(() => {
      signingOut = null;
    });
  }
  return signingOut;
}

function createSupabase(): SupabaseClient | null {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return null;
  }
  return createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
}

let signingOut: Promise<void> | null = null;
