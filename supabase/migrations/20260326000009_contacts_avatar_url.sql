-- Add avatar_url to contacts for group profile pictures (sourced from Z-API senderPhoto)
alter table public.contacts add column if not exists avatar_url text;
