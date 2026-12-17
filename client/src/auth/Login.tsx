import { useState, type FormEvent } from 'react';
import Alert from '../ui/Alert.tsx';
import Loading from '../ui/Loading.tsx';
import { btnPrimary, fieldInput, panel } from '../ui/styles.ts';
import { useAccount } from './account.tsx';
import { supabase } from './client.ts';
import { Redirect } from './Guard.tsx';
import { homePath } from './roles.ts';

export default function Login() {
  const { account, notice, clearNotice, retry } = useAccount();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [busy, setBusy] = useState(false);

  if (account.phase === 'loading') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8">
        <Loading label="Ouverture de la connexion…" />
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
  if (account.phase === 'ready') {
    return <Redirect to={homePath(account.role)} />;
  }

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setAuthError('');
    clearNotice();
    if (!supabase) {
      setAuthError("La connexion n'est pas configurée.");
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) {
      const offline = /fetch|network|failed/i.test(error.message);
      setAuthError(
        offline
          ? "Le serveur d'authentification est injoignable. Vérifiez votre connexion."
          : 'Identifiants refusés.',
      );
    }
  }

  return (
    <section className="mx-auto max-w-md px-4 py-8">
      <h2 className="mb-1 text-xl font-bold">Connexion</h2>
      <p className="mb-4 text-sm text-muted">E-mail et mot de passe. L'accès dépend du compte.</p>
      <form className={`${panel} p-4`} onSubmit={(event) => void signIn(event)}>
        <label className="mb-3 block text-sm font-semibold" htmlFor="login-email">
          E-mail
          <input
            id="login-email"
            className={`${fieldInput} mt-1 font-normal`}
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </label>
        <label className="mb-4 block text-sm font-semibold" htmlFor="login-password">
          Mot de passe
          <input
            id="login-password"
            className={`${fieldInput} mt-1 font-normal`}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </label>
        {(notice || authError) && (
          <div className="mb-3">
            <Alert>{notice || authError}</Alert>
          </div>
        )}
        <button className={`${btnPrimary} w-full sm:w-auto`} type="submit" disabled={busy}>
          {busy ? 'Connexion…' : 'Se connecter'}
        </button>
      </form>
    </section>
  );
}
