-- Operational hardening:
-- 1) store silent Z-API reconciliation runs/findings;
-- 2) make client ownership tags impossible to assign outside the conversation squad;
-- 3) keep legacy conversations.assigned_user_id synchronized with multi-tags.

create table if not exists public.zapi_reconciliation_runs (
  id uuid primary key default gen_random_uuid(),
  support_account_id uuid references public.support_accounts(id) on delete set null,
  support_account_slug text not null,
  status text not null default 'running' check (status in ('running', 'completed', 'failed')),
  queue_seen integer not null default 0,
  queue_processed integer not null default 0,
  queue_skipped integer not null default 0,
  queue_failed integer not null default 0,
  chats_seen integer not null default 0,
  findings_count integer not null default 0,
  last_error text,
  metadata jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

alter table public.zapi_reconciliation_runs enable row level security;

create index if not exists idx_zapi_reconciliation_runs_account_started
  on public.zapi_reconciliation_runs(support_account_id, started_at desc);

create index if not exists idx_zapi_reconciliation_runs_status_started
  on public.zapi_reconciliation_runs(status, started_at desc);

create table if not exists public.zapi_reconciliation_findings (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.zapi_reconciliation_runs(id) on delete cascade,
  support_account_id uuid references public.support_accounts(id) on delete set null,
  support_account_slug text not null,
  finding_type text not null check (
    finding_type in (
      'queue_processed',
      'queue_skipped',
      'queue_failed',
      'chat_missing_contact',
      'chat_missing_conversation',
      'chat_activity_drift'
    )
  ),
  severity text not null default 'warning' check (severity in ('info', 'warning', 'critical')),
  phone text,
  external_id text,
  conversation_id uuid references public.conversations(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.zapi_reconciliation_findings enable row level security;

create index if not exists idx_zapi_reconciliation_findings_run
  on public.zapi_reconciliation_findings(run_id, created_at desc);

create index if not exists idx_zapi_reconciliation_findings_account_type
  on public.zapi_reconciliation_findings(support_account_id, finding_type, created_at desc);

create index if not exists idx_zapi_reconciliation_findings_phone
  on public.zapi_reconciliation_findings(support_account_id, phone, created_at desc)
  where phone is not null;

drop policy if exists "admins_read_zapi_reconciliation_runs"
  on public.zapi_reconciliation_runs;

create policy "admins_read_zapi_reconciliation_runs"
on public.zapi_reconciliation_runs for select
using (
  exists (
    select 1 from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role = 'admin'
  )
);

drop policy if exists "admins_read_zapi_reconciliation_findings"
  on public.zapi_reconciliation_findings;

create policy "admins_read_zapi_reconciliation_findings"
on public.zapi_reconciliation_findings for select
using (
  exists (
    select 1 from public.profiles
    where profiles.user_id = auth.uid()
      and profiles.role = 'admin'
  )
);

create or replace function public.validate_conversation_assignee_squad()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  target_squad_id uuid;
begin
  select conversations.squad_id
    into target_squad_id
  from public.conversations
  where conversations.id = new.conversation_id;

  if target_squad_id is null then
    raise exception 'conversation % not found for assignee validation', new.conversation_id
      using errcode = '23503';
  end if;

  if not exists (
    select 1
    from public.squad_members
    where squad_members.squad_id = target_squad_id
      and squad_members.user_id = new.user_id
  ) then
    raise exception 'assignee % does not belong to conversation squad %', new.user_id, target_squad_id
      using errcode = '23514';
  end if;

  return new;
end;
$$;

-- Remove stale/wrong tags before enabling the hard guard.
delete from public.conversation_assignees as assignees
where not exists (
  select 1
  from public.conversations
  join public.squad_members
    on squad_members.squad_id = conversations.squad_id
   and squad_members.user_id = assignees.user_id
  where conversations.id = assignees.conversation_id
);

update public.conversations as conversations
set assigned_user_id = null
where conversations.assigned_user_id is not null
  and not exists (
    select 1
    from public.squad_members
    where squad_members.squad_id = conversations.squad_id
      and squad_members.user_id = conversations.assigned_user_id
  );

insert into public.conversation_assignees (conversation_id, user_id, assigned_by, created_at)
select conversations.id, conversations.assigned_user_id, conversations.assigned_user_id, now()
from public.conversations
where conversations.assigned_user_id is not null
on conflict (conversation_id, user_id) do nothing;

drop trigger if exists trg_validate_conversation_assignee_squad
  on public.conversation_assignees;

create trigger trg_validate_conversation_assignee_squad
before insert or update of conversation_id, user_id
on public.conversation_assignees
for each row
execute function public.validate_conversation_assignee_squad();

create or replace function public.sync_primary_assignee_to_conversation_tags()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.assigned_user_id is not null then
    insert into public.conversation_assignees (conversation_id, user_id, assigned_by, created_at)
    values (new.id, new.assigned_user_id, new.assigned_user_id, now())
    on conflict (conversation_id, user_id) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sync_primary_assignee_to_conversation_tags
  on public.conversations;

create trigger trg_sync_primary_assignee_to_conversation_tags
after insert or update of assigned_user_id
on public.conversations
for each row
when (new.assigned_user_id is not null)
execute function public.sync_primary_assignee_to_conversation_tags();

create or replace function public.repair_conversation_assignee_integrity()
returns table (
  invalid_tags_removed integer,
  invalid_primary_assignees_cleared integer,
  missing_primary_tags_added integer,
  primary_assignees_restored integer
)
language plpgsql
security definer
set search_path = public
as $$
begin
  invalid_tags_removed = 0;
  invalid_primary_assignees_cleared = 0;
  missing_primary_tags_added = 0;
  primary_assignees_restored = 0;

  with removed as (
    delete from public.conversation_assignees as assignees
    where not exists (
      select 1
      from public.conversations
      join public.squad_members
        on squad_members.squad_id = conversations.squad_id
       and squad_members.user_id = assignees.user_id
      where conversations.id = assignees.conversation_id
    )
    returning 1
  )
  select count(*)::integer into invalid_tags_removed from removed;

  with cleared as (
    update public.conversations as conversations
    set assigned_user_id = null
    where conversations.assigned_user_id is not null
      and not exists (
        select 1
        from public.squad_members
        where squad_members.squad_id = conversations.squad_id
          and squad_members.user_id = conversations.assigned_user_id
      )
    returning 1
  )
  select count(*)::integer into invalid_primary_assignees_cleared from cleared;

  with added as (
    insert into public.conversation_assignees (conversation_id, user_id, assigned_by, created_at)
    select conversations.id, conversations.assigned_user_id, conversations.assigned_user_id, now()
    from public.conversations
    where conversations.assigned_user_id is not null
    on conflict (conversation_id, user_id) do nothing
    returning 1
  )
  select count(*)::integer into missing_primary_tags_added from added;

  with first_valid_assignee as (
    select distinct on (conversation_assignees.conversation_id)
      conversation_assignees.conversation_id,
      conversation_assignees.user_id
    from public.conversation_assignees
    join public.conversations
      on conversations.id = conversation_assignees.conversation_id
    join public.squad_members
      on squad_members.squad_id = conversations.squad_id
     and squad_members.user_id = conversation_assignees.user_id
    order by conversation_assignees.conversation_id, conversation_assignees.created_at asc
  ),
  restored as (
    update public.conversations as conversations
    set assigned_user_id = first_valid_assignee.user_id
    from first_valid_assignee
    where conversations.id = first_valid_assignee.conversation_id
      and conversations.assigned_user_id is null
    returning 1
  )
  select count(*)::integer into primary_assignees_restored from restored;

  return next;
end;
$$;
