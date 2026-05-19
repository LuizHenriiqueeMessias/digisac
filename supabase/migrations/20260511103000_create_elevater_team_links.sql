-- Phase 31.2 (Elevax side): team-level routing for Elevater alerts.
-- The Elevater now ships teamId + teamName in the payload. Map each
-- (team_id, marketplace_key) to a WhatsApp group + squad + support account.
--
-- This complements `elevater_client_links` (client-level fallback) — the
-- endpoint tries team-level lookup first, then falls back to the legacy
-- client-level lookup if the team is not mapped.

create table if not exists public.elevater_team_links (
  id uuid primary key default gen_random_uuid(),
  team_id text not null,
  team_name text not null,
  marketplace text,
  marketplace_key text not null default '',
  contact_id uuid references public.contacts(id) on delete set null,
  group_phone text,
  squad_id uuid references public.squads(id) on delete set null,
  support_account_id uuid references public.support_accounts(id) on delete set null
    default '00000000-0000-0000-0000-000000000001',
  enabled boolean not null default true,
  last_resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(user_id) on delete set null,
  updated_by uuid references public.profiles(user_id) on delete set null,
  unique (team_id, marketplace_key)
);

create index if not exists idx_elevater_team_links_squad
  on public.elevater_team_links(squad_id, enabled);

create index if not exists idx_elevater_team_links_team_name
  on public.elevater_team_links(lower(team_name));

create index if not exists idx_elevater_team_links_contact
  on public.elevater_team_links(contact_id)
  where contact_id is not null;

-- Reuse the same touch trigger function used by elevater_client_links.
drop trigger if exists trg_touch_elevater_team_links
  on public.elevater_team_links;

create trigger trg_touch_elevater_team_links
before update on public.elevater_team_links
for each row
execute function public.touch_elevater_analysis_updated_at();

alter table public.elevater_team_links enable row level security;

drop policy if exists "admins_supervisors_read_elevater_team_links"
  on public.elevater_team_links;

create policy "admins_supervisors_read_elevater_team_links"
on public.elevater_team_links for select
to authenticated
using (
  exists (
    select 1
    from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role in ('admin', 'supervisor')
  )
);

drop policy if exists "admins_supervisors_write_elevater_team_links"
  on public.elevater_team_links;

create policy "admins_supervisors_write_elevater_team_links"
on public.elevater_team_links for all
to authenticated
using (
  exists (
    select 1
    from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role in ('admin', 'supervisor')
  )
)
with check (
  exists (
    select 1
    from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role in ('admin', 'supervisor')
  )
);

-- Track which team a given analysis alert was routed by (when team-level
-- mapping succeeded). Existing alerts keep client-level routing untouched.
alter table public.elevater_analysis_alerts
  add column if not exists team_link_id uuid
    references public.elevater_team_links(id) on delete set null,
  add column if not exists team_id text,
  add column if not exists team_name text;

create index if not exists idx_elevater_analysis_alerts_team
  on public.elevater_analysis_alerts(team_id, created_at desc)
  where team_id is not null;
