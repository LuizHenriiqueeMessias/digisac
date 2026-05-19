-- Dynamic Monday interaction routing for newly linked WhatsApp groups.
-- The static routes in the webhook remain as a fallback; these tables let the
-- Elevax UI attach a group to a responsible communication board without code edits.

create table if not exists public.monday_interaction_responsible_boards (
  id uuid primary key default gen_random_uuid(),
  squad_id uuid not null references public.squads(id) on delete cascade,
  responsible_user_id uuid references public.profiles(user_id) on delete set null,
  responsible_name text not null,
  monday_board_id text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(user_id) on delete set null,
  updated_by uuid references public.profiles(user_id) on delete set null,
  unique (squad_id, monday_board_id)
);

create table if not exists public.monday_interaction_group_links (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  squad_id uuid not null references public.squads(id) on delete cascade,
  responsible_board_id uuid not null references public.monday_interaction_responsible_boards(id) on delete cascade,
  group_name text,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(user_id) on delete set null,
  updated_by uuid references public.profiles(user_id) on delete set null,
  unique (contact_id, squad_id)
);

create index if not exists idx_monday_interaction_responsible_boards_squad
  on public.monday_interaction_responsible_boards(squad_id, enabled);

create index if not exists idx_monday_interaction_group_links_contact
  on public.monday_interaction_group_links(contact_id, enabled);

create index if not exists idx_monday_interaction_group_links_squad
  on public.monday_interaction_group_links(squad_id, enabled);

create or replace function public.touch_monday_interaction_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_touch_monday_interaction_responsible_boards
  on public.monday_interaction_responsible_boards;

create trigger trg_touch_monday_interaction_responsible_boards
before update on public.monday_interaction_responsible_boards
for each row
execute function public.touch_monday_interaction_updated_at();

drop trigger if exists trg_touch_monday_interaction_group_links
  on public.monday_interaction_group_links;

create trigger trg_touch_monday_interaction_group_links
before update on public.monday_interaction_group_links
for each row
execute function public.touch_monday_interaction_updated_at();

alter table public.monday_interaction_responsible_boards enable row level security;
alter table public.monday_interaction_group_links enable row level security;

drop policy if exists "authenticated_read_monday_interaction_responsible_boards"
  on public.monday_interaction_responsible_boards;

create policy "authenticated_read_monday_interaction_responsible_boards"
on public.monday_interaction_responsible_boards for select
to authenticated
using (true);

drop policy if exists "authenticated_read_monday_interaction_group_links"
  on public.monday_interaction_group_links;

create policy "authenticated_read_monday_interaction_group_links"
on public.monday_interaction_group_links for select
to authenticated
using (true);

drop policy if exists "managers_write_monday_interaction_responsible_boards"
  on public.monday_interaction_responsible_boards;

create policy "managers_write_monday_interaction_responsible_boards"
on public.monday_interaction_responsible_boards for all
to authenticated
using (
  exists (
    select 1
    from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role in ('admin', 'supervisor')
  )
  or exists (
    select 1
    from public.squad_members
    where squad_members.squad_id = monday_interaction_responsible_boards.squad_id
      and squad_members.user_id = auth.uid()
      and squad_members.role in ('leader', 'supervisor')
  )
)
with check (
  exists (
    select 1
    from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role in ('admin', 'supervisor')
  )
  or exists (
    select 1
    from public.squad_members
    where squad_members.squad_id = monday_interaction_responsible_boards.squad_id
      and squad_members.user_id = auth.uid()
      and squad_members.role in ('leader', 'supervisor')
  )
);

drop policy if exists "managers_write_monday_interaction_group_links"
  on public.monday_interaction_group_links;

create policy "managers_write_monday_interaction_group_links"
on public.monday_interaction_group_links for all
to authenticated
using (
  exists (
    select 1
    from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role in ('admin', 'supervisor')
  )
  or exists (
    select 1
    from public.squad_members
    where squad_members.squad_id = monday_interaction_group_links.squad_id
      and squad_members.user_id = auth.uid()
      and squad_members.role in ('leader', 'supervisor')
  )
)
with check (
  exists (
    select 1
    from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role in ('admin', 'supervisor')
  )
  or exists (
    select 1
    from public.squad_members
    where squad_members.squad_id = monday_interaction_group_links.squad_id
      and squad_members.user_id = auth.uid()
      and squad_members.role in ('leader', 'supervisor')
  )
);

insert into public.monday_interaction_responsible_boards (
  squad_id,
  responsible_name,
  monday_board_id
)
select squads.id, routes.responsible_name, routes.monday_board_id
from (
  values
    ('Black Panther', 'Jessica', '18411032791'),
    ('Black Panther', 'Maciel', '18411040891'),
    ('Sphynx', 'Vinicius', '18411055202'),
    ('Monkey', 'Bianca', '18411057214'),
    ('Crow', 'Erick', '18411063064'),
    ('Crow', 'Alexandre', '18411634305'),
    ('Jaguar', 'Rafael', '18411064407'),
    ('Jaguar', 'Gustavo', '18411087493'),
    ('Fox', 'Yuri', '18411652701')
) as routes(squad_name, responsible_name, monday_board_id)
join public.squads
  on lower(public.squads.name) = lower(routes.squad_name)
on conflict (squad_id, monday_board_id)
do update set
  responsible_name = excluded.responsible_name,
  enabled = true,
  updated_at = now();
