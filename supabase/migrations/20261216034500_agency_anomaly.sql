alter table public.bookings drop constraint if exists bookings_status_check;

alter table public.bookings
  add constraint bookings_status_check
  check (status in ('pending', 'confirmed', 'cancelled', 'anomalie'));

alter table public.stripe_events
  add column if not exists processed_at timestamptz;
