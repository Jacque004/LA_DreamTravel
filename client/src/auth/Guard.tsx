import { useEffect, type ReactNode } from 'react';
import Loading from '../ui/Loading.tsx';
import Alert from '../ui/Alert.tsx';
import { btnPrimary } from '../ui/styles.ts';
import { goTo } from '../ui/paths.ts';
import { useAccount } from './account.tsx';
import { homePath, type Role } from './roles.ts';

export function Redirect({ to }: { to: string }) {
  useEffect(() => {
    goTo(to);
  }, [to]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <Loading label="Redirection…" />
    </div>
  );
}

export function Guard({ role, children }: { role: Role; children: ReactNode }) {
  const { account, retry } = useAccount();

  if (account.phase === 'loading') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8">
        <Loading label="Vérification de l'accès…" />
      </div>
    );
  }
  if (account.phase === 'error') {
    return (
      <section className="mx-auto max-w-md space-y-3 px-4 py-8">
        <Alert>{account.message}</Alert>
        <button className={btnPrimary} type="button" onClick={retry}>
          Réessayer
        </button>
      </section>
    );
  }
  if (account.phase !== 'ready') {
    return <Redirect to="/login" />;
  }
  if (account.role !== role) {
    return <Redirect to={homePath(account.role)} />;
  }
  return children;
}

export function SendHome() {
  const { account, retry } = useAccount();

  if (account.phase === 'loading') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8">
        <Loading label="Vérification de l'accès…" />
      </div>
    );
  }
  if (account.phase === 'error') {
    return (
      <section className="mx-auto max-w-md space-y-3 px-4 py-8">
        <Alert>{account.message}</Alert>
        <button className={btnPrimary} type="button" onClick={retry}>
          Réessayer
        </button>
      </section>
    );
  }
  if (account.phase !== 'ready') {
    return <Redirect to="/login" />;
  }
  return <Redirect to={homePath(account.role)} />;
}
