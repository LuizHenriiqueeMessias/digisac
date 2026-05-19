-- Multi-account foundation for separate support numbers (Elevax + TikTok).
-- Existing data stays attached to the default Elevax account.

create table if not exists public.support_accounts (
  id uuid primary key,
  slug text not null unique,
  name text not null,
  channel text not null default 'whatsapp' check (channel in ('whatsapp')),
  connected_phone text,
  default_squad_id uuid references public.squads(id) on delete set null,
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.support_accounts enable row level security;

insert into public.support_accounts (id, slug, name, channel, is_default, is_active)
values
  ('00000000-0000-0000-0000-000000000001', 'elevax', 'Elevax', 'whatsapp', true, true)
on conflict (slug) do update
set
  name = excluded.name,
  channel = excluded.channel,
  is_default = excluded.is_default,
  is_active = excluded.is_active,
  updated_at = now();

insert into public.squads (name)
select 'TikTok'
where not exists (
  select 1 from public.squads where lower(name) = 'tiktok'
);

insert into public.support_accounts (id, slug, name, channel, default_squad_id, is_default, is_active)
select
  '00000000-0000-0000-0000-000000000002',
  'tiktok',
  'TikTok',
  'whatsapp',
  s.id,
  false,
  true
from public.squads s
where lower(s.name) = 'tiktok'
order by s.created_at asc
limit 1
on conflict (slug) do update
set
  name = excluded.name,
  channel = excluded.channel,
  default_squad_id = coalesce(public.support_accounts.default_squad_id, excluded.default_squad_id),
  is_default = excluded.is_default,
  is_active = excluded.is_active,
  updated_at = now();

alter table public.contacts
  add column if not exists support_account_id uuid not null
  default '00000000-0000-0000-0000-000000000001'
  references public.support_accounts(id) on delete restrict;

alter table public.conversations
  add column if not exists support_account_id uuid not null
  default '00000000-0000-0000-0000-000000000001'
  references public.support_accounts(id) on delete restrict;

alter table public.messages
  add column if not exists support_account_id uuid not null
  default '00000000-0000-0000-0000-000000000001'
  references public.support_accounts(id) on delete restrict;

update public.conversations c
set support_account_id = ct.support_account_id
from public.contacts ct
where c.contact_id = ct.id
  and c.support_account_id is distinct from ct.support_account_id;

update public.messages m
set support_account_id = c.support_account_id
from public.conversations c
where m.conversation_id = c.id
  and m.support_account_id is distinct from c.support_account_id;

alter table public.contacts
  alter column support_account_id set default '00000000-0000-0000-0000-000000000001';

alter table public.conversations
  alter column support_account_id set default '00000000-0000-0000-0000-000000000001';

alter table public.messages
  alter column support_account_id set default '00000000-0000-0000-0000-000000000001';

do $$
begin
  if exists (
    select 1
    from pg_constraint
    where conname = 'contacts_phone_key'
      and conrelid = 'public.contacts'::regclass
  ) then
    alter table public.contacts drop constraint contacts_phone_key;
  end if;

  if exists (
    select 1
    from pg_constraint
    where conname = 'messages_external_id_key'
      and conrelid = 'public.messages'::regclass
  ) then
    alter table public.messages drop constraint messages_external_id_key;
  end if;
end $$;

drop index if exists public.idx_conversations_unique_open_contact_squad;

create unique index if not exists contacts_support_account_phone_key
  on public.contacts(support_account_id, phone);

create unique index if not exists messages_support_account_external_id_key
  on public.messages(support_account_id, external_id)
  where external_id is not null;

create unique index if not exists idx_conversations_unique_open_account_contact_squad
  on public.conversations(support_account_id, contact_id, squad_id)
  where status = 'open';

create index if not exists idx_contacts_support_account_id
  on public.contacts(support_account_id);

create index if not exists idx_conversations_support_account_id
  on public.conversations(support_account_id);

create index if not exists idx_messages_support_account_id
  on public.messages(support_account_id);

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'support_accounts'
      and policyname = 'authenticated_read_support_accounts'
  ) then
    create policy "authenticated_read_support_accounts"
    on public.support_accounts for select
    to authenticated
    using (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'support_accounts'
      and policyname = 'admins_manage_support_accounts'
  ) then
    create policy "admins_manage_support_accounts"
    on public.support_accounts for all
    using (
      exists (
        select 1 from public.profiles
        where profiles.user_id = auth.uid()
          and profiles.role = 'admin'
      )
    )
    with check (
      exists (
        select 1 from public.profiles
        where profiles.user_id = auth.uid()
          and profiles.role = 'admin'
      )
    );
  end if;
end $$;
