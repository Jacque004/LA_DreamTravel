import { Router, type Request, type Response } from 'express';
import { ZodError } from 'zod';
import { offerSnapshot, QUOTE_TTL_MS, signQuote } from '../bookings/quote';
import { AllProvidersFailedError } from '../flights/errors';
import { flightSearchSchema, toFlightQuery } from '../flights/schema';
import { searchFlights } from '../flights/search';
import type { FlightSearchDeps, FlightSearchQuery, FlightSearchResult } from '../flights/types';

type QuoteSigner = {
  secret?: string;
  now: () => number;
};

export function createFlightsRouter(deps: FlightSearchDeps, quotes?: QuoteSigner): Router {
  const router = Router();

  router.post('/search', (req, res, next) => {
    handleSearch(req, res, deps, quotes).catch(next);
  });

  return router;
}

async function handleSearch(
  req: Request,
  res: Response,
  deps: FlightSearchDeps,
  quotes?: QuoteSigner,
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
    res.status(200).json(attachQuotes(result, query, quotes));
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

function attachQuotes(
  result: FlightSearchResult,
  query: FlightSearchQuery,
  quotes?: QuoteSigner,
): FlightSearchResult {
  if (!quotes?.secret) {
    return result;
  }
  const secret = quotes.secret;
  const exp = quotes.now() + QUOTE_TTL_MS;
  return {
    warnings: result.warnings,
    currencyGroups: result.currencyGroups.map((group) => ({
      currency: group.currency,
      offers: group.offers.map((offer) => ({
        ...offerSnapshot(offer),
        quoteToken: signQuote(
          {
            exp,
            query,
            offer: offerSnapshot(offer),
            bumpCents: 0,
          },
          secret,
        ),
      })),
    })),
  };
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
