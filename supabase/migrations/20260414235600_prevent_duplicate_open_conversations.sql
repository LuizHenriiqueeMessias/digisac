-- Prevent future historical drift: only one open conversation may exist
-- for the same contact and squad at a time. Closed conversations remain
-- reusable history and are intentionally not constrained by this index.
create unique index if not exists idx_conversations_unique_open_contact_squad
  on public.conversations(contact_id, squad_id)
  where status = 'open';
