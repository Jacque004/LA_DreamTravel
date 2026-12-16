import { useEffect } from 'react';
import Agency from './agency/Agency.tsx';
import BookingFlow from './booking/BookingFlow.tsx';
import Confirmation from './booking/Confirmation.tsx';
import { appPath, currentPagePath } from './ui/paths.ts';

type Page = 'confirmation' | 'agence' | 'search';

const TITLES: Record<Page, string> = {
  confirmation: 'Confirmation',
  agence: 'Agence',
  search: 'Vols',
};

export default function App() {
  const path = currentPagePath();
  const page: Page = path === '/confirmation' ? 'confirmation' : path === '/agence' ? 'agence' : 'search';

  useEffect(() => {
    document.title = `${TITLES[page]} · L.A Dream Travel`;
  }, [page]);

  return (
    <div className="flex min-h-screen flex-col bg-page text-ink [color-scheme:light]">
      <header className="bg-navy text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <a className="flex min-h-11 flex-col justify-center rounded-md" href={appPath('/')}>
            <span className="block text-base font-bold leading-tight tracking-tight">L.A Dream Travel</span>
            <span className="block text-xs font-normal text-white/75">Agence de voyages</span>
          </a>
          <nav aria-label="Principal" className="flex gap-1">
            <a className={page === 'agence' ? navIdle : navActive} href={appPath('/')}>
              Vols
            </a>
            <a className={page === 'agence' ? navActive : navIdle} href={appPath('/agence')}>
              Agence
            </a>
          </nav>
        </div>
      </header>
      <main className="flex-1">
        {page === 'confirmation' ? <Confirmation /> : page === 'agence' ? <Agency /> : <BookingFlow />}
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

const navActive =
  'inline-flex min-h-11 items-center rounded-md bg-white/15 px-3 text-sm font-semibold text-white';
const navIdle =
  'inline-flex min-h-11 items-center rounded-md px-3 text-sm font-semibold text-white/80 hover:bg-white/10 hover:text-white';
