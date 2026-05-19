create table if not exists public.squad_dashboard_settings (
  squad_id uuid primary key references public.squads(id) on delete cascade,
  target_first_response_minutes integer not null default 30 check (target_first_response_minutes between 1 and 1440),
  warning_open_per_member numeric(6, 2) not null default 8 check (warning_open_per_member >= 0),
  critical_open_per_member numeric(6, 2) not null default 14 check (critical_open_per_member >= 0),
  warning_failed_messages integer not null default 1 check (warning_failed_messages >= 0),
  critical_failed_messages integer not null default 3 check (critical_failed_messages >= 0),
  show_response_time_card boolean not null default true,
  show_open_conversations_card boolean not null default true,
  show_sla_triggered_card boolean not null default true,
  show_sla_active_card boolean not null default true,
  show_charts boolean not null default true,
  show_agent_ranking boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint squad_dashboard_settings_threshold_order check (
    warning_open_per_member <= critical_open_per_member
    and warning_failed_messages <= critical_failed_messages
  )
);

alter table public.squad_dashboard_settings enable row level security;

do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'squad_dashboard_settings'
      and policyname = 'authenticated_read_squad_dashboard_settings'
  ) then
    create policy "authenticated_read_squad_dashboard_settings"
    on public.squad_dashboard_settings for select
    using (auth.role() = 'authenticated');
  end if;
end $$;

do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'squad_dashboard_settings'
      and policyname = 'managers_insert_squad_dashboard_settings'
  ) then
    create policy "managers_insert_squad_dashboard_settings"
    on public.squad_dashboard_settings for insert
    with check (
      public.get_my_role() = 'admin'
      or exists (
        select 1
        from public.squad_members sm
        where sm.squad_id = squad_dashboard_settings.squad_id
          and sm.user_id = auth.uid()
          and sm.role = 'leader'
      )
    );
  end if;
end $$;

do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'squad_dashboard_settings'
      and policyname = 'managers_update_squad_dashboard_settings'
  ) then
    create policy "managers_update_squad_dashboard_settings"
    on public.squad_dashboard_settings for update
    using (
      public.get_my_role() = 'admin'
      or exists (
        select 1
        from public.squad_members sm
        where sm.squad_id = squad_dashboard_settings.squad_id
          and sm.user_id = auth.uid()
          and sm.role = 'leader'
      )
    )
    with check (
      public.get_my_role() = 'admin'
      or exists (
        select 1
        from public.squad_members sm
        where sm.squad_id = squad_dashboard_settings.squad_id
          and sm.user_id = auth.uid()
          and sm.role = 'leader'
      )
    );
  end if;
end $$;

insert into public.squad_dashboard_settings (squad_id)
select id
from public.squads
on conflict (squad_id) do nothing;
