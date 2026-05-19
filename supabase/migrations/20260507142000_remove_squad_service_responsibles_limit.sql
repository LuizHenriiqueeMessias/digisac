-- Allow any number of official client responsibles per squad.
-- The product can still highlight the selected people, but development/admin
-- workflows should not be blocked by the old pair-only rule.

drop trigger if exists trg_max_squad_service_responsibles
  on public.squad_service_responsibles;

drop function if exists public.enforce_max_squad_service_responsibles();
