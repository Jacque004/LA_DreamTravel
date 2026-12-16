import { createClient } from '@supabase/supabase-js';

export type AgentVerifier = (token: string) => Promise<boolean>;

export function createAgentVerifier(
  supabaseUrl: string | undefined,
  serviceRoleKey: string | undefined,
): AgentVerifier | null {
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
      return false;
    }
    return data.user.app_metadata.role === 'agent';
  };
}
