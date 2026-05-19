-- Speed up the high-traffic inbox paths without changing visibility rules.

create index if not exists idx_conversations_open_account_updated
  on public.conversations(support_account_id, updated_at desc, id)
  where status = 'open';

create index if not exists idx_conversations_open_account_squad_updated
  on public.conversations(support_account_id, squad_id, updated_at desc, id)
  where status = 'open';

create index if not exists idx_messages_support_account_created_conversation
  on public.messages(support_account_id, created_at desc, conversation_id)
  where support_account_id is not null;

create index if not exists idx_messages_conversation_created_desc
  on public.messages(conversation_id, created_at desc);

create index if not exists idx_contacts_phone_support_account
  on public.contacts(phone, support_account_id, id);

create index if not exists idx_conversation_assignees_user_conversation
  on public.conversation_assignees(user_id, conversation_id);

create index if not exists idx_conversation_user_preferences_user_conversation
  on public.conversation_user_preferences(user_id, conversation_id);
