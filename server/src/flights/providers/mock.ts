import type { FlightProvider, FlightSearchQuery, Offer } from '../types';

const TEMPLATES = [
  {
    code: 'TO',
    airline: 'Transavia',
    stops: 1,
    baseCents: 7_900,
    hour: 6,
    minute: 40,
    extraMinutes: 110,
  },
  {
    code: 'AF',
    airline: 'Air France',
    stops: 0,
    baseCents: 14_200,
    hour: 9,
    minute: 10,
    extraMinutes: 0,
  },
  {
    code: 'LH',
    airline: 'Lufthansa',
    stops: 0,
    baseCents: 16_800,
    hour: 18,
    minute: 45,
    extraMinutes: 25,
  },
] as const;

export function createMockProvider(): FlightProvider {
  return {
    name: 'mock',
    search(query) {
      return Promise.resolve(buildOffers(query));
    },
    getOffer(id, query) {
      const found = buildOffers(query).find((offer) => offer.id === id);
      return Promise.resolve(found ?? null);
    },
  };
}

function buildOffers(query: FlightSearchQuery): Offer[] {
  const weight = routeWeight(query.origin, query.destination);
  const roundTrip = query.tripType === 'round_trip' && query.returnDate !== undefined;

  return TEMPLATES.map((template) => {
    const durationMinutes = 70 + weight * 12 + template.extraMinutes;
    const baseCents = template.baseCents + weight * 100;
    const tripCents = roundTrip ? Math.round((baseCents * 185) / 100) : baseCents;
    const departureAt = localIso(query.departureDate, template.hour, template.minute, 0);
    const arrivalAt = localIso(
      query.departureDate,
      template.hour,
      template.minute,
      durationMinutes,
    );

    const offer: Offer = {
      id: `mock-${template.code}-${query.origin}-${query.destination}-${query.departureDate}-${query.tripType}`,
      provider: 'mock',
      airline: template.airline,
      origin: query.origin,
      destination: query.destination,
      departureAt,
      arrivalAt,
      durationMinutes,
      stops: template.stops,
      amountCents: tripCents * query.travelers,
      currency: 'EUR',
    };

    if (roundTrip && query.returnDate) {
      offer.returnDepartureAt = localIso(query.returnDate, 11, 5, 0);
      offer.returnArrivalAt = localIso(query.returnDate, 11, 5, durationMinutes);
      offer.returnDurationMinutes = durationMinutes;
      offer.returnStops = template.stops;
    }

    return offer;
  });
}

function routeWeight(origin: string, destination: string): number {
  let total = 0;
  for (const char of `${origin}${destination}`) {
    total += char.charCodeAt(0);
  }
  return total % 40;
}

function localIso(date: string, hour: number, minute: number, plusMinutes: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) {
    throw new Error('Date de démonstration invalide');
  }

  const start = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    hour,
    minute,
  );
  const next = new Date(start + plusMinutes * 60_000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}T${pad(next.getUTCHours())}:${pad(next.getUTCMinutes())}:00`;
}
