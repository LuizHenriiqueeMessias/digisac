-- Allow one customer conversation to be owned by multiple attendants.
-- conversations.assigned_user_id remains as a compatibility/primary assignee
-- used by older queries and realtime invalidation.

create table if not exists public.conversation_assignees (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  assigned_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

alter table public.conversation_assignees enable row level security;

create index if not exists idx_conversation_assignees_user_id
  on public.conversation_assignees(user_id, created_at desc);

create index if not exists idx_conversation_assignees_conversation_id
  on public.conversation_assignees(conversation_id, created_at);

insert into public.conversation_assignees (conversation_id, user_id, assigned_by, created_at)
select id, assigned_user_id, assigned_user_id, now()
from public.conversations
where assigned_user_id is not null
on conflict (conversation_id, user_id) do nothing;

drop policy if exists "members_read_conversation_assignees"
  on public.conversation_assignees;

create policy "members_read_conversation_assignees"
on public.conversation_assignees for select
using (
  exists (
    select 1
    from public.conversations
    where conversations.id = conversation_assignees.conversation_id
      and conversations.squad_id in (
        select squad_id
        from public.squad_members
        where user_id = auth.uid()
      )
  )
);

drop policy if exists "admins_read_all_conversation_assignees"
  on public.conversation_assignees;

create policy "admins_read_all_conversation_assignees"
on public.conversation_assignees for select
using (
  exists (
    select 1
    from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role = 'admin'
  )
);

drop policy if exists "members_insert_conversation_assignees"
  on public.conversation_assignees;

create policy "members_insert_conversation_assignees"
on public.conversation_assignees for insert
with check (
  exists (
    select 1
    from public.conversations
    where conversations.id = conversation_assignees.conversation_id
      and conversations.squad_id in (
        select squad_id
        from public.squad_members
        where user_id = auth.uid()
      )
  )
  and exists (
    select 1
    from public.squad_members conversation_member
    join public.conversations
      on conversations.id = conversation_assignees.conversation_id
    where conversation_member.squad_id = conversations.squad_id
      and conversation_member.user_id = conversation_assignees.user_id
  )
);

drop policy if exists "members_delete_conversation_assignees"
  on public.conversation_assignees;

create policy "members_delete_conversation_assignees"
on public.conversation_assignees for delete
using (
  exists (
    select 1
    from public.conversations
    where conversations.id = conversation_assignees.conversation_id
      and conversations.squad_id in (
        select squad_id
        from public.squad_members
        where user_id = auth.uid()
      )
  )
);
