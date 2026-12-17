create table public.companies (
  id bigint generated always as identity primary key,
  name text not null,
  created_at timestamptz not null default now(),
  constraint companies_name_not_blank check (length(btrim(name)) > 0),
  constraint companies_name_unique unique (name)
);

create table public.memberships (
  user_id uuid primary key,
  company_id bigint not null,
  role text not null,
  manager_id uuid,
  created_at timestamptz not null default now(),
  constraint memberships_company_id_fkey
    foreign key (company_id) references public.companies (id),
  constraint memberships_role_check
    check (role in ('admin', 'manager', 'collaborateur')),
  constraint memberships_company_user_unique unique (company_id, user_id),
  constraint memberships_manager_not_self check (manager_id is distinct from user_id),
  constraint memberships_manager_shape check (
    (role = 'collaborateur' and manager_id is not null)
    or (role in ('admin', 'manager') and manager_id is null)
  ),
  constraint memberships_manager_fkey
    foreign key (company_id, manager_id)
    references public.memberships (company_id, user_id)
);

create index memberships_company_manager_idx
  on public.memberships (company_id, manager_id);

create table public.booking_requests (
  id bigint generated always as identity primary key,
  company_id bigint not null,
  author_id uuid not null,
  label text not null,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint booking_requests_company_id_fkey
    foreign key (company_id) references public.companies (id),
  constraint booking_requests_author_fkey
    foreign key (company_id, author_id)
    references public.memberships (company_id, user_id),
  constraint booking_requests_label_not_blank check (length(btrim(label)) > 0),
  constraint booking_requests_status_check
    check (status in ('pending', 'approved', 'refused'))
);

create index booking_requests_company_author_idx
  on public.booking_requests (company_id, author_id);

create index booking_requests_company_status_idx
  on public.booking_requests (company_id, status);

create table public.booking_request_history (
  id bigint generated always as identity primary key,
  request_id bigint not null,
  from_status text,
  to_status text not null,
  actor_id uuid not null,
  created_at timestamptz not null default now(),
  constraint booking_request_history_request_id_fkey
    foreign key (request_id) references public.booking_requests (id) on delete cascade,
  constraint booking_request_history_from_status_check
    check (from_status is null or from_status in ('pending', 'approved', 'refused')),
  constraint booking_request_history_to_status_check
    check (to_status in ('pending', 'approved', 'refused'))
);

create index booking_request_history_request_id_idx
  on public.booking_request_history (request_id);

create schema if not exists private;

revoke all on schema private from public;
grant usage on schema private to authenticated;

create or replace function private.current_membership()
returns table (user_id uuid, company_id bigint, role text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, m.company_id, m.role
  from public.memberships m
  where m.user_id = (select auth.uid())
$$;

revoke all on function private.current_membership() from public;
grant execute on function private.current_membership() to authenticated;

create or replace function private.enforce_membership_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  manager_role text;
  other_admins bigint;
  team_size bigint;
begin
  if tg_op in ('INSERT', 'UPDATE') and new.manager_id is not null then
    select m.role
    into manager_role
    from public.memberships m
    where m.company_id = new.company_id
      and m.user_id = new.manager_id;

    if manager_role is distinct from 'manager' then
      raise exception 'Le manager doit être un manager de la même entreprise';
    end if;
  end if;

  if tg_op = 'UPDATE'
    and old.role = 'manager'
    and new.role is distinct from 'manager' then
    select count(*)
    into team_size
    from public.memberships m
    where m.company_id = old.company_id
      and m.manager_id = old.user_id;

    if team_size > 0 then
      raise exception 'Impossible de changer le rôle d''un manager qui a encore des collaborateurs';
    end if;
  end if;

  if tg_op = 'DELETE' and old.role = 'admin' then
    select count(*)
    into other_admins
    from public.memberships m
    where m.company_id = old.company_id
      and m.role = 'admin'
      and m.user_id <> old.user_id;

    if other_admins = 0 then
      raise exception 'Impossible de supprimer le dernier administrateur';
    end if;
  end if;

  if tg_op = 'UPDATE'
    and old.role = 'admin'
    and (
      new.role is distinct from 'admin'
      or new.company_id is distinct from old.company_id
    ) then
    select count(*)
    into other_admins
    from public.memberships m
    where m.company_id = old.company_id
      and m.role = 'admin'
      and m.user_id <> old.user_id;

    if other_admins = 0 then
      raise exception 'Impossible de rétrograder le dernier administrateur';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

create or replace function private.enforce_booking_request_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'pending' then
      raise exception 'Création uniquement au statut pending';
    end if;
    return new;
  end if;

  if new.id is distinct from old.id
    or new.company_id is distinct from old.company_id
    or new.author_id is distinct from old.author_id
    or new.label is distinct from old.label
    or new.created_at is distinct from old.created_at then
    raise exception 'Seule la colonne status peut être modifiée';
  end if;

  if new.status is distinct from old.status
    and (
      old.status is distinct from 'pending'
      or new.status not in ('approved', 'refused')
    ) then
    raise exception 'Seule transition autorisée : pending vers approved ou refused';
  end if;

  new.updated_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

create or replace function private.record_booking_request_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.booking_request_history (
      request_id,
      from_status,
      to_status,
      actor_id
    )
    values (
      new.id,
      case when tg_op = 'INSERT' then null else old.status end,
      new.status,
      coalesce((select auth.uid()), new.author_id)
    );
  end if;

  return new;
end;
$$;

revoke all on function
  private.enforce_membership_rules(),
  private.enforce_booking_request_status(),
  private.record_booking_request_status()
from public;

grant execute on function
  private.enforce_membership_rules(),
  private.enforce_booking_request_status(),
  private.record_booking_request_status()
to authenticated;

create trigger memberships_enforce
before insert or update or delete on public.memberships
for each row
execute function private.enforce_membership_rules();

create trigger booking_requests_status
before insert or update on public.booking_requests
for each row
execute function private.enforce_booking_request_status();

create trigger booking_requests_history
after insert or update of status on public.booking_requests
for each row
execute function private.record_booking_request_status();

alter table public.companies enable row level security;
alter table public.memberships enable row level security;
alter table public.booking_requests enable row level security;
alter table public.booking_request_history enable row level security;

revoke all on table
  public.companies,
  public.memberships,
  public.booking_requests,
  public.booking_request_history
from public, anon, authenticated;

revoke all on sequence
  public.companies_id_seq,
  public.booking_requests_id_seq,
  public.booking_request_history_id_seq
from public, anon, authenticated;

grant select on table public.companies to authenticated;

grant select, insert, update, delete on table public.memberships to authenticated;

grant select, insert on table public.booking_requests to authenticated;
grant update (status) on table public.booking_requests to authenticated;
grant usage, select on sequence public.booking_requests_id_seq to authenticated;

grant select on table public.booking_request_history to authenticated;

create policy companies_select_member
on public.companies
for select
to authenticated
using (id = (select company_id from private.current_membership()));

create policy memberships_select
on public.memberships
for select
to authenticated
using (
  user_id = (select auth.uid())
  or (
    company_id = (select company_id from private.current_membership())
    and (select role from private.current_membership()) = 'admin'
  )
  or (
    company_id = (select company_id from private.current_membership())
    and manager_id = (select auth.uid())
  )
);

create policy memberships_insert_admin
on public.memberships
for insert
to authenticated
with check (
  (select role from private.current_membership()) = 'admin'
  and company_id = (select company_id from private.current_membership())
  and user_id <> (select auth.uid())
);

create policy memberships_update_admin
on public.memberships
for update
to authenticated
using (
  (select role from private.current_membership()) = 'admin'
  and company_id = (select company_id from private.current_membership())
)
with check (
  (select role from private.current_membership()) = 'admin'
  and company_id = (select company_id from private.current_membership())
);

create policy memberships_delete_admin
on public.memberships
for delete
to authenticated
using (
  (select role from private.current_membership()) = 'admin'
  and company_id = (select company_id from private.current_membership())
);

create policy booking_requests_select
on public.booking_requests
for select
to authenticated
using (
  company_id = (select company_id from private.current_membership())
  and (
    (select role from private.current_membership()) = 'admin'
    or author_id = (select auth.uid())
    or (
      (select role from private.current_membership()) = 'manager'
      and exists (
        select 1
        from public.memberships m
        where m.user_id = author_id
          and m.company_id = booking_requests.company_id
          and m.manager_id = (select auth.uid())
          and m.role = 'collaborateur'
      )
    )
  )
);

create policy booking_requests_insert_author
on public.booking_requests
for insert
to authenticated
with check (
  author_id = (select auth.uid())
  and status = 'pending'
  and company_id = (select company_id from private.current_membership())
  and (select role from private.current_membership()) in ('manager', 'collaborateur')
);

create policy booking_requests_update_decision
on public.booking_requests
for update
to authenticated
using (
  status = 'pending'
  and author_id <> (select auth.uid())
  and company_id = (select company_id from private.current_membership())
  and (
    (
      (select role from private.current_membership()) = 'admin'
      and exists (
        select 1
        from public.memberships m
        where m.user_id = author_id
          and m.company_id = booking_requests.company_id
          and m.role = 'manager'
      )
    )
    or (
      (select role from private.current_membership()) = 'manager'
      and exists (
        select 1
        from public.memberships m
        where m.user_id = author_id
          and m.company_id = booking_requests.company_id
          and m.manager_id = (select auth.uid())
          and m.role = 'collaborateur'
      )
    )
  )
)
with check (
  status in ('approved', 'refused')
  and author_id <> (select auth.uid())
  and company_id = (select company_id from private.current_membership())
  and (
    (
      (select role from private.current_membership()) = 'admin'
      and exists (
        select 1
        from public.memberships m
        where m.user_id = author_id
          and m.company_id = booking_requests.company_id
          and m.role = 'manager'
      )
    )
    or (
      (select role from private.current_membership()) = 'manager'
      and exists (
        select 1
        from public.memberships m
        where m.user_id = author_id
          and m.company_id = booking_requests.company_id
          and m.manager_id = (select auth.uid())
          and m.role = 'collaborateur'
      )
    )
  )
);

create policy booking_request_history_select
on public.booking_request_history
for select
to authenticated
using (
  exists (
    select 1
    from public.booking_requests r
    where r.id = request_id
  )
);
