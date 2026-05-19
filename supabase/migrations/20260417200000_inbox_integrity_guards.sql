-- Keep inbox activity and support-account ownership correct even when messages
-- are inserted by background webhooks instead of the Next.js app.

create index if not exists idx_messages_conversation_direction_created_desc
  on public.messages(conversation_id, direction, created_at desc);

create or replace function public.set_conversation_support_account_from_contact()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  contact_support_account_id uuid;
begin
  select contacts.support_account_id
    into contact_support_account_id
  from public.contacts
  where contacts.id = new.contact_id;

  if contact_support_account_id is not null then
    new.support_account_id = contact_support_account_id;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_conversations_support_account_from_contact
  on public.conversations;

create trigger trg_conversations_support_account_from_contact
before insert or update of contact_id, support_account_id
on public.conversations
for each row
execute function public.set_conversation_support_account_from_contact();

create or replace function public.set_message_support_account_from_conversation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  conversation_support_account_id uuid;
begin
  select conversations.support_account_id
    into conversation_support_account_id
  from public.conversations
  where conversations.id = new.conversation_id;

  if conversation_support_account_id is not null then
    new.support_account_id = conversation_support_account_id;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_messages_support_account_from_conversation
  on public.messages;

create trigger trg_messages_support_account_from_conversation
before insert or update of conversation_id, support_account_id
on public.messages
for each row
execute function public.set_message_support_account_from_conversation();

create or replace function public.refresh_conversation_activity(target_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_latest_message_at timestamptz;
  v_latest_inbound_at timestamptz;
  v_latest_successful_outbound_at timestamptz;
begin
  select
    max(messages.created_at),
    max(messages.created_at) filter (
      where messages.direction = 'inbound'
    ),
    max(messages.created_at) filter (
      where messages.direction = 'outbound'
        and messages.status <> 'failed'
    )
    into v_latest_message_at, v_latest_inbound_at, v_latest_successful_outbound_at
  from public.messages
  where messages.conversation_id = target_conversation_id;

  update public.conversations as conversations
  set
    updated_at = coalesce(v_latest_message_at, conversations.created_at, conversations.updated_at, now()),
    last_inbound_at = v_latest_inbound_at,
    last_outbound_at = v_latest_successful_outbound_at
  where conversations.id = target_conversation_id
    and (
      conversations.updated_at is distinct from coalesce(v_latest_message_at, conversations.created_at, conversations.updated_at, now())
      or conversations.last_inbound_at is distinct from v_latest_inbound_at
      or conversations.last_outbound_at is distinct from v_latest_successful_outbound_at
    );
end;
$$;

create or replace function public.refresh_conversation_activity_from_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform public.refresh_conversation_activity(new.conversation_id);
    return new;
  end if;

  if tg_op = 'UPDATE' then
    perform public.refresh_conversation_activity(new.conversation_id);

    if old.conversation_id is distinct from new.conversation_id then
      perform public.refresh_conversation_activity(old.conversation_id);
    end if;

    return new;
  end if;

  if tg_op = 'DELETE' then
    perform public.refresh_conversation_activity(old.conversation_id);
    return old;
  end if;

  return null;
end;
$$;

drop trigger if exists trg_messages_refresh_conversation_activity
  on public.messages;

create trigger trg_messages_refresh_conversation_activity
after insert or update of conversation_id, created_at, direction, status or delete
on public.messages
for each row
execute function public.refresh_conversation_activity_from_message();

create or replace function public.repair_open_conversation_activity(batch_limit integer default 500)
returns table (
  scanned_conversations integer,
  activity_updates integer,
  conversation_account_updates integer,
  message_account_updates integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  target_conversation_ids uuid[];
begin
  select coalesce(array_agg(id), array[]::uuid[])
    into target_conversation_ids
  from (
    select conversations.id
    from public.conversations
    where conversations.status = 'open'
    order by conversations.updated_at desc
    limit greatest(1, least(coalesce(batch_limit, 500), 2000))
  ) as target;

  scanned_conversations = coalesce(array_length(target_conversation_ids, 1), 0);
  activity_updates = 0;
  conversation_account_updates = 0;
  message_account_updates = 0;

  if scanned_conversations = 0 then
    return next;
    return;
  end if;

  with account_updates as (
    update public.conversations as conversations
    set support_account_id = contacts.support_account_id
    from public.contacts as contacts
    where conversations.id = any(target_conversation_ids)
      and conversations.contact_id = contacts.id
      and conversations.support_account_id is distinct from contacts.support_account_id
    returning conversations.id
  )
  select count(*)::integer
    into conversation_account_updates
  from account_updates;

  with message_updates as (
    update public.messages as messages
    set support_account_id = conversations.support_account_id
    from public.conversations as conversations
    where messages.conversation_id = conversations.id
      and messages.conversation_id = any(target_conversation_ids)
      and messages.support_account_id is distinct from conversations.support_account_id
    returning messages.id
  )
  select count(*)::integer
    into message_account_updates
  from message_updates;

  with message_stats as (
    select
      messages.conversation_id,
      max(messages.created_at) as latest_message_at,
      max(messages.created_at) filter (
        where messages.direction = 'inbound'
      ) as latest_inbound_at,
      max(messages.created_at) filter (
        where messages.direction = 'outbound'
          and messages.status <> 'failed'
      ) as latest_successful_outbound_at
    from public.messages
    where messages.conversation_id = any(target_conversation_ids)
    group by messages.conversation_id
  ),
  changed as (
    update public.conversations as conversations
    set
      updated_at = coalesce(message_stats.latest_message_at, conversations.created_at, conversations.updated_at, now()),
      last_inbound_at = message_stats.latest_inbound_at,
      last_outbound_at = message_stats.latest_successful_outbound_at
    from message_stats
    where conversations.id = message_stats.conversation_id
      and (
        conversations.updated_at is distinct from coalesce(message_stats.latest_message_at, conversations.created_at, conversations.updated_at, now())
        or conversations.last_inbound_at is distinct from message_stats.latest_inbound_at
        or conversations.last_outbound_at is distinct from message_stats.latest_successful_outbound_at
      )
    returning conversations.id
  )
  select count(*)::integer
    into activity_updates
  from changed;

  return next;
end;
$$;

update public.conversations as conversations
set support_account_id = contacts.support_account_id
from public.contacts as contacts
where conversations.contact_id = contacts.id
  and conversations.support_account_id is distinct from contacts.support_account_id;

update public.messages as messages
set support_account_id = conversations.support_account_id
from public.conversations as conversations
where messages.conversation_id = conversations.id
  and messages.support_account_id is distinct from conversations.support_account_id;

with message_stats as (
  select
    messages.conversation_id,
    max(messages.created_at) as latest_message_at,
    max(messages.created_at) filter (
      where messages.direction = 'inbound'
    ) as latest_inbound_at,
    max(messages.created_at) filter (
      where messages.direction = 'outbound'
        and messages.status <> 'failed'
    ) as latest_successful_outbound_at
  from public.messages
  group by messages.conversation_id
)
update public.conversations as conversations
set
  updated_at = coalesce(message_stats.latest_message_at, conversations.created_at, conversations.updated_at, now()),
  last_inbound_at = message_stats.latest_inbound_at,
  last_outbound_at = message_stats.latest_successful_outbound_at
from message_stats
where conversations.id = message_stats.conversation_id
  and (
    conversations.updated_at is distinct from coalesce(message_stats.latest_message_at, conversations.created_at, conversations.updated_at, now())
    or conversations.last_inbound_at is distinct from message_stats.latest_inbound_at
    or conversations.last_outbound_at is distinct from message_stats.latest_successful_outbound_at
  );
