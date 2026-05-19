create table if not exists public.sla_group_followups (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  squad_id uuid not null references public.squads(id) on delete cascade,
  official_group_contact_id uuid not null references public.contacts(id) on delete cascade,
  tracked_last_inbound_at timestamptz not null,
  last_notified_at timestamptz,
  next_threshold_minutes integer not null check (next_threshold_minutes between 65 and 90),
  notification_count integer not null default 0 check (notification_count >= 0),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_sla_group_followups_one_active_per_conversation
on public.sla_group_followups (conversation_id)
where resolved_at is null;

create index if not exists idx_sla_group_followups_resolved_at
on public.sla_group_followups (resolved_at)
where resolved_at is null;

create index if not exists idx_sla_group_followups_squad_id
on public.sla_group_followups (squad_id);

alter table public.sla_group_followups enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'sla_group_followups'
      and policyname = 'squad_members_read_sla_group_followups'
  ) then
    create policy "squad_members_read_sla_group_followups"
    on public.sla_group_followups for select
    to authenticated
    using (
      conversation_id in (
        select id from public.conversations
        where squad_id in (
          select squad_id from public.squad_members
          where user_id = (select auth.uid())
        )
      )
    );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'sla_group_followups'
      and policyname = 'admins_read_all_sla_group_followups'
  ) then
    create policy "admins_read_all_sla_group_followups"
    on public.sla_group_followups for select
    to authenticated
    using (
      exists (
        select 1 from public.profiles
        where user_id = (select auth.uid()) and role = 'admin'
      )
    );
  end if;
end $$;

create or replace function public.get_sla_group_followup_candidates()
returns table (
  id uuid,
  squad_id uuid,
  squad_name text,
  contact_id uuid,
  contact_name text,
  contact_phone text,
  last_inbound_at timestamptz
)
language sql
stable
security definer
as $$
  select
    c.id,
    c.squad_id,
    s.name as squad_name,
    ct.id as contact_id,
    ct.name as contact_name,
    ct.phone as contact_phone,
    c.last_inbound_at
  from public.conversations c
  join public.contacts ct on ct.id = c.contact_id
  join public.squads s on s.id = c.squad_id
  where c.status = 'open'
    and c.last_inbound_at is not null
    and (c.last_outbound_at is null or c.last_inbound_at > c.last_outbound_at)
    and (ct.phone like '%-group' or ct.phone like '%@g.us');
$$;

grant execute on function public.get_sla_group_followup_candidates() to authenticated;
