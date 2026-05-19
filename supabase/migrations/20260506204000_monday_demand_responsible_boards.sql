-- Dynamic routing for the /monday demand command.
-- Keeps the legacy hard-coded routes as application fallback while allowing
-- supervisors to manage executor -> Monday board mappings from Elevax.

create table if not exists public.monday_demand_responsible_boards (
  id uuid primary key default gen_random_uuid(),
  squad_id uuid not null references public.squads(id) on delete cascade,
  person_name text not null,
  aliases text[] not null default '{}',
  monday_board_id text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(user_id) on delete set null,
  updated_by uuid references public.profiles(user_id) on delete set null,
  unique (squad_id, monday_board_id)
);

create index if not exists idx_monday_demand_responsible_boards_squad
  on public.monday_demand_responsible_boards(squad_id, enabled);

create index if not exists idx_monday_demand_responsible_boards_person
  on public.monday_demand_responsible_boards(lower(person_name));

create or replace function public.touch_monday_demand_responsible_boards_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_touch_monday_demand_responsible_boards
  on public.monday_demand_responsible_boards;

create trigger trg_touch_monday_demand_responsible_boards
before update on public.monday_demand_responsible_boards
for each row
execute function public.touch_monday_demand_responsible_boards_updated_at();

alter table public.monday_demand_responsible_boards enable row level security;

drop policy if exists "authenticated_read_monday_demand_responsible_boards"
  on public.monday_demand_responsible_boards;

create policy "authenticated_read_monday_demand_responsible_boards"
on public.monday_demand_responsible_boards for select
to authenticated
using (true);

drop policy if exists "managers_write_monday_demand_responsible_boards"
  on public.monday_demand_responsible_boards;

create policy "managers_write_monday_demand_responsible_boards"
on public.monday_demand_responsible_boards for all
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
    where squad_members.squad_id = monday_demand_responsible_boards.squad_id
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
    where squad_members.squad_id = monday_demand_responsible_boards.squad_id
      and squad_members.user_id = auth.uid()
      and squad_members.role in ('leader', 'supervisor')
  )
);

insert into public.monday_demand_responsible_boards (
  squad_id,
  person_name,
  aliases,
  monday_board_id
)
select squads.id, routes.person_name, routes.aliases, routes.monday_board_id
from (
  values
    ('Black Panther', 'Guilherme', array['guilherme']::text[], '18410892048'),
    ('Monkey', 'Joacir', array['joacir']::text[], '18410901086'),
    ('Monkey', 'Thiago', array['thiago']::text[], '18410901434'),
    ('Jaguar', 'Eduarda', array['eduarda']::text[], '18410901546'),
    ('Jaguar', 'Ezequiel', array['ezequiel']::text[], '18410901694'),
    ('Jaguar', 'Lucas Munhoz', array['lucas munhoz', 'lucas']::text[], '18410903724'),
    ('Sphynx', 'Kaio', array['kaio']::text[], '18410900880'),
    ('Crow', 'Alexandre', array['alexandre']::text[], '18410906070'),
    ('Fox', 'Lorrane', array['lorrane', 'lorane']::text[], '18411845833'),
    ('Fox', 'Murilo', array['murilo']::text[], '18411845776'),
    ('Fox', 'Vinicius', array['vinicius', 'vini']::text[], '18411845894'),
    ('Fox', 'William', array['william']::text[], '18411519953')
) as routes(squad_name, person_name, aliases, monday_board_id)
join public.squads
  on lower(public.squads.name) = lower(routes.squad_name)
on conflict (squad_id, monday_board_id)
do update set
  person_name = excluded.person_name,
  aliases = excluded.aliases,
  enabled = true,
  updated_at = now();
