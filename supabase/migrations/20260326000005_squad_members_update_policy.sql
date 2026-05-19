-- Phase 3: Allow admins to update squad_members (role changes for SQUD-03)
-- Pattern: matches existing admin policy style from 20260325000002_create_rls_policies.sql

create policy "admins_update_squad_members"
on public.squad_members for update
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
