import { z } from 'zod';
import { ProviderSearchError } from '../errors';
import { logger } from '../../logger';
import { decimalStringToCents } from '../money';
import type { FlightProvider, FlightSearchQuery, Offer } from '../types';

const OFFER_REQUEST_URL = 'https://api.duffel.com/air/offer_requests';
const MAX_OFFERS = 50;

const NOT_CONFIGURED = "Duffel n'est pas configuré.";
const TIMEOUT = "Duffel n'a pas répondu à temps.";
const REJECTED = 'Duffel a refusé le jeton.';
const LIVE_MODE = 'Duffel est en mode réel. Utilisez un jeton de test.';
const UNAVAILABLE = 'Duffel est indisponible.';

const segmentSchema = z
  .object({
    departing_at: z.string(),
    arriving_at: z.string(),
    origin: z.object({ iata_code: z.string().nullable().optional() }).passthrough(),
    destination: z.object({ iata_code: z.string().nullable().optional() }).passthrough(),
    operating_carrier: z.object({ name: z.string() }).passthrough().optional(),
    stops: z.array(z.unknown()).optional(),
  })
  .passthrough();

const sliceSchema = z
  .object({
    duration: z.string().nullable().optional(),
    segments: z.array(segmentSchema).min(1),
  })
  .passthrough();

const offerSchema = z
  .object({
    id: z.string().min(1),
    total_amount: z.string(),
    total_currency: z.string(),
    owner: z.object({ name: z.string() }).passthrough().optional(),
    slices: z.array(sliceSchema).min(1),
  })
  .passthrough();

const envelopeSchema = z
  .object({
    data: z
      .object({
        live_mode: z.boolean().optional(),
        offers: z.array(z.unknown()).optional(),
      })
      .passthrough(),
  })
  .passthrough();

type DuffelOptions = {
  token: string | undefined;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
};

export function createDuffelProvider(options: DuffelOptions): FlightProvider {
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    name: 'duffel',
    async search(query) {
      const token = options.token?.trim();
      if (!token) {
        throw new ProviderSearchError(NOT_CONFIGURED);
      }

      const supplierTimeoutMs = Math.min(50_000, Math.max(2_000, options.timeoutMs - 10_000));
      const url = new URL(OFFER_REQUEST_URL);
      url.searchParams.set('return_offers', 'true');
      url.searchParams.set('supplier_timeout', String(supplierTimeoutMs));

      try {
        const response = await fetchImpl(url, {
          method: 'POST',
          signal: AbortSignal.timeout(options.timeoutMs),
          headers: {
            Authorization: `Bearer ${token}`,
            'Duffel-Version': 'v2',
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            data: {
              slices: slicesFor(query),
              passengers: Array.from({ length: query.travelers }, () => ({ type: 'adult' })),
            },
          }),
        });

        if (!response.ok) {
          const detail = await errorDetail(response);
          const warning = response.status === 401 || response.status === 403 ? REJECTED : UNAVAILABLE;
          throw new ProviderSearchError(warning, `HTTP ${response.status} ${detail}`);
        }

        const body: unknown = await response.json();
        return mapDuffelBody(body, query);
      } catch (error) {
        if (error instanceof ProviderSearchError) {
          throw error;
        }
        if (isTimeoutError(error)) {
          throw new ProviderSearchError(TIMEOUT);
        }
        logger.warn(`Duffel : ${error instanceof Error ? error.message : 'erreur'}`);
        throw new ProviderSearchError(UNAVAILABLE);
      }
    },
    async getOffer(id, query) {
      const token = options.token?.trim();
      if (!token) {
        throw new ProviderSearchError(NOT_CONFIGURED);
      }

      try {
        const response = await fetchImpl(`https://api.duffel.com/air/offers/${encodeURIComponent(id)}`, {
          method: 'GET',
          signal: AbortSignal.timeout(options.timeoutMs),
          headers: {
            Authorization: `Bearer ${token}`,
            'Duffel-Version': 'v2',
            Accept: 'application/json',
          },
        });

        if (response.status === 404) {
          return null;
        }

        if (!response.ok) {
          const detail = await errorDetail(response);
          const warning = response.status === 401 || response.status === 403 ? REJECTED : UNAVAILABLE;
          throw new ProviderSearchError(warning, `HTTP ${response.status} ${detail}`);
        }

        const body: unknown = await response.json();
        const envelope = z.object({ data: z.unknown() }).passthrough().safeParse(body);
        if (!envelope.success) {
          throw new ProviderSearchError(UNAVAILABLE, 'Réponse illisible');
        }

        const data = envelope.data.data;
        if (isRecord(data) && data.live_mode === true) {
          throw new ProviderSearchError(LIVE_MODE);
        }

        return mapOffer(data, query) ?? null;
      } catch (error) {
        if (error instanceof ProviderSearchError) {
          throw error;
        }
        if (isTimeoutError(error)) {
          throw new ProviderSearchError(TIMEOUT);
        }
        logger.warn(`Duffel : ${error instanceof Error ? error.message : 'erreur'}`);
        throw new ProviderSearchError(UNAVAILABLE);
      }
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function slicesFor(query: FlightSearchQuery): Array<{
  origin: string;
  destination: string;
  departure_date: string;
}> {
  const outbound = {
    origin: query.origin,
    destination: query.destination,
    departure_date: query.departureDate,
  };

  if (query.tripType === 'round_trip' && query.returnDate) {
    return [
      outbound,
      {
        origin: query.destination,
        destination: query.origin,
        departure_date: query.returnDate,
      },
    ];
  }

  return [outbound];
}

function mapDuffelBody(body: unknown, query: FlightSearchQuery): Offer[] {
  const envelope = envelopeSchema.safeParse(body);
  if (!envelope.success) {
    throw new ProviderSearchError(UNAVAILABLE, 'Réponse illisible');
  }
  if (envelope.data.data.live_mode === true) {
    throw new ProviderSearchError(LIVE_MODE);
  }

  const rawOffers = envelope.data.data.offers;
  if (!rawOffers) {
    throw new ProviderSearchError(UNAVAILABLE, 'Offres absentes');
  }

  const mapped: Offer[] = [];
  let skipped = 0;

  for (const rawOffer of rawOffers) {
    const offer = mapOffer(rawOffer, query);
    if (offer) {
      mapped.push(offer);
    } else {
      skipped += 1;
    }
  }

  if (skipped > 0) {
    logger.warn(`Duffel : ${skipped} offre(s) ignorée(s)`);
  }
  if (rawOffers.length > 0 && mapped.length === 0) {
    throw new ProviderSearchError(UNAVAILABLE, 'Aucune offre lisible');
  }

  mapped.sort(
    (left, right) =>
      left.amountCents - right.amountCents || left.departureAt.localeCompare(right.departureAt),
  );
  return mapped.slice(0, MAX_OFFERS);
}

function mapOffer(rawOffer: unknown, query: FlightSearchQuery): Offer | undefined {
  const parsed = offerSchema.safeParse(rawOffer);
  if (!parsed.success) {
    return undefined;
  }

  const currency = parsed.data.total_currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    return undefined;
  }

  let amountCents: number;
  try {
    amountCents = decimalStringToCents(parsed.data.total_amount);
  } catch {
    return undefined;
  }

  const outbound = summarizeSlice(parsed.data.slices[0], query.origin, query.destination);
  if (!outbound) {
    return undefined;
  }

  const airline = airlineName(parsed.data);
  if (!airline) {
    return undefined;
  }

  const offer: Offer = {
    id: parsed.data.id,
    provider: 'duffel',
    airline,
    origin: outbound.origin,
    destination: outbound.destination,
    departureAt: outbound.departureAt,
    arrivalAt: outbound.arrivalAt,
    durationMinutes: outbound.durationMinutes,
    stops: outbound.stops,
    amountCents,
    currency,
  };

  const returnSlice = parsed.data.slices[1];
  if (returnSlice) {
    const inbound = summarizeSlice(returnSlice, query.destination, query.origin);
    if (!inbound) {
      return undefined;
    }
    offer.returnDepartureAt = inbound.departureAt;
    offer.returnArrivalAt = inbound.arrivalAt;
    offer.returnDurationMinutes = inbound.durationMinutes;
    offer.returnStops = inbound.stops;
  }

  return offer;
}

type ParsedSlice = z.infer<typeof sliceSchema>;
type ParsedOffer = z.infer<typeof offerSchema>;

function airlineName(offer: ParsedOffer): string | undefined {
  const names: string[] = [];
  for (const slice of offer.slices) {
    for (const segment of slice.segments) {
      const name = segment.operating_carrier?.name.trim();
      if (name && !names.includes(name)) {
        names.push(name);
      }
    }
  }

  if (names.length > 0) {
    return names.join(' · ').slice(0, 120);
  }

  const owner = offer.owner?.name.trim();
  return owner ? owner.slice(0, 120) : undefined;
}

function summarizeSlice(
  slice: ParsedSlice | undefined,
  fallbackOrigin: string,
  fallbackDestination: string,
):
  | {
      origin: string;
      destination: string;
      departureAt: string;
      arrivalAt: string;
      durationMinutes: number;
      stops: number;
    }
  | undefined {
  if (!slice) {
    return undefined;
  }

  const first = slice.segments[0];
  const last = slice.segments[slice.segments.length - 1];
  if (!first || !last) {
    return undefined;
  }

  const durationMinutes =
    (slice.duration ? isoDurationToMinutes(slice.duration) : undefined) ??
    minutesBetween(first.departing_at, last.arriving_at);
  if (durationMinutes === undefined) {
    return undefined;
  }

  const technicalStops = slice.segments.reduce(
    (sum, segment) => sum + (segment.stops?.length ?? 0),
    0,
  );

  return {
    origin: iataOr(first.origin.iata_code, fallbackOrigin),
    destination: iataOr(last.destination.iata_code, fallbackDestination),
    departureAt: first.departing_at,
    arrivalAt: last.arriving_at,
    durationMinutes,
    stops: slice.segments.length - 1 + technicalStops,
  };
}

function iataOr(value: string | null | undefined, fallback: string): string {
  if (value && /^[A-Za-z]{3}$/.test(value)) {
    return value.toUpperCase();
  }
  return fallback;
}

function isoDurationToMinutes(value: string): number | undefined {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!match) {
    return undefined;
  }
  if (
    match[1] === undefined &&
    match[2] === undefined &&
    match[3] === undefined &&
    match[4] === undefined
  ) {
    return undefined;
  }

  const total =
    Number(match[1] ?? 0) * 24 * 60 +
    Number(match[2] ?? 0) * 60 +
    Number(match[3] ?? 0) +
    (Number(match[4] ?? 0) >= 30 ? 1 : 0);

  return Number.isSafeInteger(total) ? total : undefined;
}

function minutesBetween(start: string, end: string): number | undefined {
  const startMs = localDateTimeMs(start);
  const endMs = localDateTimeMs(end);
  if (startMs === undefined || endMs === undefined || endMs < startMs) {
    return undefined;
  }
  return Math.round((endMs - startMs) / 60_000);
}

function localDateTimeMs(value: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) {
    return undefined;
  }
  return Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  );
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

async function errorDetail(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.slice(0, 500);
  } catch {
    return `HTTP ${response.status}`;
  }
}
