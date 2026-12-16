insert into public.bookings (reference, client_name, amount_cents, status)
values
  ('RES-001', 'Client A', 45000, 'pending'),
  ('RES-002', 'Client B', 78000, 'pending'),
  ('RES-003', 'Client C', 32000, 'pending')
on conflict (reference) do nothing;
