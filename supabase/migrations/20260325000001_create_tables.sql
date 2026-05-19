-- ============================================================
-- Migration: 20260325000001_create_tables.sql
-- Phase 1: Database Foundation — all tables + inline RLS enable
-- ============================================================

-- profiles: system-wide roles; user_id FK to auth.users
create table public.profiles (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null unique references auth.users(id) on delete cascade,
  full_name  text not null,
  role       text not null default 'agent' check (role in ('admin', 'leader', 'agent')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

-- squads: organizational units
create table public.squads (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.squads enable row level security;

-- squad_members: per-squad membership + per-squad role (leader/agent)
-- UNIQUE(squad_id, user_id) prevents duplicate memberships
create table public.squad_members (
  id         uuid primary key default gen_random_uuid(),
  squad_id   uuid not null references public.squads(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null default 'agent' check (role in ('leader', 'agent')),
  created_at timestamptz not null default now(),
  unique (squad_id, user_id)
);
alter table public.squad_members enable row level security;

-- contacts: customers; phone is the deduplication key for webhook matching
-- default_squad_id is the contact's home squad; conversations.squad_id is independent (CONV-01)
create table public.contacts (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  phone            text not null unique,
  default_squad_id uuid references public.squads(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table public.contacts enable row level security;

-- conversations: primary visibility axis; squad_id drives all RLS
-- last_inbound_at: SLA trigger timestamp
-- last_outbound_at: determines unanswered state for SLA cron
create table public.conversations (
  id               uuid primary key default gen_random_uuid(),
  squad_id         uuid not null references public.squads(id) on delete cascade,
  contact_id       uuid not null references public.contacts(id) on delete cascade,
  status           text not null default 'open' check (status in ('open', 'closed')),
  last_inbound_at  timestamptz,
  last_outbound_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table public.conversations enable row level security;

-- messages: immutable once written (no updated_at)
-- external_id: Z-API messageId; NULLABLE because outbound messages have no ID at insert time
-- external_id UNIQUE: idempotency guard for duplicate webhook retries
create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  external_id     text unique,
  direction       text not null check (direction in ('inbound', 'outbound')),
  body            text not null,
  sender_name     text,
  status          text not null default 'sent' check (status in ('sent', 'delivered', 'read', 'failed')),
  created_at      timestamptz not null default now()
);
alter table public.messages enable row level security;

-- sla_alerts: pre-computed by VPS cron; resolved_at NULL = active alert
create table public.sla_alerts (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  triggered_at    timestamptz not null default now(),
  resolved_at     timestamptz,
  created_at      timestamptz not null default now()
);
alter table public.sla_alerts enable row level security;

-- system_health: append-only Z-API connection status log; read ORDER BY checked_at DESC LIMIT 1
create table public.system_health (
  id         uuid primary key default gen_random_uuid(),
  service    text not null,
  status     text not null check (status in ('connected', 'disconnected', 'degraded')),
  checked_at timestamptz not null default now(),
  metadata   jsonb
);
alter table public.system_health enable row level security;
