import type { FlightOffer, FlightSearchPayload, FlightSearchResponse } from '../flights/types.ts';
import { explainError, httpFailure } from '../ui/text.ts';

export type TravelerInput = {
  givenName: string;
  familyName: string;
  birthDate: string;
};

export type ContactInput = {
  email: string;
  phone: string;
};

export type PriceChange = {
  previousCents: number;
  nextCents: number;
  currency: string;
  nextQuoteToken?: string;
};

export type PublicBooking = {
  reference: string;
  status: 'pending' | 'confirmed' | 'cancelled' | 'anomalie';
  fareState: 'matched' | 'price_changed' | 'unavailable';
  amountCents: number;
  previousAmountCents: number | null;
  currency: string;
  contact: ContactInput;
  travelers: TravelerInput[];
  offer: FlightOffer | null;
  search: FlightSearchPayload | null;
};

export type BookingCall =
  | { kind: 'checkout'; reference: string; checkoutUrl: string }
  | { kind: 'price_changed'; priceChange: PriceChange }
  | { kind: 'invalid'; message: string; fields?: Record<string, string> }
  | { kind: 'message'; message: string };

const apiBase = import.meta.env.VITE_API_URL ?? '';

export async function loadBookingConfig(): Promise<boolean> {
  try {
    const response = await fetch(`${apiBase}/api/bookings/config`, { headers: { Accept: 'application/json' } });
    if (!response.ok) {
      return false;
    }
    const body: unknown = await response.json();
    return isRecord(body) && body.demo === true;
  } catch {
    return false;
  }
}

export async function createBooking(input: {
  quoteToken: string;
  contact: ContactInput;
  travelers: TravelerInput[];
  demoIncrease?: boolean;
}): Promise<BookingCall> {
  return sendBooking(`${apiBase}/api/bookings`, {
    quoteToken: input.quoteToken,
    contact: input.contact,
    travelers: input.travelers,
    ...(input.demoIncrease ? { demoIncrease: true } : {}),
  });
}

export async function resumeCheckout(reference: string): Promise<BookingCall> {
  return sendBooking(`${apiBase}/api/bookings/${encodeURIComponent(reference)}/checkout`, {});
}

export async function loadBooking(reference: string): Promise<PublicBooking | null> {
  let response: Response;
  try {
    response = await fetch(`${apiBase}/api/bookings/${encodeURIComponent(reference)}`, {
      headers: { Accept: 'application/json' },
    });
  } catch {
    throw new Error('Le serveur est injoignable. Vérifiez votre connexion.');
  }
  if (response.status === 404) {
    return null;
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok || !isPublicBooking(body)) {
    const raw = isRecord(body) && typeof body.error === 'string' ? body.error : '';
    throw new Error(explainError(raw, httpFailure(response.status, 'La réservation est illisible.')));
  }
  return body;
}

export async function searchAgain(payload: FlightSearchPayload): Promise<FlightSearchResponse> {
  let response: Response;
  try {
    response = await fetch(`${apiBase}/api/flights/search`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error('Le serveur est injoignable. Vérifiez votre connexion.');
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok || !isSearchResponse(body)) {
    const raw = isRecord(body) && typeof body.error === 'string' ? body.error : '';
    throw new Error(explainError(raw, httpFailure(response.status, 'La recherche a échoué.')));
  }
  return body;
}

async function sendBooking(url: string, payload: unknown): Promise<BookingCall> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    return { kind: 'message', message: 'Le serveur est injoignable.' };
  }

  const body = await readJson(response);
  if (response.ok && isRecord(body) && typeof body.checkoutUrl === 'string' && typeof body.reference === 'string') {
    return { kind: 'checkout', reference: body.reference, checkoutUrl: body.checkoutUrl };
  }

  const raw = isRecord(body) && typeof body.error === 'string' ? body.error : '';
  const message = explainError(raw, httpFailure(response.status, 'La réservation a échoué.'));
  if (isRecord(body) && body.code === 'price_changed') {
    const priceChange = readPriceChange(body);
    if (priceChange) {
      return { kind: 'price_changed', priceChange };
    }
  }

  const fields = readFields(body);
  if (fields) {
    return { kind: 'invalid', message, fields };
  }
  return { kind: 'message', message };
}

function readPriceChange(body: Record<string, unknown>): PriceChange | null {
  if (
    typeof body.previousCents !== 'number' ||
    typeof body.nextCents !== 'number' ||
    typeof body.currency !== 'string'
  ) {
    return null;
  }
  return {
    previousCents: body.previousCents,
    nextCents: body.nextCents,
    currency: body.currency,
    ...(typeof body.nextQuoteToken === 'string' ? { nextQuoteToken: body.nextQuoteToken } : {}),
  };
}

function readFields(body: unknown): Record<string, string> | undefined {
  if (!isRecord(body) || !isRecord(body.fields)) {
    return undefined;
  }
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(body.fields)) {
    if (typeof value === 'string') {
      fields[key] = value;
    }
  }
  return Object.keys(fields).length > 0 ? fields : undefined;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function isPublicBooking(value: unknown): value is PublicBooking {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.reference === 'string' &&
    (value.status === 'pending' ||
      value.status === 'confirmed' ||
      value.status === 'cancelled' ||
      value.status === 'anomalie') &&
    (value.fareState === 'matched' ||
      value.fareState === 'price_changed' ||
      value.fareState === 'unavailable') &&
    typeof value.amountCents === 'number' &&
    (value.previousAmountCents === null || typeof value.previousAmountCents === 'number') &&
    typeof value.currency === 'string' &&
    isRecord(value.contact) &&
    typeof value.contact.email === 'string' &&
    typeof value.contact.phone === 'string' &&
    Array.isArray(value.travelers) &&
    (value.offer === null || isRecord(value.offer)) &&
    (value.search === null || isRecord(value.search))
  );
}

function isSearchResponse(value: unknown): value is FlightSearchResponse {
  return isRecord(value) && Array.isArray(value.currencyGroups) && Array.isArray(value.warnings);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
