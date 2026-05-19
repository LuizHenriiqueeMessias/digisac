-- Adds ADSCALE as a separate support number/account.
-- This mirrors the TikTok account split while keeping existing Elevax data unchanged.

insert into public.squads (name)
select 'ADSCALE'
where not exists (
  select 1 from public.squads where lower(name) = 'adscale'
);

insert into public.support_accounts (id, slug, name, channel, default_squad_id, is_default, is_active)
select
  '00000000-0000-0000-0000-000000000003',
  'adscale',
  'ADSCALE',
  'whatsapp',
  s.id,
  false,
  true
from public.squads s
where lower(s.name) = 'adscale'
order by s.created_at asc
limit 1
on conflict (slug) do update
set
  name = excluded.name,
  channel = excluded.channel,
  default_squad_id = coalesce(public.support_accounts.default_squad_id, excluded.default_squad_id),
  is_default = excluded.is_default,
  is_active = excluded.is_active,
  updated_at = now();
