-- Custom access token hook: injects profiles.role as user_role into JWT claims
-- Registered in Supabase Dashboard > Authentication > Hooks > custom_access_token

create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
as $$
declare
  claims   jsonb;
  user_role text;
begin
  select role
    into user_role
    from public.profiles
   where user_id = (event->>'user_id')::uuid;

  claims := event->'claims';
  claims := jsonb_set(claims, '{user_role}', to_jsonb(user_role));
  event := jsonb_set(event, '{claims}', claims);
  return event;
end;
$$;

-- Grant auth system access to profiles; deny direct user access to the hook
grant execute on function public.custom_access_token_hook to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook from authenticated, anon, public;
grant select on table public.profiles to supabase_auth_admin;
