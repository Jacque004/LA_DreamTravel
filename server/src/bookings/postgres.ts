import { randomBytes } from 'crypto';
import type { Pool, PoolClient } from 'pg';
import { isTransientDbError } from '../db/transient';
import type { FlightSearchQuery, PricedOffer } from '../flights/types';
import type {
  AgencyDetail,
  BookingRepository,
  BookingStatus,
  FareState,
  PaymentStatus,
  StoredBooking,
  StoredPayment,
  StoredTraveler,
} from './repository';

type BookingRow = {
  id: string | number;
  reference: string;
  client_name: string;
  contact_email: string | null;
  contact_phone: string | null;
  amount_cents: number;
  previous_amount_cents: number | null;
  currency: string | null;
  status: BookingStatus;
  fare_state: FareState;
  provider: 'mock' | 'duffel' | null;
  offer_id: string | null;
  search_query: FlightSearchQuery | null;
  offer_snapshot: PricedOffer | null;
  demo_bump_cents: number;
};

type TravelerRow = {
  given_name: string | null;
  family_name: string | null;
  full_name: string;
  birth_date: string | null;
};

type PaymentRow = {
  id: string | number;
  amount_cents: number;
  status: PaymentStatus;
  stripe_checkout_session_id: string | null;
  stripe_payment_intent_id: string | null;
  stripe_charge_id: string | null;
};

export function createPostgresBookingRepository(pool: Pool): BookingRepository {
  return {
    async createPending(input) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const reference = `LDT-${randomBytes(5).toString('hex').toUpperCase()}`;
        let client: PoolClient | undefined;
        try {
          client = await pool.connect();
          await client.query('begin');
          const inserted = await client.query<BookingRow>(
            `insert into public.bookings (
               reference, client_name, amount_cents, status,
               contact_email, contact_phone, currency, offer_id, provider,
               search_query, offer_snapshot, fare_state, demo_bump_cents
             ) values (
               $1, $2, $3, 'pending',
               $4, $5, $6, $7, $8,
               $9::jsonb, $10::jsonb, 'matched', $11
             )
             returning id, reference, client_name, contact_email, contact_phone,
               amount_cents, previous_amount_cents, currency, status, fare_state,
               provider, offer_id, search_query, offer_snapshot, demo_bump_cents`,
            [
              reference,
              input.clientName,
              input.amountCents,
              input.contactEmail,
              input.contactPhone,
              input.currency,
              input.offerId,
              input.provider,
              JSON.stringify(input.searchQuery),
              JSON.stringify(input.offerSnapshot),
              input.demoBumpCents,
            ],
          );
          const row = inserted.rows[0];
          if (!row) {
            throw new Error('Réservation non enregistrée');
          }
          const bookingId = asId(row.id);
          await insertTravelers(client, bookingId, input.travelers);
          const payment = await insertPayment(client, bookingId, input.amountCents);
          await insertOperation(client, reference, 'réservation créée');
          await client.query('commit');
          return mapBooking(row, input.travelers, payment);
        } catch (error) {
          await client?.query('rollback').catch(() => undefined);
          if ((isReferenceConflict(error) || isTransientDbError(error)) && attempt < 2) {
            continue;
          }
          throw error;
        } finally {
          client?.release();
        }
      }
      throw new Error('Référence de réservation indisponible');
    },

    async findByReference(reference) {
      const booking = await pool.query<BookingRow>(
        `select id, reference, client_name, contact_email, contact_phone, amount_cents,
                previous_amount_cents, currency, status, fare_state, provider, offer_id,
                search_query, offer_snapshot, demo_bump_cents
         from public.bookings
         where reference = $1`,
        [reference],
      );
      const row = booking.rows[0];
      if (!row) {
        return null;
      }
      const bookingId = asId(row.id);
      const travelers = await pool.query<TravelerRow>(
        `select given_name, family_name, full_name, birth_date::text as birth_date
         from public.travelers
         where booking_id = $1
         order by id`,
        [bookingId],
      );
      const payments = await pool.query<PaymentRow>(
        `select id, amount_cents, status, stripe_checkout_session_id,
                stripe_payment_intent_id, stripe_charge_id
         from public.payments
         where booking_id = $1
         order by id desc
         limit 1`,
        [bookingId],
      );
      return mapBooking(
        row,
        travelers.rows.map(mapTraveler),
        payments.rows[0] ? mapPayment(payments.rows[0]) : null,
      );
    },

    async findPaymentForCheckout(reference, checkoutSessionId) {
      const result = await pool.query<PaymentRow>(
        `select p.id, p.amount_cents, p.status, p.stripe_checkout_session_id,
                p.stripe_payment_intent_id, p.stripe_charge_id
         from public.payments p
         join public.bookings b on b.id = p.booking_id
         where b.reference = $1
           and (
             p.stripe_checkout_session_id = $2
             or (
               not exists (
                 select 1
                 from public.payments matched
                 join public.bookings matched_booking on matched_booking.id = matched.booking_id
                 where matched_booking.reference = $1
                   and matched.stripe_checkout_session_id = $2
               )
               and p.status = 'pending'
               and (
                 select count(*)
                 from public.payments pending_payment
                 join public.bookings pending_booking on pending_booking.id = pending_payment.booking_id
                 where pending_booking.reference = $1
                   and pending_payment.status = 'pending'
               ) = 1
             )
           )
         order by case when p.stripe_checkout_session_id = $2 then 0 else 1 end, p.id desc
         limit 1`,
        [reference, checkoutSessionId],
      );
      const row = result.rows[0];
      return row ? mapPayment(row) : null;
    },

    async setCheckoutSession(reference, paymentId, sessionId) {
      const updated = await pool.query(
        `update public.payments p
         set stripe_checkout_session_id = $3
         from public.bookings b
         where p.id = $2
           and b.id = p.booking_id
           and b.reference = $1`,
        [reference, paymentId, sessionId],
      );
      if ((updated.rowCount ?? 0) === 0) {
        throw new Error('Paiement introuvable');
      }
    },

    async setPaymentIntent(reference, paymentId, paymentIntentId) {
      const updated = await pool.query(
        `update public.payments p
         set stripe_payment_intent_id = $3
         from public.bookings b
         where p.id = $2
           and b.id = p.booking_id
           and b.reference = $1`,
        [reference, paymentId, paymentIntentId],
      );
      if ((updated.rowCount ?? 0) === 0) {
        throw new Error('Paiement introuvable');
      }
    },

    async applyPriceChange(input) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query(
          `update public.bookings
           set previous_amount_cents = $2,
               amount_cents = $3,
               fare_state = 'price_changed',
               status = 'pending',
               offer_snapshot = jsonb_set(offer_snapshot, '{priceCents}', to_jsonb($3::int), true)
           where reference = $1`,
          [input.reference, input.previousCents, input.nextCents],
        );
        await client.query(
          `update public.payments
           set status = 'canceled',
               stripe_payment_intent_id = coalesce($2, stripe_payment_intent_id)
           where id = (
             select p.id
             from public.payments p
             join public.bookings b on b.id = p.booking_id
             where b.reference = $1 and p.status = 'pending'
             order by p.id desc
             limit 1
           )`,
          [input.reference, input.paymentIntentId],
        );
        await insertOperation(client, input.reference, 'tarif modifié');
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      } finally {
        client.release();
      }
    },

    async markPaymentCanceled(reference) {
      await pool.query(
        `update public.payments
         set status = 'canceled'
         where id = (
           select p.id
           from public.payments p
           join public.bookings b on b.id = p.booking_id
           where b.reference = $1 and p.status = 'pending'
           order by p.id desc
           limit 1
         )`,
        [reference],
      );
    },

    async markConfirmed(input) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const superseded = await client.query<{ stripe_payment_intent_id: string | null }>(
          `update public.payments
           set status = 'canceled'
           where booking_id = (select id from public.bookings where reference = $1)
             and id <> $2
             and status = 'pending'
           returning stripe_payment_intent_id`,
          [input.reference, input.paymentId],
        );
        const confirmed = await client.query(
          `update public.payments
           set status = 'succeeded',
               stripe_payment_intent_id = $3,
               stripe_charge_id = $4
           where id = $2
             and booking_id = (select id from public.bookings where reference = $1)`,
          [input.reference, input.paymentId, input.paymentIntentId, input.chargeId],
        );
        if ((confirmed.rowCount ?? 0) === 0) {
          throw new Error('Paiement introuvable');
        }
        await client.query(
          `update public.bookings
           set status = 'confirmed', fare_state = 'matched'
           where reference = $1`,
          [input.reference],
        );
        await insertOperation(client, input.reference, 'paiement confirmé');
        await client.query('commit');
        return superseded.rows.flatMap((row) =>
          row.stripe_payment_intent_id ? [row.stripe_payment_intent_id] : [],
        );
      } catch (error) {
        await client.query('rollback');
        throw error;
      } finally {
        client.release();
      }
    },

    async markUnavailable(reference) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query(
          `update public.bookings
           set status = 'cancelled', fare_state = 'unavailable'
           where reference = $1 and status <> 'confirmed'`,
          [reference],
        );
        await cancelPendingPayment(client, reference);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      } finally {
        client.release();
      }
    },

    async markCancelled(reference) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query(
          `update public.bookings
           set status = 'cancelled'
           where reference = $1 and status <> 'confirmed'`,
          [reference],
        );
        await cancelPendingPayment(client, reference);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      } finally {
        client.release();
      }
    },

    async addPendingPayment(reference, amountCents) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query('select id from public.bookings where reference = $1 for update', [reference]);
        await cancelPendingPayment(client, reference);
        const booking = await client.query<{ id: string | number }>(
          'select id from public.bookings where reference = $1',
          [reference],
        );
        const row = booking.rows[0];
        if (!row) {
          throw new Error('Réservation introuvable');
        }
        await insertPayment(client, asId(row.id), amountCents);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      } finally {
        client.release();
      }
    },

    async listAgency() {
      const result = await pool.query<{
        reference: string;
        client_name: string;
        amount_cents: string | number;
        currency: string | null;
        status: BookingStatus;
        created_at: Date | string;
        payment_status: PaymentStatus | null;
      }>(
        `select b.reference, b.client_name, b.amount_cents, b.currency, b.status, b.created_at,
                p.status as payment_status
         from public.bookings b
         left join lateral (
           select status
           from public.payments
           where booking_id = b.id
           order by id desc
           limit 1
         ) p on true
         order by b.created_at desc, b.id desc`,
      );
      return result.rows.map((row) => ({
        reference: row.reference,
        clientName: row.client_name,
        amountCents: asCents(row.amount_cents),
        currency: row.currency,
        status: row.status,
        createdAt: asIso(row.created_at),
        paymentStatus: row.payment_status,
      }));
    },

    async agencyTotals() {
      const reserved = await pool.query<{ reserved_cents: string | number }>(
        `select coalesce(sum(amount_cents) filter (where status in ('pending', 'confirmed')), 0) as reserved_cents
         from public.bookings`,
      );
      const collected = await pool.query<{ collected_cents: string | number }>(
        `select coalesce(sum(amount_cents) filter (where status = 'succeeded'), 0) as collected_cents
         from public.payments`,
      );
      const reservedCents = asCents(reserved.rows[0]?.reserved_cents ?? 0);
      const collectedCents = asCents(collected.rows[0]?.collected_cents ?? 0);
      return {
        reservedCents,
        collectedCents,
        remainingCents: reservedCents - collectedCents,
      };
    },

    async agencyDetail(reference) {
      const booking = await pool.query<BookingRow & { created_at: Date | string }>(
        `select id, reference, client_name, contact_email, contact_phone, amount_cents,
                previous_amount_cents, currency, status, fare_state, provider, offer_id,
                search_query, offer_snapshot, demo_bump_cents, created_at
         from public.bookings
         where reference = $1`,
        [reference],
      );
      const row = booking.rows[0];
      if (!row) {
        return null;
      }
      const bookingId = asId(row.id);
      const travelers = await pool.query<TravelerRow>(
        `select given_name, family_name, full_name, birth_date::text as birth_date
         from public.travelers
         where booking_id = $1
         order by id`,
        [bookingId],
      );
      const payments = await pool.query<PaymentRow>(
        `select id, amount_cents, status, stripe_checkout_session_id,
                stripe_payment_intent_id, stripe_charge_id
         from public.payments
         where booking_id = $1
         order by id`,
        [bookingId],
      );
      const history = await pool.query<{ label: string; created_at: Date | string }>(
        `select label, created_at
         from public.operations
         where booking_id = $1
         order by id`,
        [bookingId],
      );
      const latest = payments.rows.at(-1);
      const detail: AgencyDetail = {
        reference: row.reference,
        clientName: row.client_name,
        amountCents: asCents(row.amount_cents),
        currency: row.currency,
        status: row.status,
        createdAt: asIso(row.created_at),
        paymentStatus: latest ? latest.status : null,
        travelers: travelers.rows.map((traveler) => ({
          givenName: traveler.given_name ?? '',
          familyName: traveler.family_name ?? '',
          birthDate: traveler.birth_date ?? '',
        })),
        payments: payments.rows.map(mapPayment),
        history: history.rows.map((entry) => ({
          label: entry.label,
          createdAt: asIso(entry.created_at),
        })),
      };
      return detail;
    },

    async setCurrencyIfMissing(reference, currency) {
      await pool.query(
        `update public.bookings
         set currency = $2
         where reference = $1 and currency is null`,
        [reference, currency],
      );
    },

    async addOperation(reference, label) {
      await pool.query(
        `insert into public.operations (booking_id, label, status)
         select id, $2, 'done'
         from public.bookings
         where reference = $1`,
        [reference, label],
      );
    },

    async markAnomaly(reference, label) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query(
          `update public.bookings
           set status = 'anomalie'
           where reference = $1 and status <> 'confirmed'`,
          [reference],
        );
        await cancelPendingPayment(client, reference);
        await insertOperation(client, reference, label);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      } finally {
        client.release();
      }
    },

    async markPaymentFailed(reference, label, selector) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const updated = await client.query(
          `update public.payments p
           set status = 'failed',
               stripe_payment_intent_id = coalesce(p.stripe_payment_intent_id, $3)
           from public.bookings b
           where b.id = p.booking_id
             and b.reference = $1
             and b.status <> 'confirmed'
             and p.status = 'pending'
             and (
               ($2::bigint is not null and p.id = $2)
               or (
                 $2::bigint is null
                 and $3::text is not null
                 and p.stripe_payment_intent_id = $3
               )
               or (
                 $2::bigint is null
                 and p.stripe_payment_intent_id is null
                 and (
                   select count(*)
                   from public.payments pending_payment
                   join public.bookings pending_booking on pending_booking.id = pending_payment.booking_id
                   where pending_booking.reference = $1
                     and pending_payment.status = 'pending'
                 ) = 1
               )
             )`,
          [reference, selector.paymentId, selector.paymentIntentId],
        );
        if ((updated.rowCount ?? 0) > 0) {
          await insertOperation(client, reference, label);
        }
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      } finally {
        client.release();
      }
    },

    async markSessionExpired(reference, checkoutSessionId) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const updated = await client.query(
          `update public.payments p
           set status = 'canceled'
           from public.bookings b
           where b.id = p.booking_id
             and b.reference = $1
             and b.status <> 'confirmed'
             and p.status = 'pending'
             and p.stripe_checkout_session_id = $2`,
          [reference, checkoutSessionId],
        );
        if ((updated.rowCount ?? 0) > 0) {
          await client.query(
            `insert into public.operations (booking_id, label, status)
             select id, 'session expirée', 'done'
             from public.bookings
             where reference = $1 and status <> 'confirmed'`,
            [reference],
          );
        }
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      } finally {
        client.release();
      }
    },

    async claimStripeEvent(id, type, payload) {
      const inserted = await pool.query(
        `insert into public.stripe_events (id, type, payload)
         values ($1, $2, $3::jsonb)
         on conflict (id) do nothing
         returning id`,
        [id, type, JSON.stringify(payload ?? {})],
      );
      if ((inserted.rowCount ?? 0) > 0) {
        return 'ready';
      }
      const existing = await pool.query<{ processed_at: Date | null }>(
        'select processed_at from public.stripe_events where id = $1',
        [id],
      );
      return existing.rows[0]?.processed_at ? 'duplicate' : 'ready';
    },

    async markStripeEventProcessed(id) {
      await pool.query(
        `update public.stripe_events
         set processed_at = now()
         where id = $1 and processed_at is null`,
        [id],
      );
    },
  };
}

async function insertTravelers(
  client: PoolClient,
  bookingId: number,
  travelers: StoredTraveler[],
): Promise<void> {
  for (const traveler of travelers) {
    await client.query(
      `insert into public.travelers (booking_id, full_name, given_name, family_name, birth_date)
       values ($1, $2, $3, $4, $5)`,
      [bookingId, traveler.fullName, traveler.givenName, traveler.familyName, traveler.birthDate],
    );
  }
}

async function insertPayment(
  client: PoolClient,
  bookingId: number,
  amountCents: number,
): Promise<StoredPayment> {
  const inserted = await client.query<PaymentRow>(
    `insert into public.payments (booking_id, amount_cents, status)
     values ($1, $2, 'pending')
     returning id, amount_cents, status, stripe_checkout_session_id,
       stripe_payment_intent_id, stripe_charge_id`,
    [bookingId, amountCents],
  );
  const row = inserted.rows[0];
  if (!row) {
    throw new Error('Paiement non enregistré');
  }
  return mapPayment(row);
}

async function cancelPendingPayment(client: PoolClient, reference: string): Promise<void> {
  await client.query(
    `update public.payments
     set status = 'canceled'
     where id = (
       select p.id
       from public.payments p
       join public.bookings b on b.id = p.booking_id
       where b.reference = $1 and p.status = 'pending'
       order by p.id desc
       limit 1
     )`,
    [reference],
  );
}

function mapBooking(
  row: BookingRow,
  travelers: StoredTraveler[],
  payment: StoredPayment | null,
): StoredBooking {
  return {
    id: asId(row.id),
    reference: row.reference,
    clientName: row.client_name,
    contactEmail: row.contact_email ?? '',
    contactPhone: row.contact_phone ?? '',
    amountCents: asCents(row.amount_cents),
    previousAmountCents: row.previous_amount_cents,
    currency: row.currency,
    status: row.status,
    fareState: row.fare_state,
    provider: row.provider,
    offerId: row.offer_id,
    searchQuery: row.search_query,
    offerSnapshot: row.offer_snapshot,
    travelers,
    demoBumpCents: row.demo_bump_cents ?? 0,
    payment,
  };
}

function mapTraveler(row: TravelerRow): StoredTraveler {
  return {
    givenName: row.given_name ?? '',
    familyName: row.family_name ?? '',
    fullName: row.full_name,
    birthDate: row.birth_date ?? '',
  };
}

function mapPayment(row: PaymentRow): StoredPayment {
  return {
    id: asId(row.id),
    amountCents: row.amount_cents,
    status: row.status,
    stripeCheckoutSessionId: row.stripe_checkout_session_id,
    stripePaymentIntentId: row.stripe_payment_intent_id,
    stripeChargeId: row.stripe_charge_id,
  };
}

async function insertOperation(client: PoolClient, reference: string, label: string): Promise<void> {
  await client.query(
    `insert into public.operations (booking_id, label, status)
     select id, $2, 'done'
     from public.bookings
     where reference = $1`,
    [reference, label],
  );
}

function asCents(value: string | number): number {
  const amount = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(amount)) {
    throw new Error('Montant illisible');
  }
  return amount;
}

function asIso(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error('Date illisible');
  }
  return date.toISOString();
}

function asId(value: string | number): number {
  const id = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(id)) {
    throw new Error('Identifiant illisible');
  }
  return id;
}

function isReferenceConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    'constraint' in error &&
    (error as { code?: string }).code === '23505' &&
    (error as { constraint?: string }).constraint === 'bookings_reference_unique'
  );
}
