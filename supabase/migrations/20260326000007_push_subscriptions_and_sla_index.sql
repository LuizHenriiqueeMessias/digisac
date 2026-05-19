-- ============================================================
-- Migration: 20260326000007_push_subscriptions_and_sla_index.sql
-- Phase 7: SLA Alert System — push subscriptions + SLA safety index + RPC
-- ============================================================

-- push_subscriptions: stores browser PushSubscription JSON per user per squad
create table public.push_subscriptions (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users(id) on delete cascade,
  squad_id          uuid not null references public.squads(id) on delete cascade,
  subscription_json text not null,
  created_at        timestamptz not null default now(),
  unique (user_id, squad_id)
);
alter table public.push_subscriptions enable row level security;

-- RLS: users can only manage their own push subscriptions
create policy "users_manage_own_push_subscriptions"
on public.push_subscriptions
for all
to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

-- Index for VPS fan-out query: find all subscriptions for a squad
create index idx_push_subscriptions_squad_id on public.push_subscriptions(squad_id);

-- Partial UNIQUE index: prevent duplicate active SLA alerts for the same conversation
-- Without this, the cron could insert multiple active alerts if it runs twice before the first commits
create unique index idx_sla_alerts_one_active_per_conversation
on public.sla_alerts (conversation_id)
where resolved_at is null;

-- RPC function: returns open conversations waiting for response with no active SLA alert
-- Used by VPS SLA cron — avoids Supabase JS client cross-column comparison limitation
create or replace function public.get_sla_candidates()
returns table (
  id uuid,
  squad_id uuid,
  contact_id uuid,
  last_inbound_at timestamptz
)
language sql
stable
security definer
as $$
  select c.id, c.squad_id, c.contact_id, c.last_inbound_at
  from public.conversations c
  where c.status = 'open'
    and c.last_inbound_at is not null
    and (c.last_outbound_at is null or c.last_inbound_at > c.last_outbound_at)
    and not exists (
      select 1 from public.sla_alerts a
      where a.conversation_id = c.id
        and a.resolved_at is null
    );
$$;
