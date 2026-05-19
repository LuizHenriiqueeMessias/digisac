create table if not exists public.audit_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_email text,
  actor_name text,
  actor_role text,
  action text not null,
  entity_type text not null,
  entity_id text,
  conversation_id uuid references public.conversations(id) on delete set null,
  squad_id uuid references public.squads(id) on delete set null,
  target_user_id uuid references auth.users(id) on delete set null,
  status text not null default 'success' check (status in ('success', 'failure')),
  request_path text,
  request_method text,
  ip_address text,
  user_agent text,
  metadata jsonb not null default '{}'::jsonb
);

alter table public.audit_events enable row level security;

create index if not exists idx_audit_events_created_at
  on public.audit_events(created_at desc);

create index if not exists idx_audit_events_action
  on public.audit_events(action);

create index if not exists idx_audit_events_entity
  on public.audit_events(entity_type, entity_id);

create index if not exists idx_audit_events_conversation_id
  on public.audit_events(conversation_id);

create index if not exists idx_audit_events_squad_id
  on public.audit_events(squad_id);

create index if not exists idx_audit_events_target_user_id
  on public.audit_events(target_user_id);

drop policy if exists "admins_supervisors_read_audit_events" on public.audit_events;
create policy "admins_supervisors_read_audit_events"
on public.audit_events for select
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid())
      and role in ('admin', 'supervisor')
  )
);
