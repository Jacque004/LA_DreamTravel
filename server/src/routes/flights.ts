import { Router, type Request, type Response } from 'express';
import { ZodError } from 'zod';
import { AllProvidersFailedError } from '../flights/errors';
import { flightSearchSchema, toFlightQuery } from '../flights/schema';
import { searchFlights } from '../flights/search';
import type { FlightSearchDeps, FlightSearchQuery } from '../flights/types';

export function createFlightsRouter(deps: FlightSearchDeps): Router {
  const router = Router();

  router.post('/search', (req, res, next) => {
    handleSearch(req, res, deps).catch(next);
  });

  return router;
}

async function handleSearch(
  req: Request,
  res: Response,
  deps: FlightSearchDeps,
): Promise<void> {
  const parsed = flightSearchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Requête invalide',
      fields: fieldErrors(parsed.error),
    });
    return;
  }

  let query: FlightSearchQuery;
  try {
    query = toFlightQuery(parsed.data);
  } catch {
    res.status(400).json({
      error: 'Requête invalide',
      fields: { returnDate: 'La date de retour est requise' },
    });
    return;
  }

  try {
    const result = await searchFlights(query, deps.providers, {
      marginCents: deps.marginCents,
      timeoutMs: deps.timeoutMs,
    });
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof AllProvidersFailedError) {
      res.status(502).json({
        error: "Aucun fournisseur n'a répondu",
        warnings: error.warnings,
      });
      return;
    }
    throw error;
  }
}

function fieldErrors(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : 'form';
    if (fields[key] === undefined) {
      fields[key] = issue.message;
    }
  }
  return fields;
}
