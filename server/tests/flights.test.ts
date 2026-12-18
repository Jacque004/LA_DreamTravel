import request from 'supertest';
import { createApp } from '../src/app';
import { AllProvidersFailedError, ProviderSearchError } from '../src/flights/errors';
import { decimalStringToCents } from '../src/flights/money';
import { applyMargin, groupOffersByCurrency } from '../src/flights/pricing';
import { createDuffelProvider } from '../src/flights/providers/duffel';
import { searchFlights } from '../src/flights/search';
import type { FlightProvider, FlightSearchQuery, Offer, PricedOffer } from '../src/flights/types';

const query: FlightSearchQuery = {
  origin: 'CDG',
  destination: 'JFK',
  departureDate: '2026-12-20',
  tripType: 'one_way',
  travelers: 1,
};

function offer(overrides: Partial<Offer> & Pick<Offer, 'id' | 'amountCents' | 'currency'>): Offer {
  return {
    provider: 'mock',
    airline: 'Air France',
    origin: 'CDG',
    destination: 'JFK',
    departureAt: '2026-12-20T09:10:00',
    arrivalAt: '2026-12-20T12:00:00',
    durationMinutes: 170,
    stops: 0,
    ...overrides,
  };
}

function priced(
  overrides: Partial<PricedOffer> & Pick<PricedOffer, 'id' | 'priceCents' | 'currency'>,
): PricedOffer {
  return {
    provider: 'mock',
    airline: 'Air France',
    origin: 'CDG',
    destination: 'JFK',
    departureAt: '2026-12-20T09:10:00',
    arrivalAt: '2026-12-20T12:00:00',
    durationMinutes: 170,
    stops: 0,
    ...overrides,
  };
}

describe('marge et tri des offres', () => {
  it('ajoute la marge en centimes', () => {
    expect(applyMargin(10_000, 1_500)).toBe(11_500);
    expect(applyMargin(0, 0)).toBe(0);
  });

  it('convertit un montant Duffel en centimes', () => {
    expect(decimalStringToCents('45.00')).toBe(4_500);
    expect(decimalStringToCents('120.50')).toBe(12_050);
    expect(decimalStringToCents('45.005')).toBe(4_501);
    expect(decimalStringToCents('45.004')).toBe(4_500);
  });

  it('trie par prix croissant dans chaque devise', async () => {
    const provider: FlightProvider = {
      name: 'mock',
      async search() {
        return [
          offer({
            id: 'cher',
            amountCents: 10_000,
            currency: 'EUR',
            departureAt: '2026-12-20T18:00:00',
          }),
          offer({
            id: 'abordable',
            amountCents: 4_000,
            currency: 'EUR',
            departureAt: '2026-12-20T08:00:00',
          }),
        ];
      },
    };

    const result = await searchFlights(query, [provider], {
      marginCents: 1_500,
      timeoutMs: 1_000,
    });

    expect(result.currencyGroups[0]?.offers.map((item) => item.priceCents)).toEqual([
      5_500, 11_500,
    ]);
    expect(result.currencyGroups[0]?.offers.map((item) => item.id)).toEqual([
      'abordable',
      'cher',
    ]);
  });

  it('laisse les devises dans des listes séparées', () => {
    const groups = groupOffersByCurrency([
      priced({ id: 'usd-cher', priceCents: 5_000, currency: 'USD', departureAt: '2026-12-20T18:00:00' }),
      priced({ id: 'eur-cher', priceCents: 9_000, currency: 'EUR' }),
      priced({ id: 'usd-tot', priceCents: 1_000, currency: 'usd', departureAt: '2026-12-20T07:00:00' }),
      priced({
        id: 'usd-meme-prix',
        priceCents: 5_000,
        currency: 'USD',
        departureAt: '2026-12-20T08:00:00',
      }),
      priced({ id: 'eur-abordable', priceCents: 2_000, currency: 'EUR' }),
    ]);

    expect(groups.map((group) => group.currency)).toEqual(['EUR', 'USD']);
    expect(groups[0]?.offers.map((item) => item.id)).toEqual(['eur-abordable', 'eur-cher']);
    expect(groups[1]?.offers.map((item) => item.id)).toEqual([
      'usd-tot',
      'usd-meme-prix',
      'usd-cher',
    ]);
    expect(groups[0]?.offers.every((item) => item.currency === 'EUR')).toBe(true);
    expect(groups[1]?.offers.every((item) => item.currency === 'USD')).toBe(true);
  });
});

describe('panne d’un fournisseur', () => {
  it('renvoie les offres restantes avec un avertissement', async () => {
    const available: FlightProvider = {
      name: 'mock',
      async search() {
        return [offer({ id: 'ok', amountCents: 8_000, currency: 'EUR' })];
      },
    };
    const failed: FlightProvider = {
      name: 'duffel',
      search() {
        return Promise.reject(new ProviderSearchError('Duffel est indisponible.'));
      },
    };

    const result = await searchFlights(query, [available, failed], {
      marginCents: 1_500,
      timeoutMs: 1_000,
    });

    expect(result.warnings).toEqual(['Duffel est indisponible.']);
    expect(result.currencyGroups).toHaveLength(1);
    expect(result.currencyGroups[0]?.offers[0]).toMatchObject({
      id: 'ok',
      priceCents: 9_500,
      currency: 'EUR',
    });
  });

  it('avertit si Duffel n’est pas configuré et conserve la démonstration', async () => {
    const result = await searchFlights(
      query,
      [
        {
          name: 'mock',
          async search() {
            return [offer({ id: 'demo', amountCents: 2_000, currency: 'EUR' })];
          },
        },
        createDuffelProvider({ token: undefined, timeoutMs: 1_000 }),
      ],
      { marginCents: 500, timeoutMs: 1_000 },
    );

    expect(result.warnings).toEqual(["Duffel n'est pas configuré."]);
    expect(result.currencyGroups[0]?.offers[0]?.id).toBe('demo');
  });

  it('n’attend pas un fournisseur qui ne répond pas', async () => {
    const result = await searchFlights(
      query,
      [
        {
          name: 'mock',
          async search() {
            return [offer({ id: 'ok', amountCents: 3_000, currency: 'EUR' })];
          },
        },
        {
          name: 'duffel',
          search() {
            return new Promise(() => undefined);
          },
        },
      ],
      { marginCents: 0, timeoutMs: 30 },
    );

    expect(result.warnings).toEqual(["Duffel n'a pas répondu à temps."]);
    expect(result.currencyGroups[0]?.offers[0]?.id).toBe('ok');
  });

  it('échoue si tous les fournisseurs échouent', async () => {
    const failed: FlightProvider = {
      name: 'mock',
      search() {
        return Promise.reject(new Error('panne'));
      },
    };

    await expect(
      searchFlights(query, [failed], { marginCents: 0, timeoutMs: 1_000 }),
    ).rejects.toBeInstanceOf(AllProvidersFailedError);
  });
});

describe('fournisseur Duffel', () => {
  const roundTrip: FlightSearchQuery = {
    ...query,
    tripType: 'round_trip',
    returnDate: '2026-12-27',
    travelers: 2,
  };

  const payload = {
    data: {
      live_mode: false,
      offers: [
        {
          id: 'off_test',
          total_amount: '45.00',
          total_currency: 'gbp',
          owner: { name: 'Ignoré si le transporteur est présent' },
          slices: [
            {
              duration: 'PT02H26M',
              segments: [
                {
                  departing_at: '2026-12-20T08:00:00',
                  arriving_at: '2026-12-20T09:10:00',
                  origin: { iata_code: 'CDG' },
                  destination: { iata_code: 'AMS' },
                  operating_carrier: { name: 'Air France' },
                  stops: [],
                },
                {
                  departing_at: '2026-12-20T10:00:00',
                  arriving_at: '2026-12-20T10:26:00',
                  origin: { iata_code: 'AMS' },
                  destination: { iata_code: 'JFK' },
                  operating_carrier: { name: 'KLM' },
                  stops: [],
                },
              ],
            },
            {
              duration: 'PT03H',
              segments: [
                {
                  departing_at: '2026-12-27T11:00:00',
                  arriving_at: '2026-12-27T14:00:00',
                  origin: { iata_code: 'JFK' },
                  destination: { iata_code: 'CDG' },
                  operating_carrier: { name: 'Air France' },
                  stops: [],
                },
              ],
            },
          ],
        },
      ],
    },
  };

  it('convertit une réponse de test sans appeler le réseau', async () => {
    let requestUrl = '';
    let requestInit: RequestInit | undefined;

    const provider = createDuffelProvider({
      token: 'duffel_test_fake',
      timeoutMs: 30_000,
      fetchImpl: async (input, init) => {
        requestUrl = String(input);
        requestInit = init;
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const offers = await provider.search(roundTrip);
    const headers = new Headers(requestInit?.headers);
    const body = JSON.parse(String(requestInit?.body)) as {
      data: { slices: unknown[]; passengers: unknown[] };
    };

    expect(requestUrl).toContain('return_offers=true');
    expect(requestUrl).toContain('supplier_timeout=20000');
    expect(headers.get('Duffel-Version')).toBe('v2');
    expect(headers.get('Authorization')).toBe('Bearer duffel_test_fake');
    expect(body.data.slices).toHaveLength(2);
    expect(body.data.passengers).toHaveLength(2);
    expect(offers[0]).toMatchObject({
      id: 'off_test',
      provider: 'duffel',
      airline: 'Air France · KLM',
      origin: 'CDG',
      destination: 'JFK',
      durationMinutes: 146,
      stops: 1,
      amountCents: 4_500,
      currency: 'GBP',
      returnDurationMinutes: 180,
      returnStops: 0,
      returnDepartureAt: '2026-12-27T11:00:00',
    });
  });

  it('refuse un jeton réel', async () => {
    const provider = createDuffelProvider({
      token: 'duffel_live_fake',
      timeoutMs: 1_000,
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: { live_mode: true, offers: [] } }), { status: 200 }),
    });

    await expect(provider.search(query)).rejects.toMatchObject({
      warning: 'Duffel est en mode réel. Utilisez un jeton de test.',
    });
  });
});

describe('POST /api/flights/search', () => {
  it('répond 400 avec les champs invalides', async () => {
    const response = await request(
      createApp({
        flightSearch: { providers: [], marginCents: 0, timeoutMs: 1_000 },
      }),
    )
      .post('/api/flights/search')
      .send({
        origin: 'cdg',
        destination: 'cdg',
        departureDate: '2026-12-20',
        tripType: 'round_trip',
        travelers: 1,
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Requête invalide');
    expect(response.body.fields.destination).toBe(
      'La destination doit être différente du départ',
    );
    expect(response.body.fields.returnDate).toBe('La date de retour est requise');

    const invalidDate = await request(
      createApp({
        flightSearch: { providers: [], marginCents: 0, timeoutMs: 1_000 },
      }),
    )
      .post('/api/flights/search')
      .send({
        origin: 'CDG',
        destination: 'JFK',
        departureDate: '2026-02-31',
        tripType: 'one_way',
        travelers: 1,
      });

    expect(invalidDate.status).toBe(400);
    expect(invalidDate.body.fields.departureDate).toBe('Date invalide');
  });

  it('renvoie les offres déjà margées et triées', async () => {
    const provider: FlightProvider = {
      name: 'mock',
      async search() {
        return [
          offer({ id: 'cher', amountCents: 10_000, currency: 'EUR' }),
          offer({ id: 'abordable', amountCents: 4_000, currency: 'EUR' }),
        ];
      },
    };

    const response = await request(
      createApp({
        flightSearch: {
          providers: [provider],
          marginCents: 1_500,
          timeoutMs: 1_000,
        },
      }),
    )
      .post('/api/flights/search')
      .send({
        origin: 'cdg',
        destination: 'jfk',
        departureDate: '2026-12-20',
        tripType: 'one_way',
        travelers: 1,
      });

    expect(response.status).toBe(200);
    expect(response.body.warnings).toEqual([]);
    expect(response.body.currencyGroups[0].offers.map((item: { id: string }) => item.id)).toEqual([
      'abordable',
      'cher',
    ]);
    expect(response.body.currencyGroups[0].offers[0].priceCents).toBe(5_500);
  });

  it('répond 502 quand aucun fournisseur ne répond', async () => {
    const provider: FlightProvider = {
      name: 'duffel',
      search() {
        return Promise.reject(new ProviderSearchError('Duffel est indisponible.'));
      },
    };

    const response = await request(
      createApp({
        flightSearch: {
          providers: [provider],
          marginCents: 0,
          timeoutMs: 1_000,
        },
      }),
    )
      .post('/api/flights/search')
      .send({
        origin: 'CDG',
        destination: 'JFK',
        departureDate: '2026-12-20',
        tripType: 'one_way',
        travelers: 1,
      });

    expect(response.status).toBe(502);
    expect(response.body).toEqual({
      error: "Aucun fournisseur n'a répondu",
      warnings: ['Duffel est indisponible.'],
    });
  });
});
