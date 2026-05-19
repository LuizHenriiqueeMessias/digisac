-- Phase 5: Inbox UI + Realtime — Schema additions

-- 1. Unread count on conversations (INBX-03)
--    VPS increments on each inbound message insert.
--    Inbox resets to 0 when agent opens the conversation.
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS unread_count INT NOT NULL DEFAULT 0;

-- 2. Full-text search on messages (INBX-06)
--    Generated tsvector column — Postgres keeps it in sync automatically.
--    Using 'portuguese' dictionary for tokenization (BRT deployment).
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS body_tsv tsvector
    GENERATED ALWAYS AS (to_tsvector('portuguese', body)) STORED;

-- 3. GIN index for full-text search performance
--    Without this, body_tsv @@ to_tsquery does a sequential scan on millions of rows.
CREATE INDEX IF NOT EXISTS idx_messages_body_tsv
  ON messages USING GIN(body_tsv);
