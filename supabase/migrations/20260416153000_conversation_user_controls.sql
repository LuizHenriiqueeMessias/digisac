-- Conversation controls used by the inbox action menu.
-- Pin/mute are personal preferences; assigned_user_id is the team-visible owner tag.

alter table public.conversations
  add column if not exists assigned_user_id uuid references public.profiles(user_id) on delete set null;

create index if not exists idx_conversations_assigned_user_id
  on public.conversations(assigned_user_id);

create table if not exists public.conversation_user_preferences (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  is_pinned boolean not null default false,
  is_muted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

alter table public.conversation_user_preferences enable row level security;

create index if not exists idx_conversation_user_preferences_user_pinned
  on public.conversation_user_preferences(user_id, is_pinned, updated_at desc);

drop policy if exists "users_read_own_conversation_preferences"
  on public.conversation_user_preferences;

create policy "users_read_own_conversation_preferences"
on public.conversation_user_preferences for select
using (user_id = auth.uid());

drop policy if exists "users_insert_own_conversation_preferences"
  on public.conversation_user_preferences;

create policy "users_insert_own_conversation_preferences"
on public.conversation_user_preferences for insert
with check (user_id = auth.uid());

drop policy if exists "users_update_own_conversation_preferences"
  on public.conversation_user_preferences;

create policy "users_update_own_conversation_preferences"
on public.conversation_user_preferences for update
using (user_id = auth.uid())
with check (user_id = auth.uid());

drop policy if exists "admins_read_all_conversation_preferences"
  on public.conversation_user_preferences;

create policy "admins_read_all_conversation_preferences"
on public.conversation_user_preferences for select
using (
  exists (
    select 1 from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role = 'admin'
  )
);
