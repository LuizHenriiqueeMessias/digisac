-- Add supervisor as a first-class profile role and align policies.

alter table public.profiles
  drop constraint if exists profiles_role_check;

alter table public.profiles
  add constraint profiles_role_check
  check (role in ('admin', 'leader', 'supervisor', 'agent'));

drop policy if exists "leaders_admins_insert_contacts" on public.contacts;
create policy "leaders_admins_insert_contacts"
on public.contacts for insert
to authenticated
with check (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role in ('admin', 'leader', 'supervisor')
  )
);

drop policy if exists "leaders_admins_update_contacts" on public.contacts;
create policy "leaders_admins_update_contacts"
on public.contacts for update
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role in ('admin', 'leader', 'supervisor')
  )
)
with check (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role in ('admin', 'leader', 'supervisor')
  )
);

drop policy if exists "leaders_admins_delete_contacts" on public.contacts;
create policy "leaders_admins_delete_contacts"
on public.contacts for delete
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role in ('admin', 'leader', 'supervisor')
  )
);

drop policy if exists "agents_see_all_conversations" on public.conversations;
create policy "agents_see_all_conversations"
on public.conversations for select
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid())
      and role not in ('admin', 'leader', 'supervisor')
  )
);
