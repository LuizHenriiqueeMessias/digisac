-- Durable outbound queue: every send attempt is recorded before calling Z-API,
-- so failed sends can be retried automatically by the VPS.

create table if not exists public.outbound_message_jobs (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_id uuid references public.messages(id) on delete set null,
  support_account_id uuid references public.support_accounts(id) on delete set null,
  support_account_slug text,
  squad_id uuid references public.squads(id) on delete set null,
  contact_phone text not null,
  zapi_endpoint_path text not null,
  zapi_payload jsonb not null default '{}'::jsonb,
  message_payload jsonb not null default '{}'::jsonb,
  broadcast_payload jsonb not null default '{}'::jsonb,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_email text,
  actor_name text,
  actor_role text,
  status text not null default 'queued' check (
    status in ('queued', 'processing', 'sent', 'failed', 'dead', 'skipped')
  ),
  attempts integer not null default 0,
  max_attempts integer not null default 6,
  last_error text,
  last_http_status integer,
  response_body jsonb,
  external_id text,
  next_attempt_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.outbound_message_jobs enable row level security;

create index if not exists idx_outbound_message_jobs_retry
  on public.outbound_message_jobs(status, next_attempt_at, created_at)
  where status in ('queued', 'failed', 'processing');

create index if not exists idx_outbound_message_jobs_conversation
  on public.outbound_message_jobs(conversation_id, created_at desc);

create index if not exists idx_outbound_message_jobs_message
  on public.outbound_message_jobs(message_id)
  where message_id is not null;

create or replace function public.touch_outbound_message_jobs_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_outbound_message_jobs_touch_updated_at
  on public.outbound_message_jobs;

create trigger trg_outbound_message_jobs_touch_updated_at
before update
on public.outbound_message_jobs
for each row
execute function public.touch_outbound_message_jobs_updated_at();

create or replace function public.claim_outbound_message_job(target_job_id uuid)
returns setof public.outbound_message_jobs
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  update public.outbound_message_jobs as jobs
  set
    status = 'processing',
    attempts = jobs.attempts + 1,
    last_attempt_at = now(),
    last_error = null,
    next_attempt_at = now()
  where jobs.id = target_job_id
    and (
      jobs.status in ('queued', 'failed')
      or (
        jobs.status = 'processing'
        and jobs.last_attempt_at < now() - interval '5 minutes'
      )
    )
    and jobs.attempts < jobs.max_attempts
  returning jobs.*;
end;
$$;

create or replace function public.claim_retryable_outbound_message_jobs(batch_limit integer default 25)
returns setof public.outbound_message_jobs
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with candidates as (
    select jobs.id
    from public.outbound_message_jobs as jobs
    where (
        jobs.status in ('queued', 'failed')
        or (
          jobs.status = 'processing'
          and jobs.last_attempt_at < now() - interval '5 minutes'
        )
      )
      and jobs.attempts < jobs.max_attempts
      and (
        jobs.next_attempt_at <= now()
        or jobs.status = 'processing'
      )
    order by jobs.created_at asc
    limit greatest(1, least(coalesce(batch_limit, 25), 100))
    for update skip locked
  )
  update public.outbound_message_jobs as jobs
  set
    status = 'processing',
    attempts = jobs.attempts + 1,
    last_attempt_at = now(),
    last_error = null,
    next_attempt_at = now()
  from candidates
  where jobs.id = candidates.id
  returning jobs.*;
end;
$$;
