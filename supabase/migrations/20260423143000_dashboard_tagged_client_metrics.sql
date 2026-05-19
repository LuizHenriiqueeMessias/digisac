-- Keep dashboard metrics aligned with squad tags/responsibles.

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
    count(distinct c.contact_id) filter (where m.direction = 'inbound')::integer as customer_responses
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where c.squad_id = any(coalesce(p_squad_ids, array[]::uuid[]))
    and m.created_at >= p_period_start
    and m.direction in ('inbound', 'outbound')
  group by c.squad_id
  order by c.squad_id;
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
    count(distinct m.conversation_id) filter (where m.direction = 'inbound')::integer as customer_responses,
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

create or replace function public.dashboard_squad_assignment_counts(
  p_squad_ids uuid[]
)
returns table (
  squad_id uuid,
  tagged_open_conversations integer,
  untagged_open_conversations integer
)
language sql
stable
security invoker
set search_path = public
as $$
  with open_conversations as (
    select c.id, c.squad_id
    from public.conversations c
    where c.status = 'open'
      and c.squad_id = any(coalesce(p_squad_ids, array[]::uuid[]))
  ),
  tagged_conversations as (
    select distinct ca.conversation_id
    from public.conversation_assignees ca
    join open_conversations oc on oc.id = ca.conversation_id
  )
  select
    oc.squad_id,
    count(*) filter (where tc.conversation_id is not null)::integer as tagged_open_conversations,
    count(*) filter (where tc.conversation_id is null)::integer as untagged_open_conversations
  from open_conversations oc
  left join tagged_conversations tc on tc.conversation_id = oc.id
  group by oc.squad_id
  order by oc.squad_id;
$$;

grant execute on function public.dashboard_squad_message_counts(uuid[], timestamptz) to authenticated;
grant execute on function public.dashboard_responsible_message_counts(uuid[], timestamptz) to authenticated;
grant execute on function public.dashboard_squad_assignment_counts(uuid[]) to authenticated;
