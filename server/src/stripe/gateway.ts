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
};

export type PaymentFailed = {
  id: string;
  amount: number | null;
  currency: string | null;
  bookingReference: string | null;
};

export type GatewayEvent = {
  id: string;
  type: string;
  session: CheckoutCompleted | null;
  paymentIntent: PaymentFailed | null;
};

export type CheckoutSessionInput = {
  reference: string;
  amountCents: number;
  currency: string;
  productName: string;
  successUrl: string;
  cancelUrl: string;
  captureMethod: 'manual';
};

export interface StripeGateway {
  createCheckoutSession(input: CheckoutSessionInput): Promise<{ id: string; url: string }>;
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
          metadata: { bookingReference: input.reference },
        },
        metadata: { bookingReference: input.reference },
      });

      if (!session.url) {
        throw new Error('Session Stripe sans URL');
      }

      return { id: session.id, url: session.url };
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
  };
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
