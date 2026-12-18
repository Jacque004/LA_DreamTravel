import { Router, type Response } from 'express';
import type { BookingOutcome, BookingServices } from '../bookings/service';
import { placeBooking, readBooking, resumeCheckout } from '../bookings/service';
import { logger } from '../logger';

const REFERENCE = /^[A-Z0-9-]{4,40}$/;

export function createBookingsRouter(services: BookingServices | null): Router {
  const router = Router();

  router.get('/config', (_req, res) => {
    res.status(200).json({
      demo: Boolean(services && services.nodeEnv !== 'production'),
    });
  });

  router.use((_req, res, next) => {
    if (!services) {
      res.status(503).json({ error: "La réservation n'est pas configurée" });
      return;
    }
    next();
  });

  router.post('/', (req, res, next) => {
    if (!services) {
      res.status(503).json({ error: "La réservation n'est pas configurée" });
      return;
    }
    placeBooking(services, req.body)
      .then((outcome) => sendOutcome(res, outcome, 201))
      .catch(next);
  });

  router.get('/:reference', (req, res, next) => {
    if (!services || !isReference(req.params.reference)) {
      res.status(404).json({ error: 'Réservation introuvable' });
      return;
    }
    readBooking(services, req.params.reference)
      .then((booking) => {
        if (!booking) {
          res.status(404).json({ error: 'Réservation introuvable' });
          return;
        }
        res.status(200).json(booking);
      })
      .catch(next);
  });

  router.post('/:reference/checkout', (req, res, next) => {
    if (!services || !isReference(req.params.reference)) {
      res.status(404).json({ error: 'Réservation introuvable' });
      return;
    }
    resumeCheckout(services, req.params.reference)
      .then((outcome) => sendOutcome(res, outcome, 200))
      .catch(next);
  });

  return router;
}

function isReference(value: string | string[] | undefined): value is string {
  return typeof value === 'string' && REFERENCE.test(value);
}

function sendOutcome(res: Response, outcome: BookingOutcome, successStatus: number): void {
  if (outcome.type !== 'checkout') {
    logger.warn(`Réservation refusée : ${outcome.type}`);
  }
  switch (outcome.type) {
    case 'checkout':
      res.status(successStatus).json({
        reference: outcome.reference,
        checkoutUrl: outcome.checkoutUrl,
      });
      return;
    case 'price_changed':
      res.status(409).json({
        error: 'Le tarif a changé',
        code: 'price_changed',
        previousCents: outcome.previousCents,
        nextCents: outcome.nextCents,
        currency: outcome.currency,
        ...(outcome.nextQuoteToken ? { nextQuoteToken: outcome.nextQuoteToken } : {}),
      });
      return;
    case 'unavailable':
      res.status(409).json({
        error: "Cette offre n'est plus disponible",
        code: 'unavailable',
      });
      return;
    case 'invalid':
      res.status(400).json({ error: 'Requête invalide', fields: outcome.fields });
      return;
    case 'invalid_quote':
      res.status(400).json({ error: 'Le devis est invalide ou expiré' });
      return;
    case 'demo_forbidden':
      res.status(400).json({
        error: 'La simulation de hausse est réservée à la démonstration',
      });
      return;
    case 'not_found':
      res.status(404).json({ error: 'Réservation introuvable' });
      return;
    case 'already_confirmed':
      res.status(409).json({
        error: 'Cette réservation est déjà confirmée',
        code: 'confirmed',
      });
      return;
    case 'provider_down':
      res.status(502).json({ error: outcome.message });
      return;
    default:
      return;
  }
}
