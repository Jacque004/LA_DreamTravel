alter table public.bookings
  add column if not exists contact_email text,
  add column if not exists contact_phone text,
  add column if not exists currency text,
  add column if not exists offer_id text,
  add column if not exists provider text,
  add column if not exists search_query jsonb,
  add column if not exists offer_snapshot jsonb,
  add column if not exists previous_amount_cents integer,
  add column if not exists fare_state text not null default 'matched',
  add column if not exists demo_bump_cents integer not null default 0;

alter table public.travelers
  add column if not exists given_name text,
  add column if not exists family_name text,
  add column if not exists birth_date date;

alter table public.payments
  add column if not exists stripe_checkout_session_id text;

alter table public.bookings drop constraint if exists bookings_contact_email_not_blank;
alter table public.bookings
  add constraint bookings_contact_email_not_blank
  check (contact_email is null or length(btrim(contact_email)) > 0);

alter table public.bookings drop constraint if exists bookings_contact_phone_not_blank;
alter table public.bookings
  add constraint bookings_contact_phone_not_blank
  check (contact_phone is null or length(btrim(contact_phone)) > 0);

alter table public.bookings drop constraint if exists bookings_currency_check;
alter table public.bookings
  add constraint bookings_currency_check
  check (currency is null or currency ~ '^[A-Z]{3}$');

alter table public.bookings drop constraint if exists bookings_provider_check;
alter table public.bookings
  add constraint bookings_provider_check
  check (provider is null or provider in ('mock', 'duffel'));

alter table public.bookings drop constraint if exists bookings_previous_amount_cents_non_negative;
alter table public.bookings
  add constraint bookings_previous_amount_cents_non_negative
  check (previous_amount_cents is null or previous_amount_cents >= 0);

alter table public.bookings drop constraint if exists bookings_fare_state_check;
alter table public.bookings
  add constraint bookings_fare_state_check
  check (fare_state in ('matched', 'price_changed', 'unavailable'));

alter table public.bookings drop constraint if exists bookings_demo_bump_cents_non_negative;
alter table public.bookings
  add constraint bookings_demo_bump_cents_non_negative
  check (demo_bump_cents >= 0);

alter table public.travelers drop constraint if exists travelers_given_name_not_blank;
alter table public.travelers
  add constraint travelers_given_name_not_blank
  check (given_name is null or length(btrim(given_name)) > 0);

alter table public.travelers drop constraint if exists travelers_family_name_not_blank;
alter table public.travelers
  add constraint travelers_family_name_not_blank
  check (family_name is null or length(btrim(family_name)) > 0);

alter table public.payments drop constraint if exists payments_status_check;
alter table public.payments
  add constraint payments_status_check
  check (status in ('pending', 'succeeded', 'failed', 'refunded', 'canceled'));

create unique index if not exists payments_stripe_checkout_session_id_key
  on public.payments (stripe_checkout_session_id);
