import { Router, type NextFunction, type Request, type Response } from 'express';
import type { AgentVerifier } from '../auth/agent';
import type { BookingOutcome, BookingServices } from '../bookings/service';
import { createAgencyPaymentLink } from '../bookings/service';

const REFERENCE = /^[A-Z0-9-]{4,40}$/;

export function createAgentRouter(
  services: BookingServices | null,
  verify: AgentVerifier | null,
): Router {
  const router = Router();

  router.use((req, res, next) => {
    if (!services) {
      res.status(503).json({ error: "La réservation n'est pas configurée" });
      return;
    }
    if (!verify) {
      res.status(503).json({ error: "L'accès agent n'est pas configuré" });
      return;
    }
    requireAgent(verify)(req, res, next);
  });

  router.get('/summary', (_req, res, next) => {
    if (!services) {
      res.status(503).json({ error: "La réservation n'est pas configurée" });
      return;
    }
    services.repository
      .agencyTotals()
      .then((totals) => {
        res.status(200).json(totals);
      })
      .catch(next);
  });

  router.get('/bookings', (_req, res, next) => {
    if (!services) {
      res.status(503).json({ error: "La réservation n'est pas configurée" });
      return;
    }
    services.repository
      .listAgency()
      .then((bookings) => {
        res.status(200).json({ bookings });
      })
      .catch(next);
  });

  router.get('/bookings/:reference', (req, res, next) => {
    if (!services || !isReference(req.params.reference)) {
      res.status(404).json({ error: 'Réservation introuvable' });
      return;
    }
    services.repository
      .agencyDetail(req.params.reference)
      .then((booking) => {
        if (!booking) {
          res.status(404).json({ error: 'Réservation introuvable' });
          return;
        }
        res.status(200).json(booking);
      })
      .catch(next);
  });

  router.post('/bookings/:reference/payment-link', (req, res, next) => {
    if (!services || !isReference(req.params.reference)) {
      res.status(404).json({ error: 'Réservation introuvable' });
      return;
    }
    createAgencyPaymentLink(services, req.params.reference)
      .then((outcome) => sendLink(res, outcome))
      .catch(next);
  });

  return router;
}

function requireAgent(verify: AgentVerifier) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const header = req.header('authorization') ?? '';
    const match = /^Bearer\s+(\S+)/i.exec(header);
    if (!match?.[1]) {
      res.status(401).json({ error: 'Authentification requise' });
      return;
    }
    verify(match[1])
      .then((allowed) => {
        if (!allowed) {
          res.status(403).json({ error: 'Accès réservé aux agents' });
          return;
        }
        next();
      })
      .catch(next);
  };
}

function isReference(value: string | string[] | undefined): value is string {
  return typeof value === 'string' && REFERENCE.test(value);
}

function sendLink(res: Response, outcome: BookingOutcome): void {
  if (outcome.type === 'checkout') {
    res.status(200).json({
      reference: outcome.reference,
      checkoutUrl: outcome.checkoutUrl,
    });
    return;
  }
  if (outcome.type === 'not_found') {
    res.status(404).json({ error: 'Réservation introuvable' });
    return;
  }
  if (outcome.type === 'already_confirmed') {
    res.status(409).json({ error: 'Cette réservation est déjà confirmée' });
    return;
  }
  res.status(409).json({ error: 'Aucun lien de paiement pour cette réservation' });
}
