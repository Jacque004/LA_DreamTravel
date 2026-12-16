import type { Request, Response } from 'express';
import {
  handleCheckoutCompleted,
  handleCheckoutExpired,
  handlePaymentFailed,
  type BookingServices,
} from '../bookings/service';
import { logger } from '../logger';
import { StripeNotConfiguredError, StripeSignatureError } from '../stripe/gateway';

const TRACKED = new Set([
  'checkout.session.completed',
  'checkout.session.expired',
  'payment_intent.payment_failed',
]);

export async function handleStripeWebhook(
  req: Request,
  res: Response,
  services: BookingServices | null,
): Promise<void> {
  if (!services) {
    res.status(503).json({ error: "Le paiement n'est pas configuré" });
    return;
  }
  if (!Buffer.isBuffer(req.body)) {
    res.status(400).json({ error: 'Corps brut attendu' });
    return;
  }

  let event;
  try {
    event = services.stripe.constructEvent(req.body, req.header('stripe-signature'));
  } catch (error) {
    if (error instanceof StripeSignatureError || error instanceof StripeNotConfiguredError) {
      res.status(error instanceof StripeNotConfiguredError ? 503 : 400).json({
        error: error.message,
      });
      return;
    }
    throw error;
  }

  if (!TRACKED.has(event.type)) {
    res.status(200).json({ received: true });
    return;
  }

  const claim = await services.repository.claimStripeEvent(event.id, event.type, {
    bookingReference: event.session?.bookingReference ?? event.paymentIntent?.bookingReference ?? null,
  });
  if (claim === 'duplicate') {
    logger.info(`Événement Stripe déjà traité ${event.id}`);
    res.status(200).json({ received: true });
    return;
  }

  if (event.type === 'checkout.session.completed' && event.session) {
    await handleCheckoutCompleted(services, event.session);
  } else if (event.type === 'checkout.session.expired' && event.session) {
    await handleCheckoutExpired(services, event.session);
  } else if (event.type === 'payment_intent.payment_failed' && event.paymentIntent) {
    await handlePaymentFailed(services, event.paymentIntent);
  } else {
    logger.warn(`Événement Stripe ${event.id} incomplet`);
  }

  await services.repository.markStripeEventProcessed(event.id);
  res.status(200).json({ received: true });
}
