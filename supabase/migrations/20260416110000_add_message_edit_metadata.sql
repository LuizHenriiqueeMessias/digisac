alter table public.messages
  add column if not exists edited_at timestamptz,
  add column if not exists edited_by uuid references auth.users(id) on delete set null,
  add column if not exists original_body text,
  add column if not exists edit_count integer not null default 0 check (edit_count >= 0);

create index if not exists idx_messages_edited_at
  on public.messages(edited_at)
  where edited_at is not null;
