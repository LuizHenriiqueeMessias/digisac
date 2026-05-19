-- Remove the retired Zero squad without deleting conversation history.
-- Conversations and default contact ownership move to the operational triage bucket.

do $$
declare
  zero_squad_id uuid;
  triage_squad_id uuid;
begin
  select id
    into zero_squad_id
  from public.squads
  where lower(name) = 'zero'
  order by created_at asc
  limit 1;

  if zero_squad_id is null then
    return;
  end if;

  select id
    into triage_squad_id
  from public.squads
  where lower(name) = lower('TRIAGEM / SEM SQUAD')
  order by created_at asc
  limit 1;

  if triage_squad_id is null then
    insert into public.squads (name)
    values ('TRIAGEM / SEM SQUAD')
    returning id into triage_squad_id;
  end if;

  update public.contacts
  set default_squad_id = triage_squad_id,
      updated_at = now()
  where default_squad_id = zero_squad_id;

  update public.conversations
  set squad_id = triage_squad_id,
      updated_at = now()
  where squad_id = zero_squad_id;

  insert into public.group_squad_links (contact_id, squad_id)
  select distinct contact_id, triage_squad_id
  from public.group_squad_links
  where squad_id = zero_squad_id
  on conflict (contact_id, squad_id) do nothing;

  delete from public.group_squad_links
  where squad_id = zero_squad_id;

  delete from public.squad_dashboard_settings
  where squad_id = zero_squad_id;

  delete from public.squad_members
  where squad_id = zero_squad_id;

  delete from public.squads
  where id = zero_squad_id;
end $$;
