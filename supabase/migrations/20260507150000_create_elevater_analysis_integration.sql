-- Stores Elevater account analysis alerts and the resolved WhatsApp group target.

create table if not exists public.elevater_client_links (
  id uuid primary key default gen_random_uuid(),
  elevater_client_id text not null,
  marketplace text,
  marketplace_key text not null default '',
  client_name text not null,
  contact_id uuid references public.contacts(id) on delete set null,
  group_phone text,
  squad_id uuid references public.squads(id) on delete set null,
  support_account_id uuid references public.support_accounts(id) on delete set null
    default '00000000-0000-0000-0000-000000000001',
  resolver text not null default 'manual'
    check (resolver in ('manual', 'auto_phone', 'auto_name', 'unmapped')),
  enabled boolean not null default true,
  last_resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (elevater_client_id, marketplace_key)
);

create index if not exists idx_elevater_client_links_contact
  on public.elevater_client_links(contact_id)
  where contact_id is not null;

create index if not exists idx_elevater_client_links_squad
  on public.elevater_client_links(squad_id, enabled);

create table if not exists public.elevater_analysis_alerts (
  id uuid primary key default gen_random_uuid(),
  event_id text not null unique,
  link_id uuid references public.elevater_client_links(id) on delete set null,
  elevater_client_id text not null,
  client_name text not null,
  marketplace text,
  marketplace_key text not null default '',
  status text not null
    check (status in ('attention', 'entering_decline', 'in_decline', 'recovered')),
  analysis_date timestamptz not null,
  reason text not null,
  resolutions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(resolutions) = 'array'),
  metrics jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metrics) = 'object'),
  raw_payload jsonb not null default '{}'::jsonb,
  contact_id uuid references public.contacts(id) on delete set null,
  squad_id uuid references public.squads(id) on delete set null,
  support_account_id uuid references public.support_accounts(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  message_id uuid references public.messages(id) on delete set null,
  zapi_message_id text,
  send_status text not null default 'pending'
    check (send_status in ('pending', 'sent', 'failed', 'unmapped')),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_elevater_analysis_alerts_client
  on public.elevater_analysis_alerts(elevater_client_id, marketplace_key, created_at desc);

create index if not exists idx_elevater_analysis_alerts_send_status
  on public.elevater_analysis_alerts(send_status, created_at desc);

create index if not exists idx_elevater_analysis_alerts_squad
  on public.elevater_analysis_alerts(squad_id, created_at desc)
  where squad_id is not null;

create or replace function public.touch_elevater_analysis_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_touch_elevater_client_links
  on public.elevater_client_links;

create trigger trg_touch_elevater_client_links
before update on public.elevater_client_links
for each row
execute function public.touch_elevater_analysis_updated_at();

drop trigger if exists trg_touch_elevater_analysis_alerts
  on public.elevater_analysis_alerts;

create trigger trg_touch_elevater_analysis_alerts
before update on public.elevater_analysis_alerts
for each row
execute function public.touch_elevater_analysis_updated_at();

alter table public.elevater_client_links enable row level security;
alter table public.elevater_analysis_alerts enable row level security;

drop policy if exists "admins_supervisors_read_elevater_client_links"
  on public.elevater_client_links;

create policy "admins_supervisors_read_elevater_client_links"
on public.elevater_client_links for select
to authenticated
using (
  exists (
    select 1
    from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role in ('admin', 'supervisor')
  )
);

drop policy if exists "admins_supervisors_write_elevater_client_links"
  on public.elevater_client_links;

create policy "admins_supervisors_write_elevater_client_links"
on public.elevater_client_links for all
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

drop policy if exists "admins_supervisors_read_elevater_analysis_alerts"
  on public.elevater_analysis_alerts;

create policy "admins_supervisors_read_elevater_analysis_alerts"
on public.elevater_analysis_alerts for select
to authenticated
using (
  exists (
    select 1
    from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role in ('admin', 'supervisor')
  )
);

drop policy if exists "admins_supervisors_write_elevater_analysis_alerts"
  on public.elevater_analysis_alerts;

create policy "admins_supervisors_write_elevater_analysis_alerts"
on public.elevater_analysis_alerts for all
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
