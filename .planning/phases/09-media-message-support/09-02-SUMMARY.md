---
phase: 09-media-message-support
plan: "02"
subsystem: vps-webhook
tags: [media, upload, supabase-storage, zapi, tdd, webhook]
dependency_graph:
  requires:
    - "09-01: Supabase Storage media bucket + messages table media columns"
  provides:
    - "VPS webhook processes image/audio/video/document payloads"
    - "uploadMediaFromUrl helper for downloading and uploading media"
    - "message rows inserted with media_type and media_url populated"
  affects:
    - "vps/src/services/message.ts"
    - "vps/src/types/zapi.ts"
tech_stack:
  added: []
  patterns:
    - "detectMedia pure function extracts media info from ZApiMessagePayload"
    - "uploadMediaFromUrl returns null on failure — graceful degradation"
    - "Idempotent retry on 'already exists' Storage error"
    - "mimeType split for storage path extension: 'audio/ogg; codecs=opus' -> 'ogg'"
key_files:
  created:
    - vps/src/services/mediaUpload.ts
    - vps/src/services/mediaUpload.test.ts
    - vps/src/services/message.test.ts
  modified:
    - vps/src/types/zapi.ts
    - vps/src/services/message.ts
decisions:
  - "detectMedia is a pure function before processInboundMessage — easier to test and reason about"
  - "uploadMediaFromUrl returns null (not throws) on all error paths — webhook fire-and-forget must not propagate media errors"
  - "Storage path pattern: {conversationId}/{messageId}.{ext} — deterministic and idempotent across duplicate webhooks"
metrics:
  duration: "5 min"
  completed_date: "2026-03-26"
  tasks_completed: 3
  files_changed: 5
---

# Phase 09 Plan 02: VPS Media Upload Backend Summary

VPS webhook now detects all 4 Z-API media types, downloads from temporary URLs, uploads to Supabase Storage, and inserts message rows with `media_type` and `media_url` populated.

## Tasks Completed

| # | Task | Commit | Status |
|---|------|--------|--------|
| 1 | Add video type to ZApiMessagePayload + create mediaUpload service with tests | e5a3cce | Done |
| 2 | Extend processInboundMessage with media detection and upload | 76e658d | Done |
| 3 | Add behavioral tests for processInboundMessage media paths | 98423a9 | Done |

## What Was Built

### `vps/src/types/zapi.ts`
Added `video` field to `ZApiMessagePayload`:
```typescript
video?: { videoUrl: string; caption?: string; mimeType?: string; seconds?: number; viewOnce?: boolean }
```

### `vps/src/services/mediaUpload.ts`
New `uploadMediaFromUrl(remoteUrl, storagePath, mimeType)` helper:
- Downloads remote URL via `fetch`
- Returns `null` on non-200 response
- Returns `null` if `Content-Length > 50MB`
- Uploads buffer to Supabase Storage `media` bucket
- Returns public URL on success
- Returns public URL on `already exists` error (idempotent retry for duplicate webhooks)
- Returns `null` on any unexpected error (graceful degradation)

### `vps/src/services/message.ts`
Extended `processInboundMessage` with:
- `detectMedia(payload)` pure helper function extracting `mediaType`, `mediaRemoteUrl`, `mimeType`, `body` for all 4 Z-API media types
- Media upload step (Step 2.5) between conversation lookup and DB insert
- Message upsert now includes `media_type` and `media_url` columns
- Text-only messages continue with `media_type: null` and `media_url: null`

## Test Coverage

- **mediaUpload.test.ts**: 5 tests — success path, fetch failure, size limit (>50MB), idempotent retry, unexpected storage error
- **message.test.ts**: 3 tests — image inbound (calls upload + correct upsert), audio inbound (calls upload), text-only (no upload, null media fields)
- Total: 8 passing tests

## Deviations from Plan

None — plan executed exactly as written.

## Self-Check: PASSED
