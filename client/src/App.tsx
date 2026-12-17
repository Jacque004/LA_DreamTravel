import { useEffect } from 'react';
import Agency from './agency/Agency.tsx';
import { useAccount } from './auth/account.tsx';
import { AccountProvider } from './auth/AccountProvider.tsx';
import { Guard, SendHome } from './auth/Guard.tsx';
import Login from './auth/Login.tsx';
import { homePath } from './auth/roles.ts';
import BookingFlow from './booking/BookingFlow.tsx';
import Company from './company/Company.tsx';
import Confirmation from './booking/Confirmation.tsx';
import { appPath, currentPagePath } from './ui/paths.ts';

type Page =
  | { kind: 'search' }
  | { kind: 'confirmation' }
  | { kind: 'login' }
  | { kind: 'admin' }
  | { kind: 'b2b'; role: 'admin' | 'manager' | 'collaborateur' }
  | { kind: 'legacy' };

const TITLES: Record<Page['kind'], string> = {
  search: 'Vols',
  confirmation: 'Confirmation',
  login: 'Connexion',
  admin: 'Agence',
  b2b: 'Entreprise',
  legacy: 'Connexion',
};

export default function App() {
  return (
    <AccountProvider>
      <Shell />
    </AccountProvider>
  );
}

function Shell() {
  const path = currentPagePath();
  const page = resolvePage(path);
  const { account } = useAccount();

  useEffect(() => {
    document.title = `${TITLES[page.kind]} · L.A Dream Travel`;
  }, [page.kind]);

  const spaceHref = account.phase === 'ready' ? homePath(account.role) : '/login';
  const spaceLabel = account.phase === 'ready' ? 'Espace' : 'Connexion';
  const spaceActive = page.kind === 'login' || page.kind === 'admin' || page.kind === 'b2b' || page.kind === 'legacy';

  return (
    <div className="flex min-h-screen flex-col bg-page text-ink [color-scheme:light]">
      <header className="bg-navy text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <a className="flex min-h-11 flex-col justify-center rounded-md" href={appPath('/')}>
            <span className="block text-base font-bold leading-tight tracking-tight">L.A Dream Travel</span>
            <span className="block text-xs font-normal text-white/75">Agence de voyages</span>
          </a>
          <nav aria-label="Principal" className="flex flex-wrap gap-1">
            <a className={page.kind === 'search' ? navActive : navIdle} href={appPath('/')}>
              Vols
            </a>
            <a className={spaceActive ? navActive : navIdle} href={appPath(spaceHref)}>
              {spaceLabel}
            </a>
          </nav>
        </div>
      </header>
      <main className="flex-1">
        {page.kind === 'confirmation' ? (
          <Confirmation />
        ) : page.kind === 'login' ? (
          <Login />
        ) : page.kind === 'admin' ? (
          <Guard role="agent">
            <Agency />
          </Guard>
        ) : page.kind === 'b2b' ? (
          <Guard role={page.role}>
            <Company />
          </Guard>
        ) : page.kind === 'legacy' ? (
          <SendHome />
        ) : (
          <BookingFlow />
        )}
      </main>
      <footer className="mt-8 border-t border-line bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-4 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>L.A Dream Travel</p>
          <p>Réservation de vols pour vos clients</p>
        </div>
      </footer>
    </div>
  );
}

function resolvePage(path: string): Page {
  if (path === '/confirmation') {
    return { kind: 'confirmation' };
  }
  if (path === '/login') {
    return { kind: 'login' };
  }
  if (path === '/admin') {
    return { kind: 'admin' };
  }
  if (path === '/b2b/admin' || path === '/b2b/manager' || path === '/b2b/collaborateur') {
    return { kind: 'b2b', role: path.slice('/b2b/'.length) as 'admin' | 'manager' | 'collaborateur' };
  }
  if (path === '/agence' || path === '/entreprise' || path === '/b2b') {
    return { kind: 'legacy' };
  }
  return { kind: 'search' };
}

const navActive =
  'inline-flex min-h-11 items-center rounded-md bg-white/15 px-3 text-sm font-semibold text-white';
const navIdle =
  'inline-flex min-h-11 items-center rounded-md px-3 text-sm font-semibold text-white/80 hover:bg-white/10 hover:text-white';
