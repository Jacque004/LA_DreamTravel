import { panel } from './styles.ts';

export default function Loading({ label, plain = false }: { label: string; plain?: boolean }) {
  const className = plain
    ? 'flex items-center gap-3 text-sm text-muted'
    : `${panel} flex items-center gap-3 px-4 py-6 text-sm text-muted`;
  return (
    <p className={className} role="status">
      <span
        aria-hidden="true"
        className="inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-line border-t-blue"
      />
      {label}
    </p>
  );
}
