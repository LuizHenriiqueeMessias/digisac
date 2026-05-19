---
phase: quick-260330-ec5
plan: "01"
subsystem: inbox-composer
tags: [media-upload, mention, whatsapp, z-api, supabase-storage]
dependency_graph:
  requires:
    - Phase 09 media-message-support (messages.media_type/media_url columns, bucket 'media')
    - Phase 06 outbound-message-sending (MessageComposer, POST /messages route)
  provides:
    - Media outbound via Z-API /send-image and /send-video
    - @mention dropdown backed by squad membership
  affects:
    - src/components/inbox/MessageComposer.tsx
    - src/app/api/conversations/[id]/messages/route.ts
tech_stack:
  added: []
  patterns:
    - FormData multipart upload to Supabase Storage bucket 'media'
    - Textarea @mention detection via regex on selectionStart
    - Media/text branching in Z-API route handler
key_files:
  created:
    - src/app/api/conversations/[id]/members/route.ts
    - src/app/api/upload-media/route.ts
  modified:
    - src/components/inbox/MessageComposer.tsx
    - src/app/api/conversations/[id]/messages/route.ts
decisions:
  - Upload happens inside startTransition before addOptimistic so media URL is available for optimistic bubble
  - mentionMembers fetched lazily on first @ trigger and cached in component state
  - Dropdown uses absolute-positioned div (not Radix DropdownMenu) as specified to avoid trigger coupling
  - onMouseDown + preventDefault on mention list items prevents textarea blur before selection completes
metrics:
  duration: "4 min"
  completed_date: "2026-03-30"
  tasks_completed: 3
  files_changed: 4
---

# Quick Task 260330-ec5: Media Upload and @Mention in Inbox Composer

**One-liner:** Media send (image/video via Z-API /send-image and /send-video stored in Supabase bucket 'media') and @mention dropdown (squad members from new GET /members route) added to MessageComposer.

## Objective

Added two communication features to the WhatsApp inbox MessageComposer:
1. Agents can upload and send images/videos directly from the composer via Z-API.
2. Agents can @mention squad members with a filtered dropdown that inserts @FullName in the textarea.

## Tasks Completed

| # | Task | Commit | Files |
|---|------|--------|-------|
| 1 | GET /members + POST /upload-media routes | `4a715e5` | members/route.ts, upload-media/route.ts |
| 2 | Extend messages POST for media outbound | `20cfddd` | messages/route.ts |
| 3 | MessageComposer with media + @mention UI | `e3dfab6` | MessageComposer.tsx |

## Implementation Details

### GET /api/conversations/[id]/members
- Authenticates via `createClient()` + `supabase.auth.getUser()`
- Fetches `squad_id` from conversations (RLS ensures visibility)
- Joins `squad_members` with `profiles` to get `user_id` and `full_name`
- Returns `[{ userId, fullName }]`

### POST /api/upload-media
- Validates file: present, ≤50MB, type `image/*` or `video/*`
- Builds path `outbound/{conversationId}/{uuid}.{ext}`
- Uploads ArrayBuffer to Supabase Storage bucket `media` with `upsert: false`
- Returns `{ url: publicUrl, mediaType: 'image' | 'video' }` with status 201

### Extended POST /api/conversations/[id]/messages
- Accepts `{text}` OR `{mediaUrl, mediaType, caption}` — validated early
- Branches Z-API call: `/send-image`, `/send-video`, or `/send-text`
- INSERT includes `media_type` and `media_url` when media present
- All existing RBAC, SLA resolution, last_outbound_at logic preserved unchanged

### MessageComposer.tsx
- Added `fileInputRef`, `pendingMedia`, `isUploading` state for media flow
- Added `mentionQuery`, `mentionMembers`, `showMentionList`, `mentionTriggerIndex` for @mention
- `handleFileSelect`: validates size (50MB), creates blob preview URL, sets `pendingMedia`
- `handleTextChange`: detects `@\w*` pattern before cursor, fetches members lazily, shows dropdown
- `handleSelectMention`: uses `onMouseDown + preventDefault` to replace `@query` with `@FullName ` without losing textarea focus
- `handleSend`: uploads media first if `pendingMedia`, then posts with `{mediaUrl, mediaType, caption}` or `{text}`
- Optimistic message includes `media_type` and `media_url` for immediate bubble render
- Escape key dismisses mention dropdown

## Verification

- TypeScript: 0 new errors (5 pre-existing errors in test file unrelated to this task)
- MessageBubble regression tests: 8/8 PASS
- No stubs: media URL is wired end-to-end from file picker to Z-API to DB insert

## Deviations from Plan

None - plan executed exactly as written.

## Known Stubs

None. All data flows are wired end-to-end.

## Self-Check: PASSED
