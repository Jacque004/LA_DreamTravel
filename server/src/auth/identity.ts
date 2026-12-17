import { createClient } from '@supabase/supabase-js';

export type SignedInUser = {
  userId: string;
  agent: boolean;
};

export type IdentityVerifier = (token: string) => Promise<SignedInUser | null>;

export function createIdentityVerifier(
  supabaseUrl: string | undefined,
  serviceRoleKey: string | undefined,
): IdentityVerifier | null {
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
    return {
      userId: data.user.id,
      agent: data.user.app_metadata.role === 'agent',
    };
  };
}
