-- Track WhatsApp message deletions (revoke / delete-for-everyone) so the inbox
-- can show that a message was removed instead of silently keeping the old text.
alter table public.messages
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by text,
  add column if not exists deleted_scope text;

comment on column public.messages.deleted_at is 'When the message was deleted on WhatsApp (revoke). NULL = not deleted.';
comment on column public.messages.deleted_by is 'Display name / phone of who deleted the message, when known.';
comment on column public.messages.deleted_scope is 'everyone | me — scope of the WhatsApp deletion, when known.';
