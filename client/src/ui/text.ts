const KNOWN: Record<string, string> = {
  'Not found': 'Élément introuvable.',
  'Internal server error': 'Une erreur est survenue. Réessayez dans un instant.',
  'Failed to fetch': 'Le serveur est injoignable. Vérifiez votre connexion.',
  'NetworkError when attempting to fetch resource.': 'Le serveur est injoignable. Vérifiez votre connexion.',
  'Load failed': 'Le serveur est injoignable. Vérifiez votre connexion.',
  'Too many requests, please try again later.': 'Trop de requêtes. Patientez un instant, puis réessayez.',
};

export type BookingStatus = 'pending' | 'confirmed' | 'cancelled' | 'anomalie';
export type PaymentStatus = 'pending' | 'succeeded' | 'failed' | 'refunded' | 'canceled';

export function bookingStatusLabel(status: BookingStatus): string {
  switch (status) {
    case 'pending':
      return 'En attente';
    case 'confirmed':
      return 'Confirmée';
    case 'cancelled':
      return 'Annulée';
    case 'anomalie':
      return 'Anomalie';
  }
}

export function bookingTone(status: BookingStatus): 'pending' | 'confirmed' | 'cancelled' | 'anomalie' {
  return status;
}

export function paymentTone(
  status: PaymentStatus | null,
): 'pending' | 'confirmed' | 'cancelled' | 'failed' | 'neutral' {
  switch (status) {
    case 'pending':
      return 'pending';
    case 'succeeded':
      return 'confirmed';
    case 'failed':
      return 'failed';
    case 'refunded':
    case 'canceled':
      return 'cancelled';
    default:
      return 'neutral';
  }
}

export function paymentStatusLabel(status: PaymentStatus | null): string {
  switch (status) {
    case 'pending':
      return 'En attente';
    case 'succeeded':
      return 'Encaissé';
    case 'failed':
      return 'Échoué';
    case 'refunded':
      return 'Remboursé';
    case 'canceled':
      return 'Annulé';
    default:
      return 'Aucun';
  }
}

export function explainError(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message.trim() : typeof error === 'string' ? error.trim() : '';
  if (!raw) {
    return fallback;
  }
  const known = KNOWN[raw];
  if (known) {
    return known;
  }
  if (looksTechnical(raw)) {
    return fallback;
  }
  return raw;
}

export function httpFailure(status: number, fallback: string): string {
  if (status === 429) {
    return 'Trop de requêtes. Patientez un instant, puis réessayez.';
  }
  if (status === 401) {
    return 'Authentification requise.';
  }
  if (status === 403) {
    return 'Accès réservé aux agents.';
  }
  if (status === 404) {
    return 'Élément introuvable.';
  }
  if (status >= 500) {
    return 'Une erreur est survenue. Réessayez dans un instant.';
  }
  return fallback;
}

export function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function formatClock(date: Date): string {
  return new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(date);
}

function looksTechnical(raw: string): boolean {
  return (
    /^(TypeError|Error|ECONN|ENOT|getaddrinfo|Unexpected token|<!DOCTYPE)/.test(raw) ||
    raw.includes('SQL') ||
    raw.length > 240
  );
}
