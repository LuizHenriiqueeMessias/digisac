-- Defines the two main attendants responsible for customer support in each squad.
-- Conversation tags still decide client ownership; this table highlights the
-- official support pair the supervisor wants to monitor on the dashboard.

create table if not exists public.squad_service_responsibles (
  squad_id uuid not null references public.squads(id) on delete cascade,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  selected_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (squad_id, user_id),
  foreign key (squad_id, user_id)
    references public.squad_members(squad_id, user_id)
    on delete cascade
);

alter table public.squad_service_responsibles enable row level security;

create index if not exists idx_squad_service_responsibles_user_id
  on public.squad_service_responsibles(user_id, created_at desc);

create or replace function public.enforce_max_squad_service_responsibles()
returns trigger
language plpgsql
as $$
begin
  if (
    select count(*)
    from public.squad_service_responsibles
    where squad_id = new.squad_id
      and user_id <> new.user_id
  ) >= 2 then
    raise exception 'each squad can have at most 2 service responsibles';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_max_squad_service_responsibles
  on public.squad_service_responsibles;

create trigger trg_max_squad_service_responsibles
before insert on public.squad_service_responsibles
for each row
execute function public.enforce_max_squad_service_responsibles();

drop policy if exists "members_read_squad_service_responsibles"
  on public.squad_service_responsibles;

create policy "members_read_squad_service_responsibles"
on public.squad_service_responsibles for select
using (
  exists (
    select 1
    from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role in ('admin', 'supervisor')
  )
  or squad_id in (
    select squad_id
    from public.squad_members
    where user_id = auth.uid()
  )
);

drop policy if exists "managers_insert_squad_service_responsibles"
  on public.squad_service_responsibles;

create policy "managers_insert_squad_service_responsibles"
on public.squad_service_responsibles for insert
with check (
  exists (
    select 1
    from public.squad_members target_member
    where target_member.squad_id = squad_service_responsibles.squad_id
      and target_member.user_id = squad_service_responsibles.user_id
  )
  and (
    exists (
      select 1
      from public.profiles
      where profiles.user_id = auth.uid()
        and profiles.role in ('admin', 'supervisor')
    )
    or exists (
      select 1
      from public.squad_members manager_member
      where manager_member.squad_id = squad_service_responsibles.squad_id
        and manager_member.user_id = auth.uid()
        and manager_member.role in ('leader', 'supervisor')
    )
  )
);

drop policy if exists "managers_delete_squad_service_responsibles"
  on public.squad_service_responsibles;

create policy "managers_delete_squad_service_responsibles"
on public.squad_service_responsibles for delete
using (
  exists (
    select 1
    from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role in ('admin', 'supervisor')
  )
  or exists (
    select 1
    from public.squad_members manager_member
    where manager_member.squad_id = squad_service_responsibles.squad_id
      and manager_member.user_id = auth.uid()
      and manager_member.role in ('leader', 'supervisor')
  )
);
