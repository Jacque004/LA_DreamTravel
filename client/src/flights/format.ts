export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours <= 0) {
    return `${rest} min`;
  }
  if (rest === 0) {
    return `${hours} h`;
  }
  return `${hours} h ${rest} min`;
}

export function providerLabel(provider: string): string {
  if (provider === 'duffel') {
    return 'Duffel';
  }
  if (provider === 'mock') {
    return 'Démonstration';
  }
  return 'Fournisseur';
}

export function formatStops(stops: number): string {
  if (stops <= 0) {
    return 'Direct';
  }
  if (stops === 1) {
    return '1 escale';
  }
  return `${stops} escales`;
}

export function scheduleParts(iso: string): { time: string; day: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(iso);
  if (!match) {
    return { time: iso, day: '' };
  }

  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const day = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date);

  return { time: match[4], day };
}

export function formatPrice(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency,
    }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}
