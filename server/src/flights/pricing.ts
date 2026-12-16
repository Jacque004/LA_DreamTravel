import type { CurrencyGroup, Offer, PricedOffer } from './types';

export function applyMargin(amountCents: number, marginCents: number): number {
  if (!Number.isInteger(amountCents) || amountCents < 0) {
    throw new Error('Montant fournisseur invalide');
  }
  if (!Number.isInteger(marginCents) || marginCents < 0) {
    throw new Error('Marge invalide');
  }

  const priceCents = amountCents + marginCents;
  if (!Number.isSafeInteger(priceCents)) {
    throw new Error('Prix hors limite');
  }

  return priceCents;
}

export function priceOffer(offer: Offer, marginCents: number): PricedOffer {
  const { amountCents, ...rest } = offer;
  return {
    ...rest,
    currency: offer.currency.toUpperCase(),
    priceCents: applyMargin(amountCents, marginCents),
  };
}

function compareOffers(left: PricedOffer, right: PricedOffer): number {
  if (left.priceCents !== right.priceCents) {
    return left.priceCents - right.priceCents;
  }
  const byDeparture = left.departureAt.localeCompare(right.departureAt);
  if (byDeparture !== 0) {
    return byDeparture;
  }
  return left.id.localeCompare(right.id);
}

export function groupOffersByCurrency(offers: PricedOffer[]): CurrencyGroup[] {
  const grouped = new Map<string, PricedOffer[]>();

  for (const offer of offers) {
    const currency = offer.currency.toUpperCase();
    const current = grouped.get(currency) ?? [];
    current.push({ ...offer, currency });
    grouped.set(currency, current);
  }

  return [...grouped.keys()].sort().map((currency) => ({
    currency,
    offers: [...(grouped.get(currency) ?? [])].sort(compareOffers),
  }));
}
