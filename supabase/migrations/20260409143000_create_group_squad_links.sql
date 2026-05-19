create table if not exists public.group_squad_links (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  squad_id uuid not null references public.squads(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (contact_id, squad_id)
);

create index if not exists group_squad_links_contact_id_idx on public.group_squad_links(contact_id);
create index if not exists group_squad_links_squad_id_idx on public.group_squad_links(squad_id);

alter table public.group_squad_links enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'group_squad_links'
      and policyname = 'authenticated_read_group_squad_links'
  ) then
    create policy "authenticated_read_group_squad_links"
    on public.group_squad_links for select
    to authenticated
    using (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'group_squad_links'
      and policyname = 'admins_insert_group_squad_links'
  ) then
    create policy "admins_insert_group_squad_links"
    on public.group_squad_links for insert
    to authenticated
    with check (
      exists (
        select 1 from public.profiles
        where user_id = (select auth.uid()) and role = 'admin'
      )
    );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'group_squad_links'
      and policyname = 'admins_delete_group_squad_links'
  ) then
    create policy "admins_delete_group_squad_links"
    on public.group_squad_links for delete
    to authenticated
    using (
      exists (
        select 1 from public.profiles
        where user_id = (select auth.uid()) and role = 'admin'
      )
    );
  end if;
end $$;

insert into public.group_squad_links (contact_id, squad_id)
select id, default_squad_id
from public.contacts
where default_squad_id is not null
  and (phone like '%-group' or phone like '%@g.us')
on conflict (contact_id, squad_id) do nothing;
