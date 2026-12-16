create table public.bookings (
  id bigint generated always as identity primary key,
  reference text not null,
  client_name text not null,
  amount_cents integer not null,
  status text not null,
  created_at timestamptz not null default now(),
  constraint bookings_reference_not_blank check (length(btrim(reference)) > 0),
  constraint bookings_reference_unique unique (reference),
  constraint bookings_client_name_not_blank check (length(btrim(client_name)) > 0),
  constraint bookings_amount_cents_non_negative check (amount_cents >= 0),
  constraint bookings_status_check check (status in ('pending', 'confirmed', 'cancelled'))
);

create table public.travelers (
  id bigint generated always as identity primary key,
  booking_id bigint not null,
  full_name text not null,
  created_at timestamptz not null default now(),
  constraint travelers_booking_id_fkey
    foreign key (booking_id) references public.bookings (id) on delete cascade,
  constraint travelers_full_name_not_blank check (length(btrim(full_name)) > 0)
);

create index travelers_booking_id_idx on public.travelers (booking_id);

create table public.payments (
  id bigint generated always as identity primary key,
  booking_id bigint not null,
  amount_cents integer not null,
  status text not null,
  stripe_payment_intent_id text,
  stripe_charge_id text,
  created_at timestamptz not null default now(),
  constraint payments_booking_id_fkey
    foreign key (booking_id) references public.bookings (id) on delete cascade,
  constraint payments_amount_cents_non_negative check (amount_cents >= 0),
  constraint payments_status_check check (
    status in ('pending', 'succeeded', 'failed', 'refunded')
  ),
  constraint payments_stripe_payment_intent_id_unique unique (stripe_payment_intent_id),
  constraint payments_stripe_charge_id_unique unique (stripe_charge_id)
);

create index payments_booking_id_idx on public.payments (booking_id);

create table public.stripe_events (
  id text primary key,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  constraint stripe_events_id_not_blank check (length(btrim(id)) > 0),
  constraint stripe_events_type_not_blank check (length(btrim(type)) > 0)
);

create table public.operations (
  id bigint generated always as identity primary key,
  booking_id bigint not null,
  label text not null,
  status text not null,
  created_at timestamptz not null default now(),
  constraint operations_booking_id_fkey
    foreign key (booking_id) references public.bookings (id) on delete cascade,
  constraint operations_label_not_blank check (length(btrim(label)) > 0),
  constraint operations_status_check check (status in ('open', 'done'))
);

create index operations_booking_id_idx on public.operations (booking_id);

alter table public.bookings enable row level security;
alter table public.travelers enable row level security;
alter table public.payments enable row level security;
alter table public.stripe_events enable row level security;
alter table public.operations enable row level security;

revoke all on table
  public.bookings,
  public.travelers,
  public.payments,
  public.stripe_events,
  public.operations
from public, anon, authenticated;

grant select on table
  public.bookings,
  public.travelers,
  public.payments,
  public.stripe_events,
  public.operations
to authenticated;

create policy bookings_select_agent
on public.bookings
for select
to authenticated
using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'agent');

create policy travelers_select_agent
on public.travelers
for select
to authenticated
using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'agent');

create policy payments_select_agent
on public.payments
for select
to authenticated
using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'agent');

create policy stripe_events_select_agent
on public.stripe_events
for select
to authenticated
using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'agent');

create policy operations_select_agent
on public.operations
for select
to authenticated
using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'agent');
