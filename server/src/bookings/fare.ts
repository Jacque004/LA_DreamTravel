export const DEMO_PRICE_INCREASE_CENTS = 6_500;

export type FareAssessment =
  | { kind: 'proceed'; priceCents: number }
  | { kind: 'price_changed'; previousCents: number; nextCents: number }
  | { kind: 'unavailable' };

export function assessFare(input: {
  quotedCents: number;
  liveCents: number | null;
  bumpCents: number;
}): FareAssessment {
  if (
    input.liveCents === null ||
    !Number.isInteger(input.liveCents) ||
    input.liveCents < 0 ||
    !Number.isInteger(input.quotedCents) ||
    input.quotedCents < 0 ||
    !Number.isInteger(input.bumpCents) ||
    input.bumpCents < 0
  ) {
    return { kind: 'unavailable' };
  }

  const nextCents = input.liveCents + input.bumpCents;
  if (!Number.isSafeInteger(nextCents)) {
    return { kind: 'unavailable' };
  }

  if (nextCents !== input.quotedCents) {
    return {
      kind: 'price_changed',
      previousCents: input.quotedCents,
      nextCents,
    };
  }

  return { kind: 'proceed', priceCents: nextCents };
}

export function bumpForRequest(input: {
  nodeEnv: 'development' | 'test' | 'production';
  demoIncrease: boolean;
  signedBumpCents: number;
}): { bumpCents: number } | { rejected: true } {
  if (input.nodeEnv === 'production') {
    if (input.demoIncrease) {
      return { rejected: true };
    }
    return { bumpCents: 0 };
  }

  if (input.demoIncrease) {
    return { bumpCents: DEMO_PRICE_INCREASE_CENTS };
  }

  return { bumpCents: input.signedBumpCents };
}

export function authorizationToCancel(input: {
  assessment: FareAssessment;
  paymentIntentId: string | null;
  paymentStatus: string | null;
}): string | null {
  if (input.assessment.kind === 'proceed' || !input.paymentIntentId) {
    return null;
  }
  if (
    input.paymentStatus === 'succeeded' ||
    input.paymentStatus === 'canceled' ||
    input.paymentStatus === 'refunded'
  ) {
    return null;
  }
  return input.paymentIntentId;
}
