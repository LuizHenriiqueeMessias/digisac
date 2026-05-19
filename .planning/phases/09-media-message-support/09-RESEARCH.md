# Phase 9: Media Message Support - Research

**Researched:** 2026-03-26
**Domain:** Supabase Storage, Z-API media webhooks, Next.js media rendering
**Confidence:** HIGH

---

## Summary

Phase 9 adds inbound media support to the inbox: images, audio, video, and documents sent by WhatsApp contacts are captured by the VPS webhook, downloaded from Z-API's temporary URLs, uploaded to Supabase Storage, and rendered inline in the `MessageBubble` component.

The implementation touches three layers: (1) the VPS `processInboundMessage` function, which must detect media payloads and proxy them to Supabase Storage before inserting the message row; (2) the `messages` table schema, which needs two new nullable columns (`media_type` and `media_url`) so the UI can distinguish media messages from plain text without parsing the `body` field heuristically; and (3) the `MessageBubble` React component, which already has URL-detection heuristics but must be upgraded to use proper typed fields with native HTML5 players and lightbox-style image display.

No new npm dependencies are required in either the Next.js app or the VPS. The native `fetch` API (Node 18+) covers remote URL downloading; `@supabase/supabase-js` (already installed) covers the Storage upload; native `<img>`, `<audio>`, and `<video>` HTML elements cover rendering. The only non-trivial configuration step is adding the Supabase Storage hostname to `next.config.ts` for `next/image` optimization and creating the `media` bucket via SQL migration.

**Primary recommendation:** Add `media_type TEXT` and `media_url TEXT` columns to `messages`, upload media in `processInboundMessage` using `fetch` + `supabase.storage.upload()`, store the Supabase Storage public URL in `media_url`, and switch `MessageBubble` to render based on `media_type` rather than URL-pattern matching on `body`.

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| MEDIA-01 | Inbound images display inline as thumbnails; full-size on click | Covered by `<img>` with `cursor-pointer` + lightbox dialog or `<a>` wrapper to full URL; `media_type = 'image'` branch in MessageBubble |
| MEDIA-02 | Inbound documents show download link with filename | Covered by `media_type = 'document'`, `body` holds `fileName`, `<a href={media_url} download>` pattern |
| MEDIA-03 | Inbound audio/video render as native HTML5 players | Covered by `<audio controls>` and `<video controls>` elements; `audio/ogg; codecs=opus` mimeType from Z-API is supported in Chrome/Firefox/Edge |
</phase_requirements>

---

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `@supabase/supabase-js` | ^2.100.0 (already installed) | Upload to Storage, getPublicUrl | Already in VPS and Next.js; service_role client bypasses RLS for server uploads |
| Native `fetch` | Node 18+ built-in | Download media from Z-API temporary URL | No extra dependency; VPS already runs ESM + tsx; Node fetch returns `arrayBuffer()` natively |
| `<img>` / `<audio>` / `<video>` | HTML5 native | Render media inline | No extra React component library needed; native elements are WCAG-compliant |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `next/image` | bundled with Next.js 16 | Optimized image display with lazy loading, `srcset` | Use for thumbnail display; requires `remotePatterns` in `next.config.ts` for Supabase Storage hostname |
| Radix `@radix-ui/react-dialog` | ^1.1.15 (already installed) | Full-size image lightbox on click | Reuse existing dialog primitive; no new install |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Native `fetch` for download | `axios` or `node-fetch` | Unnecessary extra dependency; Node 18+ fetch handles `arrayBuffer()` natively |
| `next/image` for thumbnails | Plain `<img>` | `next/image` adds optimization but requires config; plain `<img>` is simpler and sufficient for internal tool |
| HTML5 `<audio>` | `react-audio-player` or `react-player` | No added value for internal tool; native controls work in all modern browsers |

**Installation:** No new packages needed.

---

## Architecture Patterns

### Recommended Project Structure

```
supabase/
  migrations/
    20260326_phase9_media_columns.sql   # ADD COLUMN media_type, media_url to messages
    20260326_phase9_media_bucket.sql    # INSERT INTO storage.buckets (media)

vps/src/
  services/
    message.ts          # Extend processInboundMessage with uploadMediaToStorage helper
    mediaUpload.ts      # New: downloadAndUpload(url, path, mimeType) → storagePath

src/
  components/inbox/
    MessageBubble.tsx   # Extend with media_type branches (image/audio/video/document)
    MediaViewer.tsx     # New: full-size image dialog (uses Radix Dialog)
  types/
    inbox.ts            # No changes needed — MessageRow comes from database.ts generated types
```

### Pattern 1: Schema Columns for Media

**What:** Add two nullable columns to `messages`: `media_type TEXT` (discriminant: `'image'|'audio'|'video'|'document'|null`) and `media_url TEXT` (Supabase Storage public URL). The `body` column continues to hold caption or filename as plain text; it is never the media URL itself.

**When to use:** Always. Storing the Supabase Storage path in a typed column makes the UI rendering logic deterministic and avoids brittle URL-pattern matching on `body`.

**Example migration:**
```sql
-- Source: Supabase docs - ALTER TABLE ADD COLUMN pattern
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS media_type TEXT CHECK (media_type IN ('image', 'audio', 'video', 'document')),
  ADD COLUMN IF NOT EXISTS media_url  TEXT;
```

### Pattern 2: Supabase Storage Bucket via SQL Migration

**What:** Create the `media` bucket as a public bucket via SQL migration so it is reproducible in all environments.

**When to use:** Bucket creation belongs in migrations alongside table creation — never as a dashboard-only step.

**Example:**
```sql
-- Source: https://supabase.com/docs/guides/storage/buckets/creating-buckets
INSERT INTO storage.buckets (id, name, public)
VALUES ('media', 'media', true)
ON CONFLICT (id) DO NOTHING;
```

Because the VPS uses the service_role key, no additional storage RLS policies are required for the upload path. For public read access (serving files to the browser), making the bucket public is sufficient — anyone with the URL can read.

### Pattern 3: VPS Media Upload (in processInboundMessage)

**What:** Inside `processInboundMessage`, detect which media field is present (`image`, `audio`, `video`, `document`), fetch the temporary Z-API URL, upload the `ArrayBuffer` to Supabase Storage, then insert the message row with `media_type` and `media_url` populated.

**When to use:** Immediately on inbound webhook arrival. Z-API URLs expire after 30 days — uploading during webhook processing is the safest window.

**Example (vps/src/services/mediaUpload.ts):**
```typescript
// Source: dev.to/antoine_m + Supabase Storage JS SDK docs
import { supabaseAdmin } from '../lib/supabase.js'

export async function uploadMediaFromUrl(
  remoteUrl: string,
  storagePath: string,  // e.g. 'conversations/{conv_id}/{messageId}.jpg'
  mimeType: string
): Promise<string> {
  const response = await fetch(remoteUrl)
  if (!response.ok) throw new Error(`Failed to fetch media: ${response.status}`)
  const arrayBuffer = await response.arrayBuffer()

  const { error } = await supabaseAdmin.storage
    .from('media')
    .upload(storagePath, arrayBuffer, {
      contentType: mimeType,
      upsert: false,  // idempotency: messageId makes path unique
    })
  if (error) throw error

  const { data } = supabaseAdmin.storage.from('media').getPublicUrl(storagePath)
  return data.publicUrl
}
```

**Extension in processInboundMessage:**
```typescript
// Detect media type from Z-API payload
function detectMedia(payload: ZApiMessagePayload): {
  mediaType: 'image' | 'audio' | 'video' | 'document' | null
  mediaUrl: string | null
  mimeType: string
  body: string
} {
  if (payload.image) return {
    mediaType: 'image',
    mediaUrl: payload.image.imageUrl,
    mimeType: payload.image.mimeType ?? 'image/jpeg',
    body: payload.image.caption ?? '',
  }
  if (payload.audio) return {
    mediaType: 'audio',
    mediaUrl: payload.audio.audioUrl,
    mimeType: 'audio/ogg; codecs=opus',
    body: '',
  }
  if (payload.video) return {
    mediaType: 'video',
    mediaUrl: payload.video?.videoUrl,  // video not in current ZApiMessagePayload — needs type extension
    mimeType: payload.video?.mimeType ?? 'video/mp4',
    body: payload.video?.caption ?? '',
  }
  if (payload.document) return {
    mediaType: 'document',
    mediaUrl: payload.document.documentUrl,
    mimeType: payload.document.mimeType ?? 'application/octet-stream',
    body: payload.document.fileName,  // fileName stored as body for download link label
  }
  return { mediaType: null, mediaUrl: null, mimeType: '', body: payload.text?.message ?? '' }
}
```

### Pattern 4: MessageBubble Media Rendering

**What:** Replace the heuristic URL-detection logic in `MessageBubble` with a switch on the `media_type` column. Each branch renders the appropriate HTML5 element.

**When to use:** After the schema migration lands and `MessageRow` types are regenerated.

**Example:**
```tsx
// Source: MDN HTML5 audio/video + Supabase Storage public URL pattern
{message.media_type === 'image' && message.media_url && (
  <a href={message.media_url} target="_blank" rel="noopener noreferrer">
    <img
      src={message.media_url}
      alt={body || 'Imagem'}
      className="max-w-full rounded-lg cursor-pointer"
      loading="lazy"
    />
  </a>
)}

{message.media_type === 'audio' && message.media_url && (
  <audio controls className="max-w-full">
    <source src={message.media_url} type="audio/ogg; codecs=opus" />
    <source src={message.media_url} type="audio/mpeg" />
  </audio>
)}

{message.media_type === 'video' && message.media_url && (
  <video controls className="max-w-full rounded-lg">
    <source src={message.media_url} type="video/mp4" />
  </video>
)}

{message.media_type === 'document' && message.media_url && (
  <a
    href={message.media_url}
    download={body || 'documento'}
    className="flex items-center gap-2 text-sm text-blue-600 underline"
  >
    <span>{body || 'Baixar documento'}</span>
  </a>
)}

{!message.media_type && (
  <p className="text-sm whitespace-pre-wrap break-words">{body}</p>
)}
```

### Pattern 5: next.config.ts — remotePatterns for Supabase Storage

**What:** Add `remotePatterns` to allow `next/image` to optimize images served from Supabase Storage.

**When to use:** Required if `next/image` is used for thumbnails. Also prevents Next.js from blocking the domain.

**Example:**
```typescript
// next.config.ts
const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
    ],
  },
}
```

### Anti-Patterns to Avoid

- **Storing Z-API temporary URLs in `media_url`:** They expire in 30 days. Always proxy to Supabase Storage first.
- **Using `body` column as a media URL discriminant:** The existing `isImageUrl()` heuristic in MessageBubble is fragile. Use the typed `media_type` column.
- **Awaiting `uploadMediaFromUrl` inline in the webhook handler:** Keep it inside `processInboundMessage` (which is already fire-and-forget), not in the HTTP handler before the 200 response.
- **Storing the raw ArrayBuffer path from `storagePath` in `media_url`:** Always use `getPublicUrl()` return value, not a hand-constructed URL string.
- **Uploading with `upsert: true` on Storage:** Causes CDN propagation delays per Supabase docs. Use idempotent path (`messageId` as filename) with `upsert: false` instead.

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Remote URL → Supabase Storage | Custom proxy endpoint | `fetch(url).arrayBuffer()` + `supabase.storage.upload()` in VPS service | Trivial with existing tools; no extra npm package needed |
| Public CDN URL for media | Construct string manually | `supabase.storage.from('media').getPublicUrl(path).data.publicUrl` | Handles project URL, CDN prefix, and encoding automatically |
| Audio player UI | Custom audio player React component | Native `<audio controls>` | `audio/ogg; codecs=opus` (WhatsApp voice) works natively in Chrome, Firefox, Edge |
| Image lightbox | Build modal with zoom | Radix `Dialog` (already installed) wrapping `<img>` | Zero new dependencies; existing pattern in the codebase |
| Bucket creation | Dashboard click | SQL migration `INSERT INTO storage.buckets` | Reproducible; version-controlled alongside schema migrations |

**Key insight:** WhatsApp audio messages use `audio/ogg; codecs=opus` — this MIME type is natively supported by all Chromium browsers and Firefox. No audio transcoding or polyfill is needed.

---

## Common Pitfalls

### Pitfall 1: Z-API video field missing from current TypeScript types

**What goes wrong:** `ZApiMessagePayload` in `vps/src/types/zapi.ts` defines `image`, `audio`, and `document` fields but NOT `video`. The webhook will deliver `video` payloads that TypeScript silently ignores.

**Why it happens:** The type was written when only certain media types were tested. Z-API does deliver `video` payloads as confirmed in official docs.

**How to avoid:** Add `video?: { videoUrl: string; caption?: string; mimeType?: string; seconds?: number; viewOnce?: boolean }` to `ZApiMessagePayload` before writing the detection logic.

**Warning signs:** Video messages from WhatsApp arrive in the webhook but appear as empty text messages in the inbox.

### Pitfall 2: body column `NOT NULL` constraint with empty media body

**What goes wrong:** The `messages` table has `body TEXT NOT NULL`. For audio messages with no caption, the body would be an empty string. The `body_tsv` generated column runs `to_tsvector('portuguese', body)` — an empty string produces an empty tsvector (not an error), so this is safe.

**Why it happens:** The body column was designed for text-only messages.

**How to avoid:** Insert `body = ''` (empty string, not NULL) for media messages with no caption. The `body_tsv` generated column handles empty strings gracefully.

**Warning signs:** `null` body insert throws a NOT NULL constraint violation.

### Pitfall 3: Large media files timing out the VPS upload

**What goes wrong:** A user sends a large video (Z-API supports up to tens of MB). The `fetch(url).arrayBuffer()` call holds the full file in memory and the Supabase upload may take longer than expected.

**Why it happens:** `processInboundMessage` is already fire-and-forget (not awaited by the HTTP handler), so timeout doesn't affect Z-API response. However, very large ArrayBuffers can cause memory pressure on the VPS.

**How to avoid:** Add a file size guard — check `Content-Length` header before fetching. Recommended limit: skip upload (store null `media_url`) if `Content-Length` > 50MB and log a warning.

**Warning signs:** VPS memory spikes on video-heavy conversations.

### Pitfall 4: Upload idempotency — duplicate webhook retries re-uploading

**What goes wrong:** Z-API retries the webhook on non-200 response (the message service already returns 200 fire-and-forget, so this shouldn't happen). But if the message `upsert` with `ignoreDuplicates: true` skips the DB insert, the upload already happened and the file exists in Storage with a duplicate write attempt.

**Why it happens:** Storage `upsert: false` throws an error if the file already exists.

**How to avoid:** Use `external_id` (Z-API messageId) as the filename in the storage path: `media/{conversationId}/{messageId}.{ext}`. On duplicate webhook, the Storage upload will fail with "already exists" — catch this specific error and continue rather than throwing.

**Warning signs:** VPS logs show "The resource already exists" errors from Supabase Storage on retried webhooks.

### Pitfall 5: next/image with Supabase Storage without remotePatterns

**What goes wrong:** Using `<Image>` from `next/image` with a Supabase Storage URL throws `Error: Invalid src prop ... hostname ... is not configured under images in your next.config.ts`.

**Why it happens:** Next.js blocks external image domains by default for security.

**How to avoid:** Add `remotePatterns` for `*.supabase.co` to `next.config.ts`. Or use a plain `<img>` tag (no optimization needed for internal tool).

**Warning signs:** Images fail to render in production with a Next.js image config error.

---

## Code Examples

### Supabase Storage bucket migration

```sql
-- supabase/migrations/YYYYMMDD_phase9_media_bucket.sql
-- Source: https://supabase.com/docs/guides/storage/buckets/creating-buckets
INSERT INTO storage.buckets (id, name, public)
VALUES ('media', 'media', true)
ON CONFLICT (id) DO NOTHING;
```

### messages table migration — add media columns

```sql
-- supabase/migrations/YYYYMMDD_phase9_media_columns.sql
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS media_type TEXT
    CHECK (media_type IN ('image', 'audio', 'video', 'document')),
  ADD COLUMN IF NOT EXISTS media_url TEXT;
```

### VPS upload helper (ESM, no new deps)

```typescript
// vps/src/services/mediaUpload.ts
// Source: Supabase Storage JS SDK + native fetch (Node 18+)
import { supabaseAdmin } from '../lib/supabase.js'

export async function uploadMediaFromUrl(
  remoteUrl: string,
  storagePath: string,
  mimeType: string
): Promise<string | null> {
  try {
    const response = await fetch(remoteUrl)
    if (!response.ok) {
      console.warn(`Media fetch failed (${response.status}): ${remoteUrl}`)
      return null
    }
    const contentLength = Number(response.headers.get('content-length') ?? 0)
    if (contentLength > 50 * 1024 * 1024) {
      console.warn(`Media too large (${contentLength} bytes), skipping upload`)
      return null
    }
    const buffer = await response.arrayBuffer()
    const { error } = await supabaseAdmin.storage
      .from('media')
      .upload(storagePath, buffer, { contentType: mimeType, upsert: false })
    if (error && !error.message.includes('already exists')) throw error
    const { data } = supabaseAdmin.storage.from('media').getPublicUrl(storagePath)
    return data.publicUrl
  } catch (err) {
    console.error('uploadMediaFromUrl failed', { storagePath, err })
    return null
  }
}
```

### Z-API video type extension

```typescript
// vps/src/types/zapi.ts — add video field to ZApiMessagePayload
video?: {
  videoUrl: string
  caption?: string
  mimeType?: string
  seconds?: number
  viewOnce?: boolean
}
```

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `images.domains` in next.config | `images.remotePatterns` (hostname + path pattern) | Next.js 13.4 | `domains` is now deprecated; use `remotePatterns` |
| `node-fetch` for server HTTP | Native `fetch` built into Node | Node 18 (2022) | No extra dependency needed in VPS |
| Signed URLs for storage access | Public bucket + public URL for non-sensitive media | Always available | Simpler for media that agents view; no URL expiry UX problem |

**Deprecated/outdated:**
- `images.domains`: Deprecated in Next.js 13.4+; use `remotePatterns` instead.
- `node-fetch` v2 npm: No longer needed on Node 18+; use global `fetch`.

---

## Open Questions

1. **`video` field in Z-API webhook — confirm payload shape**
   - What we know: Z-API docs show `video.videoUrl`, `video.mimeType`, `video.caption` in the received callback
   - What's unclear: The existing `ZApiMessagePayload` type doesn't include `video` — needs to be added and validated against a real WhatsApp video message delivery during implementation
   - Recommendation: Extend the type based on docs, then verify with a test video send during VPS integration testing

2. **Supabase Storage public URL format for the project**
   - What we know: Public URL format is `https://{project-ref}.supabase.co/storage/v1/object/public/media/{path}`
   - What's unclear: The exact `SUPABASE_URL` env var value used by the VPS (project ref subdomain) — needed for `remotePatterns` hostname in `next.config.ts`
   - Recommendation: Use wildcard `*.supabase.co` in `remotePatterns` to avoid hardcoding project ref

3. **`body_tsv` behavior with media messages**
   - What we know: `body_tsv` is `GENERATED ALWAYS AS (to_tsvector('portuguese', body)) STORED` — requires `body NOT NULL`
   - What's unclear: Whether empty string body breaks full-text search queries in any edge case
   - Recommendation: Use empty string `''` for bodyless media; `to_tsvector('portuguese', '')` returns empty tsvector which is valid and safe

---

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | vitest ^4.1.2 (both root and vps) |
| Config file | vitest.config.ts (root) / none in vps (inline) |
| Quick run command | `cd vps && npx vitest run src/services/mediaUpload.test.ts` |
| Full suite command | `npx vitest run` (root) + `cd vps && npx vitest run` |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| MEDIA-01 | Image messages stored in Storage, media_type='image' in DB | unit | `cd vps && npx vitest run src/services/mediaUpload.test.ts -t image` | Wave 0 |
| MEDIA-01 | MessageBubble renders `<img>` when media_type='image' | unit | `npx vitest run src/components/inbox/MessageBubble.test.tsx` | Wave 0 |
| MEDIA-02 | Document messages stored in Storage, filename in body | unit | `cd vps && npx vitest run src/services/mediaUpload.test.ts -t document` | Wave 0 |
| MEDIA-02 | MessageBubble renders download `<a>` when media_type='document' | unit | `npx vitest run src/components/inbox/MessageBubble.test.tsx` | Wave 0 |
| MEDIA-03 | Audio messages stored in Storage, media_type='audio' | unit | `cd vps && npx vitest run src/services/mediaUpload.test.ts -t audio` | Wave 0 |
| MEDIA-03 | MessageBubble renders `<audio>` when media_type='audio' | unit | `npx vitest run src/components/inbox/MessageBubble.test.tsx` | Wave 0 |

### Sampling Rate

- **Per task commit:** `cd vps && npx vitest run src/services/mediaUpload.test.ts`
- **Per wave merge:** `npx vitest run && cd vps && npx vitest run`
- **Phase gate:** Full suite green before `/gsd:verify-work`

### Wave 0 Gaps

- [ ] `vps/src/services/mediaUpload.test.ts` — covers upload helper for all 4 media types
- [ ] `src/components/inbox/MessageBubble.test.tsx` — covers all 5 render branches (image/audio/video/document/text)
- [ ] `vps/src/services/message.test.ts` — extend existing processInboundMessage tests for media payload paths

---

## Sources

### Primary (HIGH confidence)

- [Z-API Webhook Docs — On Message Received](https://developer.z-api.io/en/webhooks/on-message-received) — image/audio/video/document payload shapes with all field names and types
- [Supabase Storage Upload API](https://supabase.com/docs/reference/javascript/storage-from-upload) — upload method signature, fileOptions (contentType, upsert)
- [Supabase Storage Creating Buckets](https://supabase.com/docs/guides/storage/buckets/creating-buckets) — SQL migration pattern `INSERT INTO storage.buckets (id, name, public)`
- [Supabase Storage Access Control](https://supabase.com/docs/guides/storage/security/access-control) — public bucket behavior, service_role bypass, RLS on storage.objects
- [Next.js images remotePatterns config](https://nextjs.org/docs/app/api-reference/config/next-config-js/images) — remotePatterns syntax for Supabase Storage hostname
- Project codebase: `vps/src/types/zapi.ts`, `vps/src/services/message.ts`, `src/components/inbox/MessageBubble.tsx`, `supabase/migrations/*.sql` — all read directly

### Secondary (MEDIUM confidence)

- [dev.to: Upload media to Supabase from remote URL with nodejs](https://dev.to/antoine_m/upload-media-to-supabase-from-remote-url-with-nodejs-5h45) — verified pattern: `fetch(url).blob()` → `supabase.storage.upload()`; cross-verified with Supabase SDK docs

### Tertiary (LOW confidence)

- None — all critical claims verified against official documentation or project source code

---

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — no new dependencies; all tools already installed and in use
- Architecture: HIGH — patterns derive directly from existing project code + official Supabase/Z-API docs
- Pitfalls: HIGH for schema/type issues (verified from source); MEDIUM for memory/large file concern (reasoned from known constraints)

**Research date:** 2026-03-26
**Valid until:** 2026-06-26 (Supabase Storage API is stable; Z-API payload format is stable)
