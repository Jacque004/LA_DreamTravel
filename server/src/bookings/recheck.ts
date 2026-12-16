import { priceOffer } from '../flights/pricing';
import type { FlightSearchDeps, PricedOffer } from '../flights/types';
import type { SignedQuote } from './quote';

export function createRequote(deps: FlightSearchDeps) {
  return async function requote(quote: Pick<SignedQuote, 'offer' | 'query'>): Promise<PricedOffer | null> {
    const provider = deps.providers.find((item) => item.name === quote.offer.provider);
    if (!provider?.getOffer) {
      return null;
    }

    const raw = await provider.getOffer(quote.offer.id, quote.query);
    if (!raw) {
      return null;
    }

    const priced = priceOffer(raw, deps.marginCents);
    if (priced.currency !== quote.offer.currency.toUpperCase()) {
      return null;
    }
    return priced;
  };
}
