-- Phase 9: Media Message Support
-- Add media_type and media_url columns to messages table
-- Create public Storage bucket for media files

-- 1. Add media columns to messages
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS media_type TEXT
    CHECK (media_type IN ('image', 'audio', 'video', 'document')),
  ADD COLUMN IF NOT EXISTS media_url TEXT;

-- 2. Create public Storage bucket for media files
-- Public bucket: anyone with URL can read (agents view media in inbox)
-- Writes are done by VPS using service_role key (no storage RLS needed)
INSERT INTO storage.buckets (id, name, public)
VALUES ('media', 'media', true)
ON CONFLICT (id) DO NOTHING;
