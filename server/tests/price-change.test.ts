import request from 'supertest';
import { createApp } from '../src/app';
import { assessFare, authorizationToCancel, DEMO_PRICE_INCREASE_CENTS } from '../src/bookings/fare';
import { createMemoryBookingRepository } from '../src/bookings/memory';
import { signQuote } from '../src/bookings/quote';
import type { BookingServices } from '../src/bookings/service';
import type { FlightSearchQuery, PricedOffer } from '../src/flights/types';
import { normalizeStripeEvent, StripeSignatureError, type StripeGateway } from '../src/stripe/gateway';

const SECRET = 'test-signing-secret';
const QUOTED_CENTS = 43_000;
const RAISED_CENTS = 49_500;

const query: FlightSearchQuery = {
  origin: 'CDG',
  destination: 'JFK',
  departureDate: '2026-12-20',
  tripType: 'one_way',
  travelers: 1,
};

function offer(priceCents: number): PricedOffer {
  return {
    id: 'mock-AF-CDG-JFK-2026-12-20-one_way',
    provider: 'mock',
    airline: 'Air France',
    origin: 'CDG',
    destination: 'JFK',
    departureAt: '2026-12-20T09:10:00',
    arrivalAt: '2026-12-20T17:40:00',
    durationMinutes: 510,
    stops: 0,
    priceCents,
    currency: 'EUR',
  };
}

function quoteToken(priceCents: number, bumpCents = 0): string {
  return signQuote(
    {
      exp: Date.now() + 60_000,
      query,
      offer: offer(priceCents),
      bumpCents,
    },
    SECRET,
  );
}

function passengerBody(token: string, extra: Record<string, unknown> = {}) {
  return {
    quoteToken: token,
    contact: { email: 'camille@example.com', phone: '+33612345678' },
    travelers: [{ givenName: 'Camille', familyName: 'Martin', birthDate: '1990-04-12' }],
    ...extra,
  };
}

function createFakeStripe() {
  const sessions: Array<{
    reference: string;
    amountCents: number;
    currency: string;
    captureMethod: 'manual';
    bookingReference: string;
  }> = [];
  const captured: string[] = [];
  const canceled: string[] = [];

  const gateway: StripeGateway = {
    async createCheckoutSession(input) {
      sessions.push({
        reference: input.reference,
        amountCents: input.amountCents,
        currency: input.currency,
        captureMethod: input.captureMethod,
        bookingReference: input.reference,
      });
      const id = `cs_${sessions.length}`;
      return { id, url: `https://checkout.test/${id}` };
    },
    async retrieveCheckoutSession(id) {
      return {
        id,
        url: `https://checkout.test/${id}`,
        status: 'open' as const,
        amountTotal: null,
        currency: null,
        bookingReference: null,
        paymentId: null,
        paymentIntentId: null,
      };
    },
    async capturePaymentIntent(id) {
      captured.push(id);
      return { chargeId: `ch_${id}` };
    },
    async cancelPaymentIntent(id) {
      canceled.push(id);
    },
    constructEvent(rawBody, signature) {
      if (signature !== 'valid') {
        throw new StripeSignatureError();
      }
      return normalizeStripeEvent(JSON.parse(rawBody.toString('utf8')) as {
        id: string;
        type: string;
        data: { object: unknown };
      });
    },
  };

  return { gateway, sessions, captured, canceled };
}

function createHarness(options?: {
  nodeEnv?: 'development' | 'test' | 'production';
  liveCents?: () => number | null;
}) {
  const stripe = createFakeStripe();
  const repository = createMemoryBookingRepository();
  const liveCents = options?.liveCents ?? (() => QUOTED_CENTS);
  const services: BookingServices = {
    repository,
    stripe: stripe.gateway,
    quoteSecret: SECRET,
    nodeEnv: options?.nodeEnv ?? 'test',
    requote: async () => {
      const cents = liveCents();
      return cents === null ? null : offer(cents);
    },
    clientOrigin: 'http://localhost:5173',
    now: () => Date.now(),
  };
  const app = createApp({ bookings: services });
  return { app, ...stripe, repository };
}

describe('hausse de tarif', () => {
  it('passe de 430 € à 495 € et demande d’annuler l’autorisation précédente', () => {
    const assessment = assessFare({
      quotedCents: QUOTED_CENTS,
      liveCents: QUOTED_CENTS,
      bumpCents: DEMO_PRICE_INCREASE_CENTS,
    });

    expect(assessment).toEqual({
      kind: 'price_changed',
      previousCents: QUOTED_CENTS,
      nextCents: RAISED_CENTS,
    });
    expect(
      authorizationToCancel({
        assessment,
        paymentIntentId: 'pi_old',
        paymentStatus: 'pending',
      }),
    ).toBe('pi_old');
    expect(
      authorizationToCancel({
        assessment: { kind: 'proceed', priceCents: QUOTED_CENTS },
        paymentIntentId: 'pi_old',
        paymentStatus: 'pending',
      }),
    ).toBeNull();
  });

  it('ignore le montant envoyé par le client et ouvre une capture manuelle', async () => {
    const harness = createHarness();
    const response = await request(harness.app)
      .post('/api/bookings')
      .send(passengerBody(quoteToken(QUOTED_CENTS), { amountCents: 100 }));

    expect(response.status).toBe(201);
    expect(response.body.checkoutUrl).toMatch(/^https:\/\/checkout\.test\//);
    expect(harness.sessions).toEqual([
      {
        reference: response.body.reference,
        amountCents: QUOTED_CENTS,
        currency: 'EUR',
        captureMethod: 'manual',
        bookingReference: response.body.reference,
      },
    ]);
  });

  it('refuse la session quand le tarif passe de 430 € à 495 €', async () => {
    const harness = createHarness({ liveCents: () => RAISED_CENTS });
    const response = await request(harness.app)
      .post('/api/bookings')
      .send(passengerBody(quoteToken(QUOTED_CENTS), { amountCents: QUOTED_CENTS }));

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      code: 'price_changed',
      previousCents: QUOTED_CENTS,
      nextCents: RAISED_CENTS,
      currency: 'EUR',
    });
    expect(typeof response.body.nextQuoteToken).toBe('string');
    expect(harness.sessions).toHaveLength(0);
    expect(harness.captured).toHaveLength(0);
    expect(harness.canceled).toHaveLength(0);
  });

  it('simule la hausse de 65 € en démonstration, puis encaisse le nouveau montant', async () => {
    const harness = createHarness();
    const raised = await request(harness.app)
      .post('/api/bookings')
      .send(passengerBody(quoteToken(QUOTED_CENTS), { demoIncrease: true }));

    expect(raised.status).toBe(409);
    expect(raised.body.previousCents).toBe(QUOTED_CENTS);
    expect(raised.body.nextCents).toBe(RAISED_CENTS);
    expect(harness.sessions).toHaveLength(0);

    const accepted = await request(harness.app)
      .post('/api/bookings')
      .send(passengerBody(raised.body.nextQuoteToken as string));

    expect(accepted.status).toBe(201);
    expect(harness.sessions[0]?.amountCents).toBe(RAISED_CENTS);

    const completed = await request(harness.app)
      .post('/api/webhooks/stripe')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 'valid')
      .send(
        JSON.stringify({
          id: 'evt_demo_ok',
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'cs_demo',
              amount_total: RAISED_CENTS,
              currency: 'eur',
              metadata: { bookingReference: accepted.body.reference },
              payment_intent: 'pi_demo',
            },
          },
        }),
      );

    expect(completed.status).toBe(200);
    expect(harness.captured).toEqual(['pi_demo']);
    expect(harness.canceled).toHaveLength(0);

    const confirmation = await request(harness.app).get(
      `/api/bookings/${accepted.body.reference as string}`,
    );
    expect(confirmation.status).toBe(200);
    expect(confirmation.body.status).toBe('confirmed');
    expect(confirmation.body.amountCents).toBe(RAISED_CENTS);
  });

  it('annule l’autorisation de 430 € si le tarif vaut 495 € avant la capture', async () => {
    const live = { cents: QUOTED_CENTS };
    const harness = createHarness({ liveCents: () => live.cents });
    const created = await request(harness.app)
      .post('/api/bookings')
      .send(passengerBody(quoteToken(QUOTED_CENTS)));
    expect(created.status).toBe(201);

    live.cents = RAISED_CENTS;
    const completed = await request(harness.app)
      .post('/api/webhooks/stripe')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 'valid')
      .send(
        JSON.stringify({
          id: 'evt_raise',
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'cs_raise',
              amount_total: QUOTED_CENTS,
              currency: 'eur',
              metadata: { bookingReference: created.body.reference },
              payment_intent: 'pi_old',
            },
          },
        }),
      );

    expect(completed.status).toBe(200);
    expect(harness.canceled).toEqual(['pi_old']);
    expect(harness.captured).toHaveLength(0);

    const confirmation = await request(harness.app).get(
      `/api/bookings/${created.body.reference as string}`,
    );
    expect(confirmation.body).toMatchObject({
      status: 'pending',
      fareState: 'price_changed',
      previousAmountCents: QUOTED_CENTS,
      amountCents: RAISED_CENTS,
      currency: 'EUR',
    });
    expect(confirmation.body.travelers).toEqual([
      { givenName: 'Camille', familyName: 'Martin', birthDate: '1990-04-12' },
    ]);

    const detail = await harness.repository.agencyDetail(created.body.reference as string);
    expect(detail?.history.map((entry) => entry.label)).toEqual([
      'réservation créée',
      'tarif modifié',
    ]);
  });

  it('ouvre une nouvelle session à 495 € après avoir annulé l’autorisation de 430 €', async () => {
    const live = { cents: QUOTED_CENTS };
    const harness = createHarness({ liveCents: () => live.cents });
    const created = await request(harness.app)
      .post('/api/bookings')
      .send(passengerBody(quoteToken(QUOTED_CENTS)));
    expect(created.status).toBe(201);

    live.cents = RAISED_CENTS;
    await request(harness.app)
      .post('/api/webhooks/stripe')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 'valid')
      .send(
        JSON.stringify({
          id: 'evt_then_accept',
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'cs_then_accept',
              amount_total: QUOTED_CENTS,
              currency: 'eur',
              metadata: { bookingReference: created.body.reference },
              payment_intent: 'pi_old',
            },
          },
        }),
      );

    const accepted = await request(harness.app)
      .post(`/api/bookings/${created.body.reference as string}/checkout`)
      .send({});

    expect(accepted.status).toBe(200);
    expect(accepted.body.checkoutUrl).toMatch(/^https:\/\/checkout\.test\//);
    expect(harness.sessions.map((session) => session.amountCents)).toEqual([
      QUOTED_CENTS,
      RAISED_CENTS,
    ]);
    expect(harness.canceled).toEqual(['pi_old']);
    expect(harness.captured).toHaveLength(0);
  });

  it('refuse une signature Stripe invalide et ignore les autres événements', async () => {
    const harness = createHarness();
    const created = await request(harness.app)
      .post('/api/bookings')
      .send(passengerBody(quoteToken(QUOTED_CENTS)));

    const invalid = await request(harness.app)
      .post('/api/webhooks/stripe')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 'invalid')
      .send(JSON.stringify({ id: 'evt_bad', type: 'checkout.session.completed', data: { object: {} } }));
    expect(invalid.status).toBe(400);

    const ignored = await request(harness.app)
      .post('/api/webhooks/stripe')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 'valid')
      .send(
        JSON.stringify({
          id: 'evt_other',
          type: 'invoice.paid',
          data: { object: { id: 'in_other' } },
        }),
      );
    expect(ignored.status).toBe(200);
    expect(harness.captured).toHaveLength(0);
    expect(harness.canceled).toHaveLength(0);

    const booking = await request(harness.app).get(`/api/bookings/${created.body.reference as string}`);
    expect(booking.body.status).toBe('pending');
  });

  it('refuse la simulation de hausse en production', async () => {
    const harness = createHarness({ nodeEnv: 'production' });
    const response = await request(harness.app)
      .post('/api/bookings')
      .send(passengerBody(quoteToken(QUOTED_CENTS), { demoIncrease: true }));

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('La simulation de hausse est réservée à la démonstration');
    expect(harness.sessions).toHaveLength(0);
  });
});
