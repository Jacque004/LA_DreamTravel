import type { ReactNode } from 'react';

type Tone = 'pending' | 'confirmed' | 'cancelled' | 'anomalie' | 'failed' | 'neutral';

const toneClass: Record<Tone, string> = {
  pending: 'bg-warning-soft text-ink ring-warning/50',
  confirmed: 'bg-success-soft text-success ring-success/25',
  cancelled: 'bg-page text-muted ring-line',
  anomalie: 'bg-danger-soft text-danger ring-danger/25',
  failed: 'bg-danger-soft text-danger ring-danger/25',
  neutral: 'bg-page text-muted ring-line',
};

export default function StatusBadge({ children, tone }: { children: ReactNode; tone: Tone }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${toneClass[tone]}`}>
      {children}
    </span>
  );
}
