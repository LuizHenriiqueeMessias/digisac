-- Keep TikTok support isolated under the Fox squad.
-- This preserves message history: legacy duplicates are closed, not deleted.

update public.squads squad
set name = 'Fox'
from public.support_accounts account
where account.slug = 'tiktok'
  and account.default_squad_id = squad.id
  and lower(squad.name) = 'tiktok';

update public.conversations conversation
set squad_id = account.default_squad_id
from public.support_accounts account
where account.slug = 'tiktok'
  and account.default_squad_id is not null
  and conversation.support_account_id = account.id
  and conversation.status = 'open'
  and conversation.squad_id is distinct from account.default_squad_id;

update public.contacts contact
set default_squad_id = account.default_squad_id
from public.support_accounts account
where account.slug = 'tiktok'
  and account.default_squad_id is not null
  and contact.support_account_id = account.id
  and contact.default_squad_id is distinct from account.default_squad_id;

update public.conversations legacy_conversation
set status = 'closed',
    unread_count = 0
from public.contacts legacy_contact,
     public.squads legacy_squad,
     public.support_accounts legacy_account,
     public.support_accounts tiktok_account
where legacy_account.slug = 'elevax'
  and tiktok_account.slug = 'tiktok'
  and legacy_squad.name = 'Monkey'
  and legacy_conversation.support_account_id = legacy_account.id
  and legacy_conversation.squad_id = legacy_squad.id
  and legacy_conversation.contact_id = legacy_contact.id
  and legacy_conversation.status = 'open'
  and (
    lower(coalesce(legacy_contact.name, '')) like '%tiktok%'
    or lower(coalesce(legacy_contact.name, '')) like '%tik tok%'
    or lower(coalesce(legacy_contact.name, '')) like '% ttk %'
    or lower(coalesce(legacy_contact.name, '')) like '% tts %'
  )
  and exists (
    select 1
    from public.contacts tiktok_contact
    join public.conversations tiktok_conversation
      on tiktok_conversation.contact_id = tiktok_contact.id
     and tiktok_conversation.support_account_id = tiktok_account.id
     and tiktok_conversation.status = 'open'
    where tiktok_contact.support_account_id = tiktok_account.id
      and tiktok_contact.phone = legacy_contact.phone
  );
