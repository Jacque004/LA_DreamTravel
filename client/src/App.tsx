import FlightSearch from './flights/FlightSearch.tsx';

export default function App() {
  return (
    <div className="min-h-screen bg-page text-ink [color-scheme:light]">
      <header className="bg-navy text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5">
          <h1 className="text-xl font-bold tracking-tight">L.A Dream Travel</h1>
          <p className="text-sm font-semibold">Vols</p>
        </div>
      </header>
      <FlightSearch />
    </div>
  );
}