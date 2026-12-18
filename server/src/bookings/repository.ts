import type { FlightSearchQuery, PricedOffer } from '../flights/types';

export type BookingStatus = 'pending' | 'confirmed' | 'cancelled' | 'anomalie';
export type FareState = 'matched' | 'price_changed' | 'unavailable';
export type PaymentStatus = 'pending' | 'succeeded' | 'failed' | 'refunded' | 'canceled';

export type StoredTraveler = {
  givenName: string;
  familyName: string;
  fullName: string;
  birthDate: string;
};

export type StoredPayment = {
  id: number;
  amountCents: number;
  status: PaymentStatus;
  stripeCheckoutSessionId: string | null;
  stripePaymentIntentId: string | null;
  stripeChargeId: string | null;
};

export type StoredBooking = {
  id: number;
  reference: string;
  clientName: string;
  contactEmail: string;
  contactPhone: string;
  amountCents: number;
  previousAmountCents: number | null;
  currency: string | null;
  status: BookingStatus;
  fareState: FareState;
  provider: 'mock' | 'duffel' | null;
  offerId: string | null;
  searchQuery: FlightSearchQuery | null;
  offerSnapshot: PricedOffer | null;
  travelers: StoredTraveler[];
  demoBumpCents: number;
  payment: StoredPayment | null;
};

export type AgencyBooking = {
  reference: string;
  clientName: string;
  amountCents: number;
  currency: string | null;
  status: BookingStatus;
  createdAt: string;
  paymentStatus: PaymentStatus | null;
};

export type AgencyHistoryEntry = {
  label: string;
  createdAt: string;
};

export type AgencyDetail = AgencyBooking & {
  travelers: Array<{ givenName: string; familyName: string; birthDate: string }>;
  payments: StoredPayment[];
  history: AgencyHistoryEntry[];
};

export type AgencyTotals = {
  reservedCents: number;
  collectedCents: number;
  remainingCents: number;
};

export type NewBooking = {
  clientName: string;
  contactEmail: string;
  contactPhone: string;
  amountCents: number;
  currency: string;
  provider: 'mock' | 'duffel';
  offerId: string;
  searchQuery: FlightSearchQuery;
  offerSnapshot: PricedOffer;
  travelers: StoredTraveler[];
  demoBumpCents: number;
};

export interface BookingRepository {
  createPending(input: NewBooking): Promise<StoredBooking>;
  findByReference(reference: string): Promise<StoredBooking | null>;
  findPaymentForCheckout(reference: string, checkoutSessionId: string): Promise<StoredPayment | null>;
  setCheckoutSession(reference: string, paymentId: number, sessionId: string): Promise<void>;
  setPaymentIntent(reference: string, paymentId: number, paymentIntentId: string): Promise<void>;
  applyPriceChange(input: {
    reference: string;
    previousCents: number;
    nextCents: number;
    paymentIntentId: string | null;
  }): Promise<void>;
  markPaymentCanceled(reference: string): Promise<void>;
  markConfirmed(input: {
    reference: string;
    paymentId: number;
    paymentIntentId: string;
    chargeId: string | null;
  }): Promise<string[]>;
  markUnavailable(reference: string): Promise<void>;
  markCancelled(reference: string): Promise<void>;
  addPendingPayment(reference: string, amountCents: number): Promise<void>;
  listAgency(): Promise<AgencyBooking[]>;
  agencyTotals(): Promise<AgencyTotals>;
  agencyDetail(reference: string): Promise<AgencyDetail | null>;
  setCurrencyIfMissing(reference: string, currency: string): Promise<void>;
  addOperation(reference: string, label: string): Promise<void>;
  markAnomaly(reference: string, label: string): Promise<void>;
  markPaymentFailed(
    reference: string,
    label: string,
    selector: { paymentId: number | null; paymentIntentId: string | null },
  ): Promise<void>;
  markSessionExpired(reference: string, checkoutSessionId: string): Promise<void>;
  claimStripeEvent(
    id: string,
    type: string,
    payload: unknown,
  ): Promise<'ready' | 'duplicate'>;
  markStripeEventProcessed(id: string): Promise<void>;
}
