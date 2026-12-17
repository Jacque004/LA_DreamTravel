insert into public.bookings (reference, client_name, amount_cents, status)
values
  ('RES-001', 'Client A', 45000, 'pending'),
  ('RES-002', 'Client B', 78000, 'pending'),
  ('RES-003', 'Client C', 32000, 'pending')
on conflict (reference) do nothing;

insert into public.companies (name)
values ('Nord Voyages'), ('Sud Évasions')
on conflict (name) do nothing;

insert into public.memberships (user_id, company_id, role)
select v.user_id, c.id, v.member_role
from (
  values
    ('10000000-0000-4000-8000-000000000001'::uuid, 'Nord Voyages', 'admin'),
    ('10000000-0000-4000-8000-000000000002'::uuid, 'Nord Voyages', 'manager'),
    ('20000000-0000-4000-8000-000000000001'::uuid, 'Sud Évasions', 'admin'),
    ('20000000-0000-4000-8000-000000000002'::uuid, 'Sud Évasions', 'manager')
) as v(user_id, company_name, member_role)
join public.companies c on c.name = v.company_name
on conflict (user_id) do nothing;

insert into public.memberships (user_id, company_id, role, manager_id)
select v.user_id, c.id, 'collaborateur', v.manager_id
from (
  values
    (
      '10000000-0000-4000-8000-000000000003'::uuid,
      'Nord Voyages',
      '10000000-0000-4000-8000-000000000002'::uuid
    ),
    (
      '20000000-0000-4000-8000-000000000003'::uuid,
      'Sud Évasions',
      '20000000-0000-4000-8000-000000000002'::uuid
    )
) as v(user_id, company_name, manager_id)
join public.companies c on c.name = v.company_name
on conflict (user_id) do nothing;

insert into public.booking_requests (company_id, author_id, label)
select c.id, v.author_id, v.label
from (
  values
    (
      '10000000-0000-4000-8000-000000000002'::uuid,
      'Nord Voyages',
      'Demande manager Nord'
    ),
    (
      '10000000-0000-4000-8000-000000000003'::uuid,
      'Nord Voyages',
      'Demande collaborateur Nord'
    ),
    (
      '20000000-0000-4000-8000-000000000002'::uuid,
      'Sud Évasions',
      'Demande manager Sud'
    ),
    (
      '20000000-0000-4000-8000-000000000003'::uuid,
      'Sud Évasions',
      'Demande collaborateur Sud'
    )
) as v(author_id, company_name, label)
join public.companies c on c.name = v.company_name
where not exists (
  select 1
  from public.booking_requests existing
  where existing.author_id = v.author_id
    and existing.label = v.label
);
