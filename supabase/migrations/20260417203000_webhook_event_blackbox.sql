-- Durable webhook inbox: every Z-API event is stored before processing so
-- failures can be retried without losing the original payload.

create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  event_type text not null check (event_type in ('message', 'status')),
  support_account_id uuid references public.support_accounts(id) on delete set null,
  support_account_slug text,
  external_id text,
  instance_id text,
  phone text,
  payload jsonb not null default '{}'::jsonb,
  request_headers jsonb not null default '{}'::jsonb,
  status text not null default 'received' check (
    status in ('received', 'processing', 'processed', 'skipped', 'failed', 'dead')
  ),
  attempts integer not null default 0,
  max_attempts integer not null default 6,
  last_error text,
  next_attempt_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.webhook_events enable row level security;

create index if not exists idx_webhook_events_status_retry
  on public.webhook_events(status, next_attempt_at, created_at)
  where status in ('received', 'failed', 'processing');

create index if not exists idx_webhook_events_external_id
  on public.webhook_events(event_type, support_account_id, external_id)
  where external_id is not null;

create index if not exists idx_webhook_events_created_at
  on public.webhook_events(created_at desc);

create or replace function public.touch_webhook_events_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_webhook_events_touch_updated_at
  on public.webhook_events;

create trigger trg_webhook_events_touch_updated_at
before update
on public.webhook_events
for each row
execute function public.touch_webhook_events_updated_at();

create or replace function public.claim_webhook_event(target_event_id uuid)
returns setof public.webhook_events
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  update public.webhook_events as events
  set
    status = 'processing',
    attempts = events.attempts + 1,
    last_attempt_at = now(),
    last_error = null,
    next_attempt_at = now()
  where events.id = target_event_id
    and (
      events.status in ('received', 'failed')
      or (
        events.status = 'processing'
        and events.last_attempt_at < now() - interval '5 minutes'
      )
    )
    and events.attempts < events.max_attempts
  returning events.*;
end;
$$;

create or replace function public.claim_retryable_webhook_events(batch_limit integer default 25)
returns setof public.webhook_events
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with candidates as (
    select events.id
    from public.webhook_events as events
    where (
        events.status in ('received', 'failed')
        or (
          events.status = 'processing'
          and events.last_attempt_at < now() - interval '5 minutes'
        )
      )
      and events.attempts < events.max_attempts
      and (
        events.next_attempt_at <= now()
        or events.status = 'processing'
      )
    order by events.created_at asc
    limit greatest(1, least(coalesce(batch_limit, 25), 100))
    for update skip locked
  )
  update public.webhook_events as events
  set
    status = 'processing',
    attempts = events.attempts + 1,
    last_attempt_at = now(),
    last_error = null,
    next_attempt_at = now()
  from candidates
  where events.id = candidates.id
  returning events.*;
end;
$$;
