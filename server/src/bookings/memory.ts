import { randomBytes } from 'crypto';
import type {
  AgencyBooking,
  AgencyDetail,
  AgencyHistoryEntry,
  BookingRepository,
  BookingStatus,
  NewBooking,
  PaymentStatus,
  StoredBooking,
  StoredPayment,
} from './repository';

export type LedgerBooking = {
  reference: string;
  clientName: string;
  amountCents: number;
  currency: string | null;
  status: BookingStatus;
  paymentStatus?: PaymentStatus | null;
};

type StoredEvent = {
  type: string;
  payload: unknown;
  processed: boolean;
};

export function createMemoryBookingRepository(): BookingRepository & {
  insertLedger(input: LedgerBooking): Promise<void>;
} {
  const bookings: StoredBooking[] = [];
  const createdAt = new Map<string, string>();
  const paymentsByRef = new Map<string, StoredPayment[]>();
  const historyByRef = new Map<string, AgencyHistoryEntry[]>();
  const events = new Map<string, StoredEvent>();
  let nextId = 1;

  function find(reference: string): StoredBooking | undefined {
    return bookings.find((booking) => booking.reference === reference);
  }

  function requireBooking(reference: string): StoredBooking {
    const booking = find(reference);
    if (!booking) {
      throw new Error('Réservation introuvable');
    }
    return booking;
  }

  function stamp(reference: string): void {
    createdAt.set(reference, new Date().toISOString());
  }

  function attachPayment(reference: string, payment: StoredPayment): void {
    const list = paymentsByRef.get(reference) ?? [];
    list.push(payment);
    paymentsByRef.set(reference, list);
  }

  function recordHistory(reference: string, label: string): void {
    const list = historyByRef.get(reference) ?? [];
    list.push({ label, createdAt: new Date().toISOString() });
    historyByRef.set(reference, list);
  }

  function requirePayment(reference: string, paymentId: number): StoredPayment {
    const booking = requireBooking(reference);
    const payment = (paymentsByRef.get(reference) ?? []).find((item) => item.id === paymentId);
    if (!payment) {
      throw new Error('Paiement introuvable');
    }
    if (booking.payment?.id === payment.id) {
      booking.payment = payment;
    }
    return payment;
  }

  function syncLatest(reference: string): void {
    const booking = find(reference);
    const payments = paymentsByRef.get(reference) ?? [];
    const latest = payments[payments.length - 1];
    if (booking) {
      booking.payment = latest ? { ...latest } : null;
    }
  }

  function toAgency(booking: StoredBooking): AgencyBooking {
    return {
      reference: booking.reference,
      clientName: booking.clientName,
      amountCents: booking.amountCents,
      currency: booking.currency,
      status: booking.status,
      createdAt: createdAt.get(booking.reference) ?? new Date(0).toISOString(),
      paymentStatus: booking.payment?.status ?? null,
    };
  }

  return {
    async createPending(input: NewBooking) {
      const id = nextId;
      nextId += 1;
      const payment: StoredPayment = {
        id: nextId,
        amountCents: input.amountCents,
        status: 'pending',
        stripeCheckoutSessionId: null,
        stripePaymentIntentId: null,
        stripeChargeId: null,
      };
      nextId += 1;
      const booking: StoredBooking = {
        id,
        reference: `LDT-${randomBytes(5).toString('hex').toUpperCase()}`,
        clientName: input.clientName,
        contactEmail: input.contactEmail,
        contactPhone: input.contactPhone,
        amountCents: input.amountCents,
        previousAmountCents: null,
        currency: input.currency,
        status: 'pending',
        fareState: 'matched',
        provider: input.provider,
        offerId: input.offerId,
        searchQuery: input.searchQuery,
        offerSnapshot: input.offerSnapshot,
        travelers: input.travelers,
        demoBumpCents: input.demoBumpCents,
        payment,
      };
      bookings.push(booking);
      stamp(booking.reference);
      attachPayment(booking.reference, payment);
      recordHistory(booking.reference, 'réservation créée');
      return clone(booking);
    },

    async insertLedger(input) {
      const id = nextId;
      nextId += 1;
      let payment: StoredPayment | null = null;
      if (input.paymentStatus) {
        payment = {
          id: nextId,
          amountCents: input.amountCents,
          status: input.paymentStatus,
          stripeCheckoutSessionId: null,
          stripePaymentIntentId: null,
          stripeChargeId: null,
        };
        nextId += 1;
      }
      const booking: StoredBooking = {
        id,
        reference: input.reference,
        clientName: input.clientName,
        contactEmail: '',
        contactPhone: '',
        amountCents: input.amountCents,
        previousAmountCents: null,
        currency: input.currency,
        status: input.status,
        fareState: 'matched',
        provider: null,
        offerId: null,
        searchQuery: null,
        offerSnapshot: null,
        travelers: [],
        demoBumpCents: 0,
        payment,
      };
      bookings.push(booking);
      stamp(booking.reference);
      if (payment) {
        attachPayment(booking.reference, payment);
      }
    },

    async findByReference(reference) {
      const booking = find(reference);
      return booking ? clone(booking) : null;
    },

    async findPaymentForCheckout(reference, checkoutSessionId) {
      const payments = paymentsByRef.get(reference) ?? [];
      const matched = [...payments].reverse().find((payment) => payment.stripeCheckoutSessionId === checkoutSessionId);
      if (matched) {
        return { ...matched };
      }
      const pending = payments.filter((payment) => payment.status === 'pending');
      if (pending.length === 1) {
        return { ...pending[0] };
      }
      return null;
    },

    async setCheckoutSession(reference, paymentId, sessionId) {
      const payment = requirePayment(reference, paymentId);
      payment.stripeCheckoutSessionId = sessionId;
    },

    async setPaymentIntent(reference, paymentId, paymentIntentId) {
      const payment = requirePayment(reference, paymentId);
      payment.stripePaymentIntentId = paymentIntentId;
    },

    async applyPriceChange(input) {
      const booking = requireBooking(input.reference);
      booking.previousAmountCents = input.previousCents;
      booking.amountCents = input.nextCents;
      booking.fareState = 'price_changed';
      booking.status = 'pending';
      if (booking.offerSnapshot) {
        booking.offerSnapshot = { ...booking.offerSnapshot, priceCents: input.nextCents };
      }
      if (booking.payment && booking.payment.status === 'pending') {
        booking.payment.status = 'canceled';
        if (input.paymentIntentId) {
          booking.payment.stripePaymentIntentId = input.paymentIntentId;
        }
      }
      recordHistory(input.reference, 'tarif modifié');
    },

    async markPaymentCanceled(reference) {
      const booking = requireBooking(reference);
      if (booking.payment && booking.payment.status === 'pending') {
        booking.payment.status = 'canceled';
      }
    },

    async markConfirmed(input) {
      const booking = requireBooking(input.reference);
      const payments = paymentsByRef.get(input.reference) ?? [];
      const target = payments.find((payment) => payment.id === input.paymentId);
      if (!target) {
        throw new Error('Paiement introuvable');
      }
      booking.status = 'confirmed';
      booking.fareState = 'matched';
      target.status = 'succeeded';
      target.stripePaymentIntentId = input.paymentIntentId;
      target.stripeChargeId = input.chargeId;
      const superseded: string[] = [];
      for (const payment of payments) {
        if (payment.id !== target.id && payment.status === 'pending') {
          payment.status = 'canceled';
          if (payment.stripePaymentIntentId) {
            superseded.push(payment.stripePaymentIntentId);
          }
        }
      }
      const latest = payments[payments.length - 1];
      booking.payment = latest ? { ...latest } : null;
      recordHistory(input.reference, 'paiement confirmé');
      return superseded;
    },

    async markUnavailable(reference) {
      const booking = requireBooking(reference);
      if (booking.status !== 'confirmed') {
        booking.status = 'cancelled';
        booking.fareState = 'unavailable';
      }
      if (booking.payment && booking.payment.status === 'pending') {
        booking.payment.status = 'canceled';
      }
    },

    async markCancelled(reference) {
      const booking = requireBooking(reference);
      if (booking.status !== 'confirmed') {
        booking.status = 'cancelled';
      }
      if (booking.payment && booking.payment.status === 'pending') {
        booking.payment.status = 'canceled';
      }
    },

    async addPendingPayment(reference, amountCents) {
      const booking = requireBooking(reference);
      if (booking.payment && booking.payment.status === 'pending') {
        booking.payment.status = 'canceled';
      }
      const payment: StoredPayment = {
        id: nextId,
        amountCents,
        status: 'pending',
        stripeCheckoutSessionId: null,
        stripePaymentIntentId: null,
        stripeChargeId: null,
      };
      nextId += 1;
      booking.payment = payment;
      attachPayment(reference, payment);
    },

    async listAgency() {
      return [...bookings]
        .sort((left, right) => right.id - left.id)
        .map((booking) => toAgency(booking));
    },

    async agencyTotals() {
      let reservedCents = 0;
      for (const booking of bookings) {
        if (booking.status === 'pending' || booking.status === 'confirmed') {
          reservedCents += booking.amountCents;
        }
      }
      let collectedCents = 0;
      for (const payments of paymentsByRef.values()) {
        for (const payment of payments) {
          if (payment.status === 'succeeded') {
            collectedCents += payment.amountCents;
          }
        }
      }
      return {
        reservedCents,
        collectedCents,
        remainingCents: reservedCents - collectedCents,
      };
    },

    async agencyDetail(reference) {
      const booking = find(reference);
      if (!booking) {
        return null;
      }
      const detail: AgencyDetail = {
        ...toAgency(booking),
        travelers: booking.travelers.map((traveler) => ({
          givenName: traveler.givenName,
          familyName: traveler.familyName,
          birthDate: traveler.birthDate,
        })),
        payments: (paymentsByRef.get(reference) ?? []).map((payment) => ({ ...payment })),
        history: (historyByRef.get(reference) ?? []).map((entry) => ({ ...entry })),
      };
      return detail;
    },

    async setCurrencyIfMissing(reference, currency) {
      const booking = requireBooking(reference);
      if (!booking.currency) {
        booking.currency = currency;
      }
    },

    async addOperation(reference, label) {
      requireBooking(reference);
      recordHistory(reference, label);
    },

    async markAnomaly(reference, label) {
      const booking = requireBooking(reference);
      if (booking.status === 'confirmed') {
        return;
      }
      booking.status = 'anomalie';
      if (booking.payment && booking.payment.status === 'pending') {
        booking.payment.status = 'canceled';
      }
      recordHistory(reference, label);
    },

    async markPaymentFailed(reference, label, selector) {
      const booking = requireBooking(reference);
      if (booking.status === 'confirmed') {
        return;
      }
      const payments = paymentsByRef.get(reference) ?? [];
      let target: StoredPayment | undefined;
      if (selector.paymentId !== null) {
        target = payments.find((payment) => payment.id === selector.paymentId && payment.status === 'pending');
      } else if (selector.paymentIntentId) {
        target = payments.find(
          (payment) => payment.stripePaymentIntentId === selector.paymentIntentId && payment.status === 'pending',
        );
      }
      if (!target && selector.paymentId === null) {
        const pending = payments.filter((payment) => payment.status === 'pending' && !payment.stripePaymentIntentId);
        if (pending.length === 1) {
          target = pending[0];
        }
      }
      if (!target) {
        return;
      }
      target.status = 'failed';
      if (selector.paymentIntentId && !target.stripePaymentIntentId) {
        target.stripePaymentIntentId = selector.paymentIntentId;
      }
      syncLatest(reference);
      recordHistory(reference, label);
    },

    async markSessionExpired(reference, checkoutSessionId) {
      const booking = requireBooking(reference);
      if (booking.status === 'confirmed' || !checkoutSessionId) {
        return;
      }
      const payments = paymentsByRef.get(reference) ?? [];
      const target = payments.find(
        (payment) => payment.stripeCheckoutSessionId === checkoutSessionId && payment.status === 'pending',
      );
      if (!target) {
        return;
      }
      target.status = 'canceled';
      syncLatest(reference);
      recordHistory(reference, 'session expirée');
    },

    async claimStripeEvent(id, type, payload) {
      const existing = events.get(id);
      if (!existing) {
        events.set(id, { type, payload, processed: false });
        return 'ready';
      }
      return existing.processed ? 'duplicate' : 'ready';
    },

    async markStripeEventProcessed(id) {
      const existing = events.get(id);
      if (existing) {
        existing.processed = true;
      }
    },
  };
}

function clone(booking: StoredBooking): StoredBooking {
  return {
    ...booking,
    searchQuery: booking.searchQuery ? { ...booking.searchQuery } : null,
    offerSnapshot: booking.offerSnapshot ? { ...booking.offerSnapshot } : null,
    travelers: booking.travelers.map((traveler) => ({ ...traveler })),
    payment: booking.payment ? { ...booking.payment } : null,
  };
}
