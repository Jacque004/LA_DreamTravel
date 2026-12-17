import { useEffect, useState, type ReactNode } from 'react';
import { apiUrl } from '../ui/api.ts';
import { AccountContext, type Account } from './account.tsx';
import { endSession, supabase } from './client.ts';
import { isRole } from './roles.ts';

export function AccountProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account>(() =>
    supabase
      ? { phase: 'loading' }
      : { phase: 'error', message: "La connexion n'est pas configurée." },
  );
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!supabase) {
      return;
    }

    let stopped = false;
    let seen = '';

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (stopped) {
        return;
      }
      if (!session || event === 'SIGNED_OUT') {
        seen = '';
        setAccount({ phase: 'anonymous' });
        return;
      }
      if (event === 'TOKEN_REFRESHED') {
        setAccount((current) =>
          current.phase === 'ready' ? { ...current, token: session.access_token } : current,
        );
        return;
      }
      if (event !== 'INITIAL_SESSION' && event !== 'SIGNED_IN') {
        return;
      }
      if (seen === session.access_token) {
        return;
      }
      seen = session.access_token;
      setAccount({ phase: 'loading' });
      void resolveAccount(session.access_token).then((next) => {
        if (!stopped) {
          setNotice(next.notice);
          setAccount(next.account);
        }
      });
    });

    return () => {
      stopped = true;
      data.subscription.unsubscribe();
    };
  }, [attempt]);

  return (
    <AccountContext.Provider
      value={{
        account,
        notice,
        clearNotice: () => setNotice(''),
        retry: () => setAttempt((value) => value + 1),
      }}
    >
      {children}
    </AccountContext.Provider>
  );
}

async function resolveAccount(token: string): Promise<{ account: Account; notice: string }> {
  let response: Response;
  try {
    response = await fetch(apiUrl('/api/me'), {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    });
  } catch {
    return {
      account: { phase: 'error', message: 'Le serveur est injoignable. Vérifiez votre connexion.' },
      notice: '',
    };
  }

  if (response.status === 401) {
    await endSession();
    return { account: { phase: 'anonymous' }, notice: '' };
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : "Le profil du compte est indisponible.";
    return { account: { phase: 'error', message }, notice: '' };
  }

  const role = body && typeof body === 'object' && 'role' in body ? body.role : undefined;
  if (role === null || role === undefined) {
    await endSession();
    return {
      account: { phase: 'anonymous' },
      notice: "Ce compte n'a pas d'accès à un espace.",
    };
  }
  if (!isRole(role)) {
    await endSession();
    return {
      account: { phase: 'anonymous' },
      notice: "Ce compte n'a pas d'accès à un espace.",
    };
  }
  return { account: { phase: 'ready', role, token }, notice: '' };
}
