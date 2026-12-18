import request from 'supertest';
import { createApp } from '../src/app';
import { createMemoryBookingRepository } from '../src/bookings/memory';
import { signQuote } from '../src/bookings/quote';
import type { BookingRepository } from '../src/bookings/repository';
import type { BookingServices } from '../src/bookings/service';
import type { FlightSearchQuery, PricedOffer } from '../src/flights/types';
import { normalizeStripeEvent, StripeSignatureError, type StripeGateway } from '../src/stripe/gateway';

const SECRET = 'test-signing-secret';
const QUOTED_CENTS = 43_000;
const AGENT = 'Bearer agent-ok';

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

function quoteToken(priceCents: number): string {
  return signQuote(
    {
      exp: Date.now() + 60_000,
      query,
      offer: offer(priceCents),
      bumpCents: 0,
    },
    SECRET,
  );
}

type GatewayProbe = {
  gateway: StripeGateway;
  sessions: Array<{
    amountCents: number;
    currency: string;
    captureMethod: 'manual';
    productName: string;
    idempotencyKey: string;
  }>;
  captured: string[];
  captureCalls: string[];
  canceled: string[];
  expire(id: string): void;
  complete(id: string): void;
};

function createGateway(failConfirmAfterCapture = false): GatewayProbe & {
  armCrash(repository: BookingRepository): BookingRepository;
} {
  const sessions: GatewayProbe['sessions'] = [];
  const captured: string[] = [];
  const captureCalls: string[] = [];
  const canceled: string[] = [];
  const charged = new Set<string>();
  const remoteStatus = new Map<string, 'open' | 'complete' | 'expired'>();
  const known = new Map<string, { url: string; amountCents: number; currency: string; paymentId: number }>();

  const gateway: StripeGateway = {
    async createCheckoutSession(input) {
      const previous = [...known.entries()].find(([, value]) => value.paymentId === input.paymentId);
      if (previous && input.idempotencyKey === `checkout-${input.paymentId}`) {
        return { id: previous[0], url: previous[1].url };
      }
      sessions.push({
        amountCents: input.amountCents,
        currency: input.currency,
        captureMethod: input.captureMethod,
        productName: input.productName,
        idempotencyKey: input.idempotencyKey,
      });
      const id = `cs_${sessions.length}`;
      const url = `https://checkout.test/${id}`;
      known.set(id, {
        url,
        amountCents: input.amountCents,
        currency: input.currency,
        paymentId: input.paymentId,
      });
      remoteStatus.set(id, 'open');
      return { id, url };
    },
    async retrieveCheckoutSession(id) {
      const stored = known.get(id);
      if (!stored) {
        return null;
      }
      const status = remoteStatus.get(id) ?? 'open';
      return {
        id,
        url: status === 'open' ? stored.url : null,
        status,
        amountTotal: stored.amountCents,
        currency: stored.currency.toLowerCase(),
        bookingReference: null,
        paymentId: stored.paymentId,
        paymentIntentId: status === 'complete' ? `pi_${id}` : null,
      };
    },
    async capturePaymentIntent(id) {
      captureCalls.push(id);
      if (charged.has(id)) {
        return { chargeId: `ch_${id}` };
      }
      charged.add(id);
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

  return {
    gateway,
    sessions,
    captured,
    captureCalls,
    canceled,
    expire(id: string) {
      remoteStatus.set(id, 'expired');
    },
    complete(id: string) {
      remoteStatus.set(id, 'complete');
    },
    armCrash(repository) {
      if (!failConfirmAfterCapture) {
        return repository;
      }
      let crash = true;
      return {
        ...repository,
        async markConfirmed(input) {
          if (crash) {
            crash = false;
            throw new Error('écriture interrompue');
          }
          return repository.markConfirmed(input);
        },
      };
    },
  };
}

function createHarness(failConfirmAfterCapture = false) {
  const stripe = createGateway(failConfirmAfterCapture);
  const memory = createMemoryBookingRepository();
  const repository = stripe.armCrash(memory);
  const services: BookingServices = {
    repository,
    stripe: stripe.gateway,
    quoteSecret: SECRET,
    nodeEnv: 'test',
    requote: async () => offer(QUOTED_CENTS),
    clientOrigin: 'http://localhost:5173',
    now: () => Date.now(),
  };
  const app = createApp({
    bookings: services,
    agent: async (token) => token === 'agent-ok',
  });
  return { app, memory, ...stripe };
}

function passengerBody(token: string) {
  return {
    quoteToken: token,
    contact: { email: 'camille@example.com', phone: '+33612345678' },
    travelers: [{ givenName: 'Camille', familyName: 'Martin', birthDate: '1990-04-12' }],
  };
}

function completedEvent(id: string, reference: string, amount: number, currency: string, paymentIntent: string) {
  return {
    id,
    type: 'checkout.session.completed',
    data: {
      object: {
        id: `cs_${id}`,
        amount_total: amount,
        currency,
        metadata: { bookingReference: reference },
        payment_intent: paymentIntent,
      },
    },
  };
}

async function postEvent(app: ReturnType<typeof createApp>, body: unknown) {
  return request(app)
    .post('/api/webhooks/stripe')
    .set('Content-Type', 'application/json')
    .set('stripe-signature', 'valid')
    .send(JSON.stringify(body));
}

async function bookFlight(app: ReturnType<typeof createApp>) {
  const created = await request(app).post('/api/bookings').send(passengerBody(quoteToken(QUOTED_CENTS)));
  expect(created.status).toBe(201);
  return created.body.reference as string;
}

describe('agence et webhooks Stripe', () => {
  it('encaisse quand le montant et la devise correspondent', async () => {
    const harness = createHarness();
    const reference = await bookFlight(harness.app);
    const completed = await postEvent(
      harness.app,
      completedEvent('evt_match', reference, QUOTED_CENTS, 'eur', 'pi_match'),
    );

    expect(completed.status).toBe(200);
    expect(harness.captured).toEqual(['pi_match']);

    const detail = await request(harness.app)
      .get(`/api/agent/bookings/${reference}`)
      .set('Authorization', AGENT);
    expect(detail.body.status).toBe('confirmed');
    expect(detail.body.paymentStatus).toBe('succeeded');
    expect(detail.body.history.map((entry: { label: string }) => entry.label)).toEqual([
      'réservation créée',
      'paiement confirmé',
    ]);
  });

  it('passe en anomalie sans capture si le montant diffère', async () => {
    const harness = createHarness();
    const reference = await bookFlight(harness.app);
    const mismatch = await postEvent(
      harness.app,
      completedEvent('evt_amount', reference, 1_000, 'eur', 'pi_amount'),
    );

    expect(mismatch.status).toBe(200);
    expect(harness.captured).toEqual([]);
    expect(harness.canceled).toEqual(['pi_amount']);

    const detail = await request(harness.app)
      .get(`/api/agent/bookings/${reference}`)
      .set('Authorization', AGENT);
    expect(detail.body.status).toBe('anomalie');
    expect(detail.body.history.map((entry: { label: string }) => entry.label)).toEqual([
      'réservation créée',
      'montant incorrect',
    ]);

    const later = await postEvent(
      harness.app,
      completedEvent('evt_amount_later', reference, QUOTED_CENTS, 'eur', 'pi_later'),
    );
    expect(later.status).toBe(200);
    expect(harness.captured).toEqual([]);
    expect(harness.canceled).toEqual(['pi_amount', 'pi_later']);
  });

  it('passe en anomalie sans capture si la devise diffère', async () => {
    const harness = createHarness();
    const reference = await bookFlight(harness.app);
    const mismatch = await postEvent(
      harness.app,
      completedEvent('evt_currency', reference, QUOTED_CENTS, 'usd', 'pi_currency'),
    );

    expect(mismatch.status).toBe(200);
    expect(harness.captured).toEqual([]);
    expect(harness.canceled).toEqual(['pi_currency']);

    const detail = await request(harness.app)
      .get(`/api/agent/bookings/${reference}`)
      .set('Authorization', AGENT);
    expect(detail.body.status).toBe('anomalie');
    expect(detail.body.history.map((entry: { label: string }) => entry.label)).toEqual([
      'réservation créée',
      'devise incorrecte',
    ]);
  });

  it('ignore un événement déjà traité', async () => {
    const harness = createHarness();
    const reference = await bookFlight(harness.app);
    const body = completedEvent('evt_once', reference, QUOTED_CENTS, 'eur', 'pi_once');

    expect((await postEvent(harness.app, body)).status).toBe(200);
    expect((await postEvent(harness.app, body)).status).toBe(200);
    expect(harness.captured).toEqual(['pi_once']);
    expect(harness.captureCalls).toEqual(['pi_once']);
  });

  it('reprend un traitement interrompu sans second encaissement', async () => {
    const harness = createHarness(true);
    const reference = await bookFlight(harness.app);
    const body = completedEvent('evt_retry', reference, QUOTED_CENTS, 'eur', 'pi_retry');

    const failed = await postEvent(harness.app, body);
    expect(failed.status).toBe(500);
    expect(harness.captured).toEqual(['pi_retry']);

    const retried = await postEvent(harness.app, body);
    expect(retried.status).toBe(200);
    expect(harness.captured).toEqual(['pi_retry']);
    expect(harness.captureCalls).toEqual(['pi_retry', 'pi_retry']);

    const detail = await request(harness.app)
      .get(`/api/agent/bookings/${reference}`)
      .set('Authorization', AGENT);
    expect(detail.body.status).toBe('confirmed');
  });

  it('accuse réception d’une réservation inconnue sans la créer', async () => {
    const harness = createHarness();
    const unknown = await postEvent(
      harness.app,
      completedEvent('evt_unknown', 'RES-404', 45_000, 'eur', 'pi_unknown'),
    );
    expect(unknown.status).toBe(200);
    expect(harness.captured).toEqual([]);

    const missing = await request(harness.app)
      .get('/api/agent/bookings/RES-404')
      .set('Authorization', AGENT);
    expect(missing.status).toBe(404);

    const replay = await postEvent(
      harness.app,
      completedEvent('evt_unknown', 'RES-404', 45_000, 'eur', 'pi_unknown'),
    );
    expect(replay.status).toBe(200);
    expect(harness.captured).toEqual([]);
  });

  it('laisse la réservation en attente quand la session expire', async () => {
    const harness = createHarness();
    const reference = await bookFlight(harness.app);
    const expired = await postEvent(harness.app, {
      id: 'evt_expired',
      type: 'checkout.session.expired',
      data: {
        object: {
          id: 'cs_1',
          amount_total: QUOTED_CENTS,
          currency: 'eur',
          metadata: { bookingReference: reference },
          payment_intent: 'pi_expired',
        },
      },
    });

    expect(expired.status).toBe(200);
    expect(harness.captured).toEqual([]);
    expect(harness.canceled).toEqual(['pi_expired']);

    const detail = await request(harness.app)
      .get(`/api/agent/bookings/${reference}`)
      .set('Authorization', AGENT);
    expect(detail.body.status).toBe('pending');
    expect(detail.body.paymentStatus).toBe('canceled');
    expect(detail.body.history.map((entry: { label: string }) => entry.label)).toContain(
      'session expirée',
    );
  });

  it('marque le paiement échoué sans confirmer la réservation', async () => {
    const harness = createHarness();
    const reference = await bookFlight(harness.app);
    const failed = await postEvent(harness.app, {
      id: 'evt_failed',
      type: 'payment_intent.payment_failed',
      data: {
        object: {
          id: 'pi_failed',
          amount: QUOTED_CENTS,
          currency: 'eur',
          metadata: { bookingReference: reference },
        },
      },
    });

    expect(failed.status).toBe(200);
    expect(harness.captured).toEqual([]);

    const detail = await request(harness.app)
      .get(`/api/agent/bookings/${reference}`)
      .set('Authorization', AGENT);
    expect(detail.body.status).toBe('pending');
    expect(detail.body.paymentStatus).toBe('failed');
    expect(detail.body.history.map((entry: { label: string }) => entry.label)).toContain(
      'paiement échoué',
    );
  });

  it('calcule le réservé, l’encaissé et le restant hors anomalie et annulation', async () => {
    const harness = createHarness();
    await harness.memory.insertLedger({
      reference: 'RES-001',
      clientName: 'Client A',
      amountCents: 45_000,
      currency: null,
      status: 'pending',
    });
    await harness.memory.insertLedger({
      reference: 'RES-002',
      clientName: 'Client B',
      amountCents: 78_000,
      currency: 'EUR',
      status: 'confirmed',
      paymentStatus: 'succeeded',
    });
    await harness.memory.insertLedger({
      reference: 'RES-003',
      clientName: 'Client C',
      amountCents: 32_000,
      currency: 'EUR',
      status: 'cancelled',
    });
    await harness.memory.insertLedger({
      reference: 'ANOM-1',
      clientName: 'Client D',
      amountCents: 99_900,
      currency: 'EUR',
      status: 'anomalie',
    });

    const anonymous = await request(harness.app).get('/api/agent/summary');
    expect(anonymous.status).toBe(401);

    const forbidden = await request(harness.app)
      .get('/api/agent/summary')
      .set('Authorization', 'Bearer visiteur');
    expect(forbidden.status).toBe(403);

    const summary = await request(harness.app).get('/api/agent/summary').set('Authorization', AGENT);
    expect(summary.status).toBe(200);
    expect(summary.body).toEqual({
      reservedCents: 123_000,
      collectedCents: 78_000,
      remainingCents: 45_000,
    });

    const list = await request(harness.app).get('/api/agent/bookings').set('Authorization', AGENT);
    expect(list.body.bookings.map((booking: { reference: string }) => booking.reference)).toEqual(
      expect.arrayContaining(['RES-001', 'RES-002', 'RES-003', 'ANOM-1']),
    );
  });

  it('crée le lien de RES-001 au montant enregistré, en euros et en capture manuelle', async () => {
    const harness = createHarness();
    await harness.memory.insertLedger({
      reference: 'RES-001',
      clientName: 'Client A',
      amountCents: 45_000,
      currency: null,
      status: 'pending',
    });

    const link = await request(harness.app)
      .post('/api/agent/bookings/RES-001/payment-link')
      .set('Authorization', AGENT)
      .send({ amountCents: 100, currency: 'USD' });

    expect(link.status).toBe(200);
    expect(link.body.checkoutUrl).toMatch(/^https:\/\/checkout\.test\//);
    expect(harness.sessions).toHaveLength(1);
    expect(harness.sessions[0]).toMatchObject({
      amountCents: 45_000,
      currency: 'EUR',
      captureMethod: 'manual',
      productName: 'Réservation RES-001',
    });
    expect(harness.sessions[0]?.idempotencyKey).toMatch(/^checkout-\d+$/);

    const paid = await postEvent(
      harness.app,
      completedEvent('evt_res_001', 'RES-001', 45_000, 'eur', 'pi_res_001'),
    );
    expect(paid.status).toBe(200);
    expect(harness.captured).toEqual(['pi_res_001']);

    const detail = await request(harness.app)
      .get('/api/agent/bookings/RES-001')
      .set('Authorization', AGENT);
    expect(detail.body).toMatchObject({
      status: 'confirmed',
      amountCents: 45_000,
      currency: 'EUR',
      paymentStatus: 'succeeded',
    });
  });

  it('réutilise la session ouverte', async () => {
    const harness = createHarness();
    const created = await request(harness.app).post('/api/bookings').send(passengerBody(quoteToken(QUOTED_CENTS)));
    const again = await request(harness.app)
      .post(`/api/bookings/${created.body.reference as string}/checkout`)
      .send({});

    expect(again.status).toBe(200);
    expect(again.body.checkoutUrl).toBe(created.body.checkoutUrl);
    expect(harness.sessions).toHaveLength(1);
  });

  it('confirme le dossier en relisant la session Stripe', async () => {
    const harness = createHarness();
    const reference = await bookFlight(harness.app);
    harness.complete('cs_1');

    const booking = await request(harness.app).get(`/api/bookings/${reference}`);
    expect(booking.status).toBe(200);
    expect(booking.body.status).toBe('confirmed');
    expect(harness.captured).toEqual(['pi_cs_1']);
  });

  it('laisse le nouveau paiement en attente si l’ancienne session expire', async () => {
    const harness = createHarness();
    const reference = await bookFlight(harness.app);
    harness.expire('cs_1');

    const renewed = await request(harness.app).post(`/api/bookings/${reference}/checkout`).send({});
    expect(renewed.status).toBe(200);
    expect(harness.sessions).toHaveLength(2);

    const expired = await postEvent(harness.app, {
      id: 'evt_expired_late',
      type: 'checkout.session.expired',
      data: {
        object: {
          id: 'cs_1',
          amount_total: QUOTED_CENTS,
          currency: 'eur',
          metadata: { bookingReference: reference },
          payment_intent: 'pi_old',
        },
      },
    });
    expect(expired.status).toBe(200);
    expect(harness.captured).toEqual([]);

    const detail = await request(harness.app)
      .get(`/api/agent/bookings/${reference}`)
      .set('Authorization', AGENT);
    expect(detail.body.status).toBe('pending');
    expect(detail.body.paymentStatus).toBe('pending');
    expect(detail.body.payments.map((payment: { status: string; stripeCheckoutSessionId: string | null }) => ({
      status: payment.status,
      stripeCheckoutSessionId: payment.stripeCheckoutSessionId,
    }))).toEqual([
      { status: 'canceled', stripeCheckoutSessionId: 'cs_1' },
      { status: 'pending', stripeCheckoutSessionId: 'cs_2' },
    ]);
  });

  it('annule une seconde autorisation quand le dossier est déjà confirmé', async () => {
    const harness = createHarness();
    const reference = await bookFlight(harness.app);
    await postEvent(harness.app, completedEvent('evt_first', reference, QUOTED_CENTS, 'eur', 'pi_first'));

    const extra = await postEvent(
      harness.app,
      completedEvent('evt_extra', reference, QUOTED_CENTS, 'eur', 'pi_extra'),
    );
    expect(extra.status).toBe(200);
    expect(harness.captured).toEqual(['pi_first']);
    expect(harness.canceled).toContain('pi_extra');
  });

  it('ignore un échec qui vise un autre paiement', async () => {
    const harness = createHarness();
    const reference = await bookFlight(harness.app);
    const failed = await postEvent(harness.app, {
      id: 'evt_other_payment',
      type: 'payment_intent.payment_failed',
      data: {
        object: {
          id: 'pi_other',
          amount: QUOTED_CENTS,
          currency: 'eur',
          metadata: { bookingReference: reference, paymentId: '999' },
        },
      },
    });

    expect(failed.status).toBe(200);
    const detail = await request(harness.app)
      .get(`/api/agent/bookings/${reference}`)
      .set('Authorization', AGENT);
    expect(detail.body.status).toBe('pending');
    expect(detail.body.paymentStatus).toBe('pending');
    expect(detail.body.history.map((entry: { label: string }) => entry.label)).not.toContain('paiement échoué');
  });
});
