-- ============================================================
-- Migration: 20260325000002_create_rls_policies.sql
-- Phase 1: Database Foundation — RLS policies for all 8 tables
-- ============================================================
-- Performance pattern: (select auth.uid()) caches the call per statement
-- Membership direction: squad_id IN (SELECT squad_id FROM squad_members WHERE user_id = ...)
-- Role source: public.profiles table, never JWT metadata
-- ============================================================

-- ============================================================
-- TABLE: profiles
-- ============================================================

-- Users can read their own profile
create policy "users_read_own_profile"
on public.profiles for select
to authenticated
using (user_id = (select auth.uid()));

-- Admins can read all profiles (for user management UI)
create policy "admins_read_all_profiles"
on public.profiles for select
to authenticated
using (
  exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.role = 'admin'
  )
);

-- Users can update their own profile (name changes)
create policy "users_update_own_profile"
on public.profiles for update
to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

-- Admins can insert profiles (user provisioning — Phase 2)
create policy "admins_insert_profiles"
on public.profiles for insert
to authenticated
with check (
  exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.role = 'admin'
  )
);

-- ============================================================
-- TABLE: squads
-- ============================================================

-- All authenticated users can read squads (needed for squad selector UI)
create policy "authenticated_read_squads"
on public.squads for select
to authenticated
using (true);

-- Only admins can create squads
create policy "admins_insert_squads"
on public.squads for insert
to authenticated
with check (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

-- Only admins can update squads
create policy "admins_update_squads"
on public.squads for update
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
)
with check (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

-- Only admins can delete squads
create policy "admins_delete_squads"
on public.squads for delete
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

-- ============================================================
-- TABLE: squad_members
-- ============================================================

-- Users can see members of squads they belong to
create policy "members_read_own_squad_members"
on public.squad_members for select
to authenticated
using (
  squad_id in (
    select squad_id from public.squad_members
    where user_id = (select auth.uid())
  )
);

-- Admins can read all squad memberships
create policy "admins_read_all_squad_members"
on public.squad_members for select
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

-- Only admins can add/remove squad members
create policy "admins_insert_squad_members"
on public.squad_members for insert
to authenticated
with check (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

create policy "admins_delete_squad_members"
on public.squad_members for delete
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

-- ============================================================
-- TABLE: contacts
-- ============================================================

-- Squad members can see contacts (for inbox contact display)
-- Admins and leaders: all contacts; agents: contacts from their squads via conversations
create policy "authenticated_read_contacts"
on public.contacts for select
to authenticated
using (true);

-- Leaders and admins can create contacts
create policy "leaders_admins_insert_contacts"
on public.contacts for insert
to authenticated
with check (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role in ('admin', 'leader')
  )
);

-- Leaders and admins can update contacts
create policy "leaders_admins_update_contacts"
on public.contacts for update
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role in ('admin', 'leader')
  )
)
with check (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role in ('admin', 'leader')
  )
);

-- Leaders and admins can delete contacts
create policy "leaders_admins_delete_contacts"
on public.contacts for delete
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role in ('admin', 'leader')
  )
);

-- ============================================================
-- TABLE: conversations  (primary visibility enforcement — CONV-06)
-- ============================================================

-- Agents: see only conversations from squads they are a member of
-- CORRECT direction: squad_id IN (subquery for user's squads) — evaluated once per statement
create policy "agents_see_own_squad_conversations"
on public.conversations for select
to authenticated
using (
  squad_id in (
    select squad_id from public.squad_members
    where user_id = (select auth.uid())
  )
);

-- Admins: see all conversations across all squads
create policy "admins_see_all_conversations"
on public.conversations for select
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

-- Squad members can insert conversations into their squads
create policy "squad_members_insert_conversations"
on public.conversations for insert
to authenticated
with check (
  squad_id in (
    select squad_id from public.squad_members
    where user_id = (select auth.uid())
  )
);

-- Squad members can update conversations in their squads (status changes, close)
create policy "squad_members_update_conversations"
on public.conversations for update
to authenticated
using (
  squad_id in (
    select squad_id from public.squad_members
    where user_id = (select auth.uid())
  )
)
with check (
  squad_id in (
    select squad_id from public.squad_members
    where user_id = (select auth.uid())
  )
);

-- ============================================================
-- TABLE: messages
-- ============================================================

-- Users can read messages from conversations in their squads
create policy "squad_members_read_messages"
on public.messages for select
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

-- Admins can read all messages
create policy "admins_read_all_messages"
on public.messages for select
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

-- Squad members can insert messages into conversations they have access to
create policy "squad_members_insert_messages"
on public.messages for insert
to authenticated
with check (
  conversation_id in (
    select id from public.conversations
    where squad_id in (
      select squad_id from public.squad_members
      where user_id = (select auth.uid())
    )
  )
);

-- ============================================================
-- TABLE: sla_alerts
-- ============================================================

-- Squad members can read SLA alerts for their conversations
create policy "squad_members_read_sla_alerts"
on public.sla_alerts for select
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

-- Admins can read all SLA alerts
create policy "admins_read_all_sla_alerts"
on public.sla_alerts for select
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

-- ============================================================
-- TABLE: system_health
-- ============================================================

-- All authenticated users can read system health (for connection status banner)
create policy "authenticated_read_system_health"
on public.system_health for select
to authenticated
using (true);
