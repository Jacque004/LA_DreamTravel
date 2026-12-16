import { createHmac, timingSafeEqual } from 'crypto';
import type { FlightSearchQuery, PricedOffer } from '../flights/types';

export const QUOTE_TTL_MS = 2 * 60 * 60 * 1000;

export type SignedQuote = {
  exp: number;
  query: FlightSearchQuery;
  offer: PricedOffer;
  bumpCents: number;
};

export function signQuote(quote: SignedQuote, secret: string): string {
  const payload = Buffer.from(JSON.stringify(quote), 'utf8').toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

export function verifyQuote(token: string, secret: string, nowMs: number): SignedQuote | null {
  const separator = token.indexOf('.');
  if (separator <= 0 || separator === token.length - 1) {
    return null;
  }

  const payload = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  const expected = createHmac('sha256', secret).update(payload).digest('base64url');
  const received = Buffer.from(signature);
  const known = Buffer.from(expected);
  if (received.length !== known.length || !timingSafeEqual(received, known)) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (!isSignedQuote(parsed) || parsed.exp <= nowMs) {
    return null;
  }

  return {
    exp: parsed.exp,
    query: parsed.query,
    offer: offerSnapshot(parsed.offer),
    bumpCents: parsed.bumpCents,
  };
}

export function offerSnapshot(offer: PricedOffer): PricedOffer {
  return {
    id: offer.id,
    provider: offer.provider,
    airline: offer.airline,
    origin: offer.origin,
    destination: offer.destination,
    departureAt: offer.departureAt,
    arrivalAt: offer.arrivalAt,
    ...(offer.returnDepartureAt ? { returnDepartureAt: offer.returnDepartureAt } : {}),
    ...(offer.returnArrivalAt ? { returnArrivalAt: offer.returnArrivalAt } : {}),
    durationMinutes: offer.durationMinutes,
    ...(offer.returnDurationMinutes !== undefined
      ? { returnDurationMinutes: offer.returnDurationMinutes }
      : {}),
    stops: offer.stops,
    ...(offer.returnStops !== undefined ? { returnStops: offer.returnStops } : {}),
    priceCents: offer.priceCents,
    currency: offer.currency,
  };
}

function isSignedQuote(value: unknown): value is SignedQuote {
  if (!isRecord(value)) {
    return false;
  }
  if (typeof value.exp !== 'number' || !Number.isFinite(value.exp)) {
    return false;
  }
  if (typeof value.bumpCents !== 'number' || !Number.isInteger(value.bumpCents) || value.bumpCents < 0) {
    return false;
  }
  return isQuery(value.query) && isPricedOffer(value.offer);
}

function isQuery(value: unknown): value is FlightSearchQuery {
  if (!isRecord(value)) {
    return false;
  }
  if (!isAirport(value.origin) || !isAirport(value.destination)) {
    return false;
  }
  if (typeof value.departureDate !== 'string' || typeof value.travelers !== 'number') {
    return false;
  }
  if (value.tripType !== 'one_way' && value.tripType !== 'round_trip') {
    return false;
  }
  if (value.returnDate !== undefined && typeof value.returnDate !== 'string') {
    return false;
  }
  return Number.isInteger(value.travelers) && value.travelers >= 1 && value.travelers <= 9;
}

function isPricedOffer(value: unknown): value is PricedOffer {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.id === 'string' &&
    (value.provider === 'mock' || value.provider === 'duffel') &&
    typeof value.airline === 'string' &&
    isAirport(value.origin) &&
    isAirport(value.destination) &&
    typeof value.departureAt === 'string' &&
    typeof value.arrivalAt === 'string' &&
    typeof value.durationMinutes === 'number' &&
    typeof value.stops === 'number' &&
    typeof value.priceCents === 'number' &&
    Number.isInteger(value.priceCents) &&
    value.priceCents >= 0 &&
    isAirport(value.currency)
  );
}

function isAirport(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
