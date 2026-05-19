-- Migration: 20260331000010_agents_see_all_conversations.sql
-- Allow agents (atendentes) to see all conversations, not just their squad's.
-- Permissive policies are combined with OR, so this adds visibility on top of
-- the existing agents_see_own_squad_conversations policy.

DROP POLICY IF EXISTS "agents_see_all_conversations" ON public.conversations;

CREATE POLICY "agents_see_all_conversations"
ON public.conversations FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.profiles
    WHERE user_id = (SELECT auth.uid())
    AND role NOT IN ('admin', 'leader')
  )
);
