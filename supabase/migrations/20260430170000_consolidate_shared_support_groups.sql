-- Consolidate shared WhatsApp groups that must be visible from every support
-- account. "Todo Mundo" groups are global operational groups, so they should
-- not be split into one contact/conversation scope per support account.
--
-- This keeps history intact:
-- - contacts are not deleted;
-- - one canonical contact per group phone is assigned to the default account;
-- - open conversations are preserved per squad when possible;
-- - duplicate open conversations for the same canonical contact+squad are closed.

do $$
declare
  v_default_account_id uuid := '00000000-0000-0000-0000-000000000001';
  v_default_squad_id uuid;
begin
  select support_accounts.default_squad_id
    into v_default_squad_id
  from public.support_accounts
  where support_accounts.id = v_default_account_id;

  create temporary table tmp_shared_group_contacts on commit drop as
  select
    contacts.id,
    case
      when contacts.phone ~* '@g\.us$' then regexp_replace(contacts.phone, '@g\.us$', '-group', 'i')
      else contacts.phone
    end as group_phone,
    contacts.name,
    contacts.phone,
    contacts.support_account_id,
    contacts.default_squad_id,
    count(messages.id) as message_count
  from public.contacts as contacts
  left join public.conversations as conversations
    on conversations.contact_id = contacts.id
  left join public.messages as messages
    on messages.conversation_id = conversations.id
  where (contacts.phone like '%-group' or contacts.phone like '%@g.us')
    and lower(coalesce(contacts.name, '')) like '%todo mundo%'
  group by
    contacts.id,
    contacts.phone,
    contacts.name,
    contacts.support_account_id,
    contacts.default_squad_id;

  create temporary table tmp_shared_group_canonical on commit drop as
  select distinct on (group_phone)
    group_phone,
    id as canonical_contact_id
  from tmp_shared_group_contacts
  order by
    group_phone,
    case when support_account_id = v_default_account_id then 0 else 1 end,
    message_count desc,
    id;

  create temporary table tmp_shared_group_conversations on commit drop as
  select
    conversations.id as conversation_id,
    canonical.group_phone,
    canonical.canonical_contact_id,
    conversations.squad_id,
    conversations.status = 'open'
      and row_number() over (
        partition by canonical.group_phone, conversations.squad_id
        order by
          case when conversations.status = 'open' then 0 else 1 end,
          conversations.updated_at desc nulls last,
          conversations.id
      ) = 1 as keep_open
  from public.conversations as conversations
  join tmp_shared_group_contacts as candidate
    on candidate.id = conversations.contact_id
  join tmp_shared_group_canonical as canonical
    on canonical.group_phone = candidate.group_phone;

  update public.conversations as conversations
     set status = 'closed',
         unread_count = 0
  from tmp_shared_group_conversations as moving
  where conversations.id = moving.conversation_id
    and conversations.status = 'open'
    and moving.keep_open = false;

  update public.contacts as contacts
     set support_account_id = v_default_account_id,
         default_squad_id = coalesce(contacts.default_squad_id, v_default_squad_id)
  from tmp_shared_group_canonical as canonical
  where contacts.id = canonical.canonical_contact_id
    and (
      contacts.support_account_id is distinct from v_default_account_id
      or (contacts.default_squad_id is null and v_default_squad_id is not null)
    );

  update public.conversations as conversations
     set contact_id = moving.canonical_contact_id,
         support_account_id = v_default_account_id
  from tmp_shared_group_conversations as moving
  where conversations.id = moving.conversation_id
    and (
      conversations.contact_id is distinct from moving.canonical_contact_id
      or conversations.support_account_id is distinct from v_default_account_id
    );

  insert into public.group_squad_links (contact_id, squad_id)
  select distinct canonical.canonical_contact_id, candidate.default_squad_id
  from tmp_shared_group_contacts as candidate
  join tmp_shared_group_canonical as canonical
    on canonical.group_phone = candidate.group_phone
  where candidate.default_squad_id is not null
  on conflict (contact_id, squad_id) do nothing;

  insert into public.group_squad_links (contact_id, squad_id)
  select distinct moving.canonical_contact_id, moving.squad_id
  from tmp_shared_group_conversations as moving
  where moving.squad_id is not null
  on conflict (contact_id, squad_id) do nothing;

  insert into public.group_squad_links (contact_id, squad_id)
  select distinct canonical.canonical_contact_id, links.squad_id
  from public.group_squad_links as links
  join tmp_shared_group_contacts as candidate
    on candidate.id = links.contact_id
  join tmp_shared_group_canonical as canonical
    on canonical.group_phone = candidate.group_phone
  where links.squad_id is not null
  on conflict (contact_id, squad_id) do nothing;

  with eligible_messages as (
    select
      messages.id,
      row_number() over (
        partition by messages.external_id
        order by messages.created_at desc nulls last, messages.id
      ) as external_rank
    from public.messages as messages
    join tmp_shared_group_conversations as moving
      on moving.conversation_id = messages.conversation_id
    where messages.support_account_id is distinct from v_default_account_id
      and (
        messages.external_id is null
        or not exists (
          select 1
          from public.messages as existing
          where existing.support_account_id = v_default_account_id
            and existing.external_id = messages.external_id
            and existing.id <> messages.id
        )
      )
  )
  update public.messages as messages
     set support_account_id = v_default_account_id
  from eligible_messages
  where messages.id = eligible_messages.id
    and (
      messages.external_id is null
      or eligible_messages.external_rank = 1
    );
end $$;
