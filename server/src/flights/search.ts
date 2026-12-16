import { AllProvidersFailedError, ProviderSearchError } from './errors';
import { logger } from '../logger';
import { groupOffersByCurrency, priceOffer } from './pricing';
import type {
  FlightProvider,
  FlightSearchQuery,
  FlightSearchResult,
  PricedOffer,
} from './types';

const DUFFEL_TIMEOUT = "Duffel n'a pas répondu à temps.";
const MOCK_TIMEOUT = "Le fournisseur de démonstration n'a pas répondu à temps.";
const DUFFEL_DOWN = 'Duffel est indisponible.';
const MOCK_DOWN = 'Le fournisseur de démonstration est indisponible.';

export async function searchFlights(
  query: FlightSearchQuery,
  providers: FlightProvider[],
  options: { marginCents: number; timeoutMs: number },
): Promise<FlightSearchResult> {
  const settled = await Promise.allSettled(
    providers.map((provider) =>
      withTimeout(provider.search(query), options.timeoutMs, () =>
        new ProviderSearchError(provider.name === 'duffel' ? DUFFEL_TIMEOUT : MOCK_TIMEOUT),
      ),
    ),
  );

  const priced: PricedOffer[] = [];
  const warnings: string[] = [];
  let anyValidResult = false;

  for (let index = 0; index < settled.length; index += 1) {
    const result = settled[index];
    const provider = providers[index];
    if (!result || !provider) {
      continue;
    }

    if (result.status === 'rejected') {
      warnings.push(warningFor(provider, result.reason));
      logger.warn(
        `Fournisseur ${provider.name} : ${
          result.reason instanceof Error ? result.reason.message : 'erreur'
        }`,
      );
      continue;
    }

    try {
      for (const offer of result.value) {
        priced.push(priceOffer(offer, options.marginCents));
      }
      anyValidResult = true;
    } catch (error) {
      warnings.push(warningFor(provider, error));
      logger.warn(
        `Fournisseur ${provider.name} : ${error instanceof Error ? error.message : 'erreur'}`,
      );
    }
  }

  if (!anyValidResult) {
    throw new AllProvidersFailedError(warnings);
  }

  return {
    currencyGroups: groupOffersByCurrency(priced),
    warnings,
  };
}

function warningFor(provider: FlightProvider, error: unknown): string {
  if (error instanceof ProviderSearchError) {
    return error.warning;
  }
  return provider.name === 'duffel' ? DUFFEL_DOWN : MOCK_DOWN;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => Error,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(onTimeout());
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
