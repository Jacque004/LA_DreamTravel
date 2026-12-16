const STEPS = [
  { id: 'search', label: 'Recherche' },
  { id: 'offer', label: 'Offre' },
  { id: 'travelers', label: 'Voyageurs' },
  { id: 'review', label: 'Vérification' },
  { id: 'confirmation', label: 'Confirmation' },
] as const;

export type BookingStep = (typeof STEPS)[number]['id'];

export default function Steps({ current }: { current: BookingStep }) {
  const currentIndex = STEPS.findIndex((step) => step.id === current);

  return (
    <ol aria-label="Étapes de réservation" className="mx-auto flex max-w-6xl gap-2 overflow-x-auto px-4 py-4 text-sm">
      {STEPS.map((step, index) => {
        const active = step.id === current;
        const done = index < currentIndex;
        return (
          <li
            key={step.id}
            className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 ${
              active
                ? 'border-navy bg-navy font-semibold text-white'
                : done
                  ? 'border-blue bg-white font-semibold text-blue'
                  : 'border-line bg-white text-muted'
            }`}
            aria-current={active ? 'step' : undefined}
          >
            <span className="tabular-nums">{index + 1}</span>
            {step.label}
          </li>
        );
      })}
    </ol>
  );
}
