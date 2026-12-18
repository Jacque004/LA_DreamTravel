import { ProviderSearchError } from '../flights/errors';
import type { PricedOffer } from '../flights/types';
import { logger } from '../logger';
import type { CheckoutCompleted, PaymentFailed, StripeGateway } from '../stripe/gateway';
import { assessFare, authorizationToCancel, bumpForRequest, type FareAssessment } from './fare';
import { offerSnapshot, QUOTE_TTL_MS, signQuote, verifyQuote, type SignedQuote } from './quote';
import type { BookingRepository, StoredBooking, StoredPayment } from './repository';
import { bookingRequestSchema, fieldErrors } from './schema';

export type BookingServices = {
  repository: BookingRepository;
  stripe: StripeGateway;
  quoteSecret: string;
  nodeEnv: 'development' | 'test' | 'production';
  requote: (quote: Pick<SignedQuote, 'offer' | 'query'>) => Promise<PricedOffer | null>;
  clientOrigin: string;
  now: () => number;
};

export type BookingOutcome =
  | { type: 'checkout'; reference: string; checkoutUrl: string }
  | {
      type: 'price_changed';
      previousCents: number;
      nextCents: number;
      currency: string;
      nextQuoteToken?: string;
    }
  | { type: 'unavailable' }
  | { type: 'invalid'; fields: Record<string, string> }
  | { type: 'invalid_quote' }
  | { type: 'demo_forbidden' }
  | { type: 'not_found' }
  | { type: 'already_confirmed' }
  | { type: 'provider_down'; message: string };

export type PublicBooking = {
  reference: string;
  status: StoredBooking['status'];
  fareState: StoredBooking['fareState'];
  amountCents: number;
  previousAmountCents: number | null;
  currency: string;
  contact: { email: string; phone: string };
  travelers: Array<{ givenName: string; familyName: string; birthDate: string }>;
  offer: PricedOffer | null;
  search: StoredBooking['searchQuery'];
};

export async function placeBooking(services: BookingServices, body: unknown): Promise<BookingOutcome> {
  const parsed = bookingRequestSchema.safeParse(body);
  if (!parsed.success) {
    return { type: 'invalid', fields: fieldErrors(parsed.error) };
  }

  const quote = verifyQuote(parsed.data.quoteToken, services.quoteSecret, services.now());
  if (!quote) {
    return { type: 'invalid_quote' };
  }

  if (parsed.data.travelers.length !== quote.query.travelers) {
    return {
      type: 'invalid',
      fields: { travelers: 'Le nombre de voyageurs doit correspondre à la recherche' },
    };
  }

  const bump = bumpForRequest({
    nodeEnv: services.nodeEnv,
    demoIncrease: parsed.data.demoIncrease === true,
    signedBumpCents: quote.bumpCents,
  });
  if ('rejected' in bump) {
    return { type: 'demo_forbidden' };
  }

  const live = await readLivePrice(services, quote);
  if (live.type === 'provider_down') {
    return live;
  }

  const assessment = assessFare({
    quotedCents: quote.offer.priceCents,
    liveCents: live.cents,
    bumpCents: bump.bumpCents,
  });

  if (assessment.kind === 'price_changed') {
    const storedBump = services.nodeEnv === 'production' ? 0 : bump.bumpCents;
    const nextOffer = offerSnapshot({
      ...(live.offer ?? quote.offer),
      priceCents: assessment.nextCents,
      currency: quote.offer.currency,
    });
    return {
      type: 'price_changed',
      previousCents: assessment.previousCents,
      nextCents: assessment.nextCents,
      currency: quote.offer.currency,
      nextQuoteToken: signQuote(
        {
          exp: services.now() + QUOTE_TTL_MS,
          query: quote.query,
          offer: nextOffer,
          bumpCents: storedBump,
        },
        services.quoteSecret,
      ),
    };
  }

  if (assessment.kind === 'unavailable' || !live.offer) {
    return { type: 'unavailable' };
  }

  const priced = offerSnapshot({
    ...live.offer,
    priceCents: assessment.priceCents,
    currency: quote.offer.currency,
  });
  const travelers = parsed.data.travelers.map((traveler) => ({
    givenName: traveler.givenName,
    familyName: traveler.familyName,
    birthDate: traveler.birthDate,
    fullName: `${traveler.givenName} ${traveler.familyName}`,
  }));
  const lead = travelers[0];
  if (!lead) {
    return { type: 'invalid', fields: { travelers: 'Au moins 1 voyageur' } };
  }

  const booking = await services.repository.createPending({
    clientName: lead.fullName,
    contactEmail: parsed.data.contact.email,
    contactPhone: parsed.data.contact.phone,
    amountCents: assessment.priceCents,
    currency: priced.currency,
    provider: priced.provider,
    offerId: priced.id,
    searchQuery: quote.query,
    offerSnapshot: priced,
    travelers,
    demoBumpCents: services.nodeEnv === 'production' ? 0 : bump.bumpCents,
  });

  try {
    return await openCheckout(services, booking);
  } catch (error) {
    await services.repository.markCancelled(booking.reference);
    throw error;
  }
}

export async function resumeCheckout(
  services: BookingServices,
  reference: string,
): Promise<BookingOutcome> {
  const booking = await services.repository.findByReference(reference);
  if (!booking) {
    return { type: 'not_found' };
  }
  if (booking.status === 'confirmed') {
    return { type: 'already_confirmed' };
  }
  if (booking.status === 'cancelled' || booking.status === 'anomalie') {
    return { type: 'unavailable' };
  }
  if (!booking.offerSnapshot || !booking.searchQuery || !booking.currency) {
    return { type: 'unavailable' };
  }

  const live = await readLivePrice(services, {
    offer: booking.offerSnapshot,
    query: booking.searchQuery,
  });
  if (live.type === 'provider_down') {
    return live;
  }

  const bumpCents = services.nodeEnv === 'production' ? 0 : booking.demoBumpCents;
  const assessment = assessFare({
    quotedCents: booking.amountCents,
    liveCents: live.cents,
    bumpCents,
  });

  await voidOpenAuthorization(services, booking, assessment, booking.payment?.stripePaymentIntentId ?? null);

  if (assessment.kind === 'price_changed') {
    await services.repository.applyPriceChange({
      reference: booking.reference,
      previousCents: assessment.previousCents,
      nextCents: assessment.nextCents,
      paymentIntentId: booking.payment?.stripePaymentIntentId ?? null,
    });
    return {
      type: 'price_changed',
      previousCents: assessment.previousCents,
      nextCents: assessment.nextCents,
      currency: booking.currency,
    };
  }

  if (assessment.kind === 'unavailable') {
    await services.repository.markUnavailable(booking.reference);
    return { type: 'unavailable' };
  }

  const payable = await ensurePayablePayment(services, booking);
  if (!payable) {
    return { type: 'not_found' };
  }
  return openCheckout(services, payable);
}

export async function readBooking(
  services: BookingServices,
  reference: string,
): Promise<PublicBooking | null> {
  const booking = await services.repository.findByReference(reference);
  if (!booking) {
    return null;
  }
  const synced = await syncCheckout(services, booking);
  return toPublicBooking(synced);
}

export async function handleCheckoutCompleted(
  services: BookingServices,
  session: CheckoutCompleted,
): Promise<void> {
  if (!session.bookingReference) {
    logger.warn(`Session Stripe ${session.id || 'inconnue'} sans réservation`);
    return;
  }

  const booking = await services.repository.findByReference(session.bookingReference);
  if (!booking) {
    logger.warn(`Réservation inconnue ${session.bookingReference}`);
    return;
  }
  const target = await services.repository.findPaymentForCheckout(booking.reference, session.id);
  if (booking.status === 'confirmed' || target?.status === 'succeeded' || booking.payment?.status === 'succeeded') {
    const kept =
      target?.status === 'succeeded'
        ? target.stripePaymentIntentId
        : booking.payment?.stripePaymentIntentId ?? null;
    if (session.paymentIntentId && session.paymentIntentId !== kept) {
      await services.stripe.cancelPaymentIntent(session.paymentIntentId);
    }
    return;
  }
  if (!target || target.status !== 'pending') {
    if (session.paymentIntentId) {
      await services.stripe.cancelPaymentIntent(session.paymentIntentId);
    }
    return;
  }
  if (booking.status === 'anomalie') {
    if (session.paymentIntentId) {
      await services.stripe.cancelPaymentIntent(session.paymentIntentId);
    }
    return;
  }

  const receivedCurrency = normalizeCurrency(session.currency);
  const expectedCurrency = normalizeCurrency(booking.currency);
  const amountDiffers = session.amountTotal !== booking.amountCents;
  const currencyDiffers =
    !receivedCurrency || !expectedCurrency || receivedCurrency !== expectedCurrency;
  if (amountDiffers || currencyDiffers) {
    if (session.paymentIntentId) {
      await services.stripe.cancelPaymentIntent(session.paymentIntentId);
      await services.repository.setPaymentIntent(booking.reference, target.id, session.paymentIntentId);
    }
    if (amountDiffers) {
      await services.repository.markAnomaly(booking.reference, 'montant incorrect');
    }
    if (currencyDiffers) {
      if (amountDiffers) {
        await services.repository.addOperation(booking.reference, 'devise incorrecte');
      } else {
        await services.repository.markAnomaly(booking.reference, 'devise incorrecte');
      }
    }
    return;
  }

  if (!session.paymentIntentId) {
    logger.warn(`Session Stripe ${session.id || 'inconnue'} sans payment intent`);
    return;
  }

  await services.repository.setPaymentIntent(booking.reference, target.id, session.paymentIntentId);

  if (!booking.offerSnapshot || !booking.searchQuery) {
    const captured = await services.stripe.capturePaymentIntent(session.paymentIntentId);
    await confirmAndRelease(services, {
      reference: booking.reference,
      paymentId: target.id,
      paymentIntentId: session.paymentIntentId,
      chargeId: captured.chargeId,
    });
    return;
  }

  const live = await readLivePrice(services, {
    offer: booking.offerSnapshot,
    query: booking.searchQuery,
  });
  if (live.type === 'provider_down') {
    throw new ProviderSearchError(live.message);
  }

  const bumpCents = services.nodeEnv === 'production' ? 0 : booking.demoBumpCents;
  const assessment = assessFare({
    quotedCents: booking.amountCents,
    liveCents: live.cents,
    bumpCents,
  });

  if (assessment.kind === 'proceed') {
    const captured = await services.stripe.capturePaymentIntent(session.paymentIntentId);
    await confirmAndRelease(services, {
      reference: booking.reference,
      paymentId: target.id,
      paymentIntentId: session.paymentIntentId,
      chargeId: captured.chargeId,
    });
    return;
  }

  await voidOpenAuthorization(services, booking, assessment, session.paymentIntentId);

  if (assessment.kind === 'price_changed') {
    await services.repository.applyPriceChange({
      reference: booking.reference,
      previousCents: assessment.previousCents,
      nextCents: assessment.nextCents,
      paymentIntentId: session.paymentIntentId,
    });
    return;
  }

  await services.repository.markUnavailable(booking.reference);
}

export async function handleCheckoutExpired(
  services: BookingServices,
  session: CheckoutCompleted,
): Promise<void> {
  if (!session.bookingReference) {
    logger.warn(`Session Stripe ${session.id || 'inconnue'} sans réservation`);
    return;
  }
  const booking = await services.repository.findByReference(session.bookingReference);
  if (!booking) {
    logger.warn(`Réservation inconnue ${session.bookingReference}`);
    return;
  }
  if (
    session.paymentIntentId &&
    session.paymentIntentId !== booking.payment?.stripePaymentIntentId
  ) {
    await services.stripe.cancelPaymentIntent(session.paymentIntentId);
  }
  if (booking.status === 'confirmed' || booking.payment?.status === 'succeeded') {
    return;
  }
  await services.repository.markSessionExpired(booking.reference, session.id);
}

export async function handlePaymentFailed(
  services: BookingServices,
  intent: PaymentFailed,
): Promise<void> {
  if (!intent.bookingReference) {
    logger.warn(`Payment intent ${intent.id || 'inconnu'} sans réservation`);
    return;
  }
  const booking = await services.repository.findByReference(intent.bookingReference);
  if (!booking) {
    logger.warn(`Réservation inconnue ${intent.bookingReference}`);
    return;
  }
  if (booking.status === 'confirmed' || booking.payment?.status === 'succeeded') {
    return;
  }
  await services.repository.markPaymentFailed(booking.reference, 'paiement échoué', {
    paymentId: intent.paymentId,
    paymentIntentId: intent.id || null,
  });
}

export async function createAgencyPaymentLink(
  services: BookingServices,
  reference: string,
): Promise<BookingOutcome> {
  const booking = await services.repository.findByReference(reference);
  if (!booking) {
    return { type: 'not_found' };
  }
  if (booking.status === 'confirmed') {
    return { type: 'already_confirmed' };
  }
  if (booking.status !== 'pending') {
    return { type: 'unavailable' };
  }

  await services.repository.setCurrencyIfMissing(booking.reference, 'EUR');
  const current = await services.repository.findByReference(reference);
  if (!current?.currency) {
    return { type: 'unavailable' };
  }
  const payable = await ensurePayablePayment(services, current);
  if (!payable?.currency) {
    return { type: 'not_found' };
  }
  return openAgencyCheckout(services, payable);
}

export function toPublicBooking(booking: StoredBooking): PublicBooking {
  return {
    reference: booking.reference,
    status: booking.status,
    fareState: booking.fareState,
    amountCents: booking.amountCents,
    previousAmountCents: booking.previousAmountCents,
    currency: booking.currency ?? 'EUR',
    contact: {
      email: booking.contactEmail,
      phone: booking.contactPhone,
    },
    travelers: booking.travelers.map((traveler) => ({
      givenName: traveler.givenName,
      familyName: traveler.familyName,
      birthDate: traveler.birthDate,
    })),
    offer: booking.offerSnapshot
      ? offerSnapshot({ ...booking.offerSnapshot, priceCents: booking.amountCents })
      : null,
    search: booking.searchQuery,
  };
}

async function openCheckout(
  services: BookingServices,
  booking: StoredBooking,
): Promise<BookingOutcome> {
  if (!booking.currency || !booking.offerSnapshot) {
    throw new Error('Réservation incomplète');
  }
  const origin = services.clientOrigin.replace(/\/$/, '');
  return startCheckout(services, booking, {
    productName: `Vol ${booking.offerSnapshot.origin}-${booking.offerSnapshot.destination}`,
    successUrl: `${origin}/confirmation?reference=${encodeURIComponent(booking.reference)}`,
    cancelUrl: `${origin}/?reprise=${encodeURIComponent(booking.reference)}`,
  });
}

async function openAgencyCheckout(
  services: BookingServices,
  booking: StoredBooking,
): Promise<BookingOutcome> {
  if (!booking.currency) {
    return { type: 'unavailable' };
  }
  const origin = services.clientOrigin.replace(/\/$/, '');
  return startCheckout(services, booking, {
    productName: `Réservation ${booking.reference}`,
    successUrl: `${origin}/confirmation?reference=${encodeURIComponent(booking.reference)}`,
    cancelUrl: `${origin}/agence`,
  });
}

async function startCheckout(
  services: BookingServices,
  booking: StoredBooking,
  urls: { productName: string; successUrl: string; cancelUrl: string },
): Promise<BookingOutcome> {
  if (!booking.currency || !booking.payment) {
    return { type: 'unavailable' };
  }
  const reusable = await reusableSessionUrl(services, booking.payment);
  if (reusable) {
    return { type: 'checkout', reference: booking.reference, checkoutUrl: reusable };
  }
  const session = await services.stripe.createCheckoutSession({
    reference: booking.reference,
    paymentId: booking.payment.id,
    amountCents: booking.amountCents,
    currency: booking.currency,
    productName: urls.productName,
    successUrl: urls.successUrl,
    cancelUrl: urls.cancelUrl,
    captureMethod: 'manual',
    idempotencyKey: `checkout-${booking.payment.id}`,
  });
  await services.repository.setCheckoutSession(booking.reference, booking.payment.id, session.id);
  return {
    type: 'checkout',
    reference: booking.reference,
    checkoutUrl: session.url,
  };
}

async function ensurePayablePayment(
  services: BookingServices,
  booking: StoredBooking,
): Promise<StoredBooking | null> {
  const payment = booking.payment;
  if (payment?.status === 'pending' && payment.stripeCheckoutSessionId && !payment.stripePaymentIntentId) {
    const remote = await readRemoteCheckout(services, payment.stripeCheckoutSessionId);
    if (remote?.status === 'open') {
      return booking;
    }
    if (remote) {
      await services.repository.addPendingPayment(booking.reference, booking.amountCents);
      return services.repository.findByReference(booking.reference);
    }
  }
  if (payment?.status === 'pending' && payment.stripePaymentIntentId) {
    await services.stripe.cancelPaymentIntent(payment.stripePaymentIntentId);
    await services.repository.addPendingPayment(booking.reference, booking.amountCents);
    return services.repository.findByReference(booking.reference);
  }
  if (!payment || payment.status !== 'pending') {
    await services.repository.addPendingPayment(booking.reference, booking.amountCents);
    return services.repository.findByReference(booking.reference);
  }
  return booking;
}

async function reusableSessionUrl(services: BookingServices, payment: StoredPayment): Promise<string | null> {
  if (payment.status !== 'pending' || !payment.stripeCheckoutSessionId || payment.stripePaymentIntentId) {
    return null;
  }
  const remote = await readRemoteCheckout(services, payment.stripeCheckoutSessionId);
  return remote?.status === 'open' && remote.url ? remote.url : null;
}

async function readRemoteCheckout(services: BookingServices, sessionId: string) {
  try {
    return await services.stripe.retrieveCheckoutSession(sessionId);
  } catch (error) {
    logger.warn(error instanceof Error ? error.message : 'Session Stripe illisible');
    return null;
  }
}

async function syncCheckout(services: BookingServices, booking: StoredBooking): Promise<StoredBooking> {
  if (booking.status !== 'pending' || booking.fareState !== 'matched') {
    return booking;
  }
  const payment = booking.payment;
  if (!payment || payment.status !== 'pending' || !payment.stripeCheckoutSessionId) {
    return booking;
  }
  const remote = await readRemoteCheckout(services, payment.stripeCheckoutSessionId);
  if (!remote || remote.status === 'open') {
    return booking;
  }
  const session: CheckoutCompleted = {
    id: remote.id,
    amountTotal: remote.amountTotal,
    currency: remote.currency,
    bookingReference: booking.reference,
    paymentIntentId: remote.paymentIntentId,
    paymentId: remote.paymentId,
  };
  if (remote.status === 'complete') {
    await handleCheckoutCompleted(services, session);
  } else {
    await handleCheckoutExpired(services, session);
  }
  return (await services.repository.findByReference(booking.reference)) ?? booking;
}

async function confirmAndRelease(
  services: BookingServices,
  input: {
    reference: string;
    paymentId: number;
    paymentIntentId: string;
    chargeId: string | null;
  },
): Promise<void> {
  const superseded = await services.repository.markConfirmed(input);
  for (const paymentIntentId of superseded) {
    if (paymentIntentId !== input.paymentIntentId) {
      await services.stripe.cancelPaymentIntent(paymentIntentId);
    }
  }
}

function normalizeCurrency(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const currency = value.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(currency) ? currency : null;
}

async function voidOpenAuthorization(
  services: BookingServices,
  booking: StoredBooking,
  assessment: FareAssessment,
  paymentIntentId: string | null,
): Promise<void> {
  const id = authorizationToCancel({
    assessment,
    paymentIntentId,
    paymentStatus: booking.payment?.status ?? null,
  });
  if (id) {
    await services.stripe.cancelPaymentIntent(id);
  }
}

async function readLivePrice(
  services: BookingServices,
  quote: Pick<SignedQuote, 'offer' | 'query'>,
): Promise<
  | { type: 'provider_down'; message: string }
  | { type: 'live'; cents: number | null; offer: PricedOffer | null }
> {
  try {
    const offer = await services.requote(quote);
    if (!offer || offer.currency !== quote.offer.currency.toUpperCase()) {
      return { type: 'live', cents: null, offer: null };
    }
    return { type: 'live', cents: offer.priceCents, offer };
  } catch (error) {
    if (error instanceof ProviderSearchError) {
      return { type: 'provider_down', message: error.warning };
    }
    throw error;
  }
}
