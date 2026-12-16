import type { ReactNode } from 'react';

export default function Alert({
  children,
  tone = 'danger',
}: {
  children: ReactNode;
  tone?: 'danger' | 'warning' | 'info';
}) {
  const toneClass =
    tone === 'warning'
      ? 'border-warning bg-warning-soft text-ink'
      : tone === 'info'
        ? 'border-blue bg-navy-soft text-ink'
        : 'border-danger bg-danger-soft text-danger';

  return (
    <div className={`rounded-lg border px-4 py-3 text-sm ${toneClass}`} role={tone === 'info' ? 'status' : 'alert'}>
      {children}
    </div>
  );
}
