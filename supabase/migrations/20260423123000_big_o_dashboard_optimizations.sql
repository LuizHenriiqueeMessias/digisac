-- Dashboard Big O optimizations.
-- These indexes/RPCs keep heavy aggregation in Postgres while preserving RLS.

create index if not exists idx_messages_direction_status_created_conversation
  on public.messages(direction, status, created_at desc, conversation_id);

create index if not exists idx_messages_conversation_direction_created_desc
  on public.messages(conversation_id, direction, created_at desc);

create index if not exists idx_messages_support_direction_created_conversation
  on public.messages(support_account_id, direction, created_at desc, conversation_id);

create index if not exists idx_conversations_open_squad_last_inbound
  on public.conversations(squad_id, last_inbound_at asc, id)
  where status = 'open';

create index if not exists idx_conversations_open_account_squad_last_inbound
  on public.conversations(support_account_id, squad_id, last_inbound_at asc, id)
  where status = 'open';

create index if not exists idx_conversation_assignees_conversation_user
  on public.conversation_assignees(conversation_id, user_id);

create index if not exists idx_sla_alerts_unresolved_conversation
  on public.sla_alerts(conversation_id)
  where resolved_at is null;

create or replace function public.dashboard_team_member_message_volumes(
  p_squad_id uuid,
  p_period_start timestamptz
)
returns table (
  agent_name text,
  sent_messages integer,
  failed_messages integer
)
language sql
stable
security invoker
set search_path = public
as $$
  with normalized_messages as (
    select
      nullif(btrim(split_part(m.sender_name, '/', 1)), '') as agent_name,
      m.status
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
    where c.squad_id = p_squad_id
      and m.direction = 'outbound'
      and m.created_at >= p_period_start
  )
  select
    normalized_messages.agent_name,
    count(*) filter (where normalized_messages.status is distinct from 'failed')::integer as sent_messages,
    count(*) filter (where normalized_messages.status = 'failed')::integer as failed_messages
  from normalized_messages
  where normalized_messages.agent_name is not null
  group by normalized_messages.agent_name
  order by failed_messages desc, sent_messages desc, agent_name asc;
$$;

create or replace function public.dashboard_squad_message_counts(
  p_squad_ids uuid[],
  p_period_start timestamptz
)
returns table (
  squad_id uuid,
  sent_messages integer,
  failed_messages integer,
  customer_responses integer
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    c.squad_id,
    count(*) filter (
      where m.direction = 'outbound'
        and m.status is distinct from 'failed'
    )::integer as sent_messages,
    count(*) filter (
      where m.direction = 'outbound'
        and m.status = 'failed'
    )::integer as failed_messages,
    count(*) filter (where m.direction = 'inbound')::integer as customer_responses
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where c.squad_id = any(coalesce(p_squad_ids, array[]::uuid[]))
    and m.created_at >= p_period_start
    and m.direction in ('inbound', 'outbound')
  group by c.squad_id
  order by c.squad_id;
$$;

create or replace function public.dashboard_active_sla_counts(
  p_squad_ids uuid[]
)
returns table (
  squad_id uuid,
  active_sla_alerts integer
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    c.squad_id,
    count(*)::integer as active_sla_alerts
  from public.sla_alerts s
  join public.conversations c on c.id = s.conversation_id
  where c.squad_id = any(coalesce(p_squad_ids, array[]::uuid[]))
    and s.resolved_at is null
  group by c.squad_id
  order by c.squad_id;
$$;

create or replace function public.dashboard_squad_member_counts(
  p_squad_ids uuid[]
)
returns table (
  squad_id uuid,
  member_count integer
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    sm.squad_id,
    count(distinct sm.user_id)::integer as member_count
  from public.squad_members sm
  where sm.squad_id = any(coalesce(p_squad_ids, array[]::uuid[]))
  group by sm.squad_id
  order by sm.squad_id;
$$;

create or replace function public.dashboard_responsible_message_counts(
  p_conversation_ids uuid[],
  p_period_start timestamptz
)
returns table (
  conversation_id uuid,
  customer_responses integer,
  sent_messages integer,
  failed_messages integer
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    m.conversation_id,
    count(*) filter (where m.direction = 'inbound')::integer as customer_responses,
    count(*) filter (
      where m.direction = 'outbound'
        and m.status is distinct from 'failed'
    )::integer as sent_messages,
    count(*) filter (
      where m.direction = 'outbound'
        and m.status = 'failed'
    )::integer as failed_messages
  from public.messages m
  where m.conversation_id = any(coalesce(p_conversation_ids, array[]::uuid[]))
    and m.created_at >= p_period_start
    and m.direction in ('inbound', 'outbound')
  group by m.conversation_id
  order by m.conversation_id;
$$;

grant execute on function public.dashboard_team_member_message_volumes(uuid, timestamptz) to authenticated;
grant execute on function public.dashboard_squad_message_counts(uuid[], timestamptz) to authenticated;
grant execute on function public.dashboard_active_sla_counts(uuid[]) to authenticated;
grant execute on function public.dashboard_squad_member_counts(uuid[]) to authenticated;
grant execute on function public.dashboard_responsible_message_counts(uuid[], timestamptz) to authenticated;
