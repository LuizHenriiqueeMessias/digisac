do $$
declare
  monkey_squad_id uuid;
  target_board_id uuid;
begin
  select id
    into monkey_squad_id
  from public.squads
  where lower(name) = lower('Monkey')
  limit 1;

  if monkey_squad_id is null then
    return;
  end if;

  select id
    into target_board_id
  from public.monday_interaction_responsible_boards
  where squad_id = monkey_squad_id
    and monday_board_id = '18412877090'
  limit 1;

  if target_board_id is null then
    update public.monday_interaction_responsible_boards
       set responsible_name = 'Thiago',
           monday_board_id = '18412877090',
           enabled = true,
           updated_at = now()
     where squad_id = monkey_squad_id
       and lower(responsible_name) = lower('Thiago')
       and monday_board_id = '18410901434'
     returning id into target_board_id;
  end if;

  if target_board_id is null then
    insert into public.monday_interaction_responsible_boards (
      squad_id,
      responsible_name,
      monday_board_id
    )
    values (
      monkey_squad_id,
      'Thiago',
      '18412877090'
    )
    returning id into target_board_id;
  end if;

  update public.monday_interaction_responsible_boards
     set responsible_name = 'Thiago',
         enabled = true,
         updated_at = now()
   where id = target_board_id;

  update public.monday_interaction_group_links
     set responsible_board_id = target_board_id,
         updated_at = now()
   where responsible_board_id in (
     select id
     from public.monday_interaction_responsible_boards
     where squad_id = monkey_squad_id
       and lower(responsible_name) = lower('Thiago')
       and monday_board_id = '18410901434'
   );

  delete from public.monday_interaction_responsible_boards
   where squad_id = monkey_squad_id
     and lower(responsible_name) = lower('Thiago')
     and monday_board_id = '18410901434';
end $$;
