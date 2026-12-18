import Stripe from 'stripe';

export class StripeSignatureError extends Error {
  constructor() {
    super('Signature Stripe invalide');
    this.name = 'StripeSignatureError';
  }
}

export class StripeNotConfiguredError extends Error {
  constructor() {
    super('Stripe n’est pas configuré');
    this.name = 'StripeNotConfiguredError';
  }
}

export type CheckoutCompleted = {
  id: string;
  amountTotal: number | null;
  currency: string | null;
  bookingReference: string | null;
  paymentIntentId: string | null;
  paymentId: number | null;
};

export type PaymentFailed = {
  id: string;
  amount: number | null;
  currency: string | null;
  bookingReference: string | null;
  paymentId: number | null;
};

export type RemoteCheckout = {
  id: string;
  url: string | null;
  status: 'open' | 'complete' | 'expired';
  amountTotal: number | null;
  currency: string | null;
  bookingReference: string | null;
  paymentId: number | null;
  paymentIntentId: string | null;
};

export type GatewayEvent = {
  id: string;
  type: string;
  session: CheckoutCompleted | null;
  paymentIntent: PaymentFailed | null;
};

export type CheckoutSessionInput = {
  reference: string;
  paymentId: number;
  amountCents: number;
  currency: string;
  productName: string;
  successUrl: string;
  cancelUrl: string;
  captureMethod: 'manual';
  idempotencyKey: string;
};

export interface StripeGateway {
  createCheckoutSession(input: CheckoutSessionInput): Promise<{ id: string; url: string }>;
  retrieveCheckoutSession(id: string): Promise<RemoteCheckout | null>;
  capturePaymentIntent(id: string): Promise<{ chargeId: string | null }>;
  cancelPaymentIntent(id: string): Promise<void>;
  constructEvent(rawBody: Buffer, signature: string | undefined): GatewayEvent;
}

export function createStripeGateway(
  secretKey: string,
  webhookSecret: string | undefined,
): StripeGateway {
  const stripe = new Stripe(secretKey);

  return {
    async createCheckoutSession(input) {
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        client_reference_id: input.reference,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: input.currency.toLowerCase(),
              unit_amount: input.amountCents,
              product_data: { name: input.productName },
            },
          },
        ],
        payment_intent_data: {
          capture_method: input.captureMethod,
          metadata: {
            bookingReference: input.reference,
            paymentId: String(input.paymentId),
          },
        },
        metadata: {
          bookingReference: input.reference,
          paymentId: String(input.paymentId),
        },
      }, {
        idempotencyKey: input.idempotencyKey,
      });

      if (!session.url) {
        throw new Error('Session Stripe sans URL');
      }

      return { id: session.id, url: session.url };
    },

    async retrieveCheckoutSession(id) {
      try {
        const session = await stripe.checkout.sessions.retrieve(id);
        const status = checkoutStatus(session.status);
        if (!status) {
          return null;
        }
        const metadata = session.metadata ?? {};
        return {
          id: session.id,
          url: session.url,
          status,
          amountTotal: session.amount_total,
          currency: session.currency,
          bookingReference: textOrNull(metadata.bookingReference),
          paymentId: paymentIdOf(metadata.paymentId),
          paymentIntentId: paymentIntentId(session.payment_intent),
        };
      } catch (error) {
        if (error instanceof Stripe.errors.StripeError && error.statusCode === 404) {
          return null;
        }
        throw error;
      }
    },

    async capturePaymentIntent(id) {
      try {
        const intent = await stripe.paymentIntents.capture(id);
        return { chargeId: chargeIdOf(intent.latest_charge) };
      } catch (error) {
        if (isUnexpectedState(error)) {
          const current = await stripe.paymentIntents.retrieve(id);
          if (current.status === 'succeeded') {
            return { chargeId: chargeIdOf(current.latest_charge) };
          }
        }
        throw error;
      }
    },

    async cancelPaymentIntent(id) {
      try {
        await stripe.paymentIntents.cancel(id);
      } catch (error) {
        if (isUnexpectedState(error)) {
          return;
        }
        throw error;
      }
    },

    constructEvent(rawBody, signature) {
      if (!webhookSecret) {
        throw new StripeNotConfiguredError();
      }
      if (!signature) {
        throw new StripeSignatureError();
      }

      try {
        const event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
        return normalizeStripeEvent(event);
      } catch (error) {
        if (error instanceof Stripe.errors.StripeSignatureVerificationError) {
          throw new StripeSignatureError();
        }
        throw error;
      }
    },
  };
}

export function normalizeStripeEvent(event: {
  id: string;
  type: string;
  data: { object: unknown };
}): GatewayEvent {
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') {
    return {
      id: event.id,
      type: event.type,
      session: readSession(event.data.object),
      paymentIntent: null,
    };
  }
  if (event.type === 'payment_intent.payment_failed') {
    return {
      id: event.id,
      type: event.type,
      session: null,
      paymentIntent: readPaymentIntent(event.data.object),
    };
  }
  return { id: event.id, type: event.type, session: null, paymentIntent: null };
}

function readSession(value: unknown): CheckoutCompleted {
  const record = isRecord(value) ? value : {};
  const metadata = isRecord(record.metadata) ? record.metadata : {};
  const reference = metadata.bookingReference;
  return {
    id: typeof record.id === 'string' ? record.id : '',
    amountTotal: typeof record.amount_total === 'number' ? record.amount_total : null,
    currency: typeof record.currency === 'string' ? record.currency : null,
    bookingReference: typeof reference === 'string' && reference.trim() ? reference : null,
    paymentIntentId: paymentIntentId(record.payment_intent),
    paymentId: paymentIdOf(metadata.paymentId),
  };
}

function readPaymentIntent(value: unknown): PaymentFailed {
  const record = isRecord(value) ? value : {};
  const metadata = isRecord(record.metadata) ? record.metadata : {};
  const reference = metadata.bookingReference;
  return {
    id: typeof record.id === 'string' ? record.id : '',
    amount: typeof record.amount === 'number' ? record.amount : null,
    currency: typeof record.currency === 'string' ? record.currency : null,
    bookingReference: typeof reference === 'string' && reference.trim() ? reference : null,
    paymentId: paymentIdOf(metadata.paymentId),
  };
}

function checkoutStatus(value: string | null): RemoteCheckout['status'] | null {
  if (value === 'open') {
    return 'open';
  }
  if (value === 'complete') {
    return 'complete';
  }
  if (value === 'expired') {
    return 'expired';
  }
  return null;
}

function paymentIdOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function paymentIntentId(value: unknown): string | null {
  if (typeof value === 'string' && value) {
    return value;
  }
  if (isRecord(value) && typeof value.id === 'string' && value.id) {
    return value.id;
  }
  return null;
}

function chargeIdOf(value: unknown): string | null {
  if (typeof value === 'string' && value) {
    return value;
  }
  if (isRecord(value) && typeof value.id === 'string') {
    return value.id;
  }
  return null;
}

function isUnexpectedState(error: unknown): boolean {
  return error instanceof Stripe.errors.StripeError && error.code === 'payment_intent_unexpected_state';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
