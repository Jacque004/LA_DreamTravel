import { createClient } from '@supabase/supabase-js';

export type MemberVerifier = (token: string) => Promise<string | null>;

export function createMemberVerifier(
  supabaseUrl: string | undefined,
  serviceRoleKey: string | undefined,
): MemberVerifier | null {
  if (!supabaseUrl || !serviceRoleKey) {
    return null;
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return async (token: string) => {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) {
      return null;
    }
    return data.user.id;
  };
}
