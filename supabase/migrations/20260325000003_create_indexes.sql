-- ============================================================
-- Migration: 20260325000003_create_indexes.sql
-- Phase 1: Database Foundation — performance indexes + Realtime publication
-- ============================================================

-- conversations: RLS squad filtering + inbox list + SLA cron queries
create index idx_conversations_squad_id on public.conversations(squad_id);
create index idx_conversations_contact_id on public.conversations(contact_id);
create index idx_conversations_last_inbound_at on public.conversations(last_inbound_at);
-- Partial index: SLA cron only queries open conversations; ignores closed rows entirely
create index idx_conversations_status on public.conversations(status) where status = 'open';

-- messages: inbox thread loading (ORDER BY created_at) + RLS via conversation_id
create index idx_messages_conversation_id on public.messages(conversation_id);
create index idx_messages_created_at on public.messages(created_at);

-- squad_members: RLS policy subquery — evaluated on every authenticated SELECT
create index idx_squad_members_user_id on public.squad_members(user_id);
create index idx_squad_members_squad_id on public.squad_members(squad_id);

-- profiles: admin role lookup in RLS policies
create index idx_profiles_user_id on public.profiles(user_id);

-- sla_alerts: inbox highlighting query (WHERE resolved_at IS NULL)
create index idx_sla_alerts_conversation_id on public.sla_alerts(conversation_id);
-- Partial index: active alerts only; ignores resolved alerts entirely
create index idx_sla_alerts_resolved_at on public.sla_alerts(resolved_at) where resolved_at is null;

-- ============================================================
-- Realtime publication: enable live subscriptions for Phase 5
-- conversations and messages are the two tables Phase 5 subscribes to
-- ============================================================
alter publication supabase_realtime add table public.conversations;
alter publication supabase_realtime add table public.messages;
