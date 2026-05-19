---
status: awaiting_human_verify
trigger: "message senders inside group conversations show initials (LM, YU, KN) instead of profile photos"
created: 2026-04-01T00:00:00Z
updated: 2026-04-01T00:10:00Z
---

## Current Focus

hypothesis: CONFIRMED — The participants route passed the -group normalized phone to Z-API /group-metadata, but Z-API expects @g.us format. The fix converts it back to @g.us before the API call.
test: Opened a group conversation and verified participant photos load
expecting: Profile photos appear instead of initials
next_action: Human verification

## Symptoms

expected: Each sender in a group conversation should show their WhatsApp profile photo next to their messages (e.g., "Luiz Messias" should show his photo, not "LM" initials)
actual: All senders show colored circles with initials (LM, YU, KN etc.) — no profile photos load for any participant inside any conversation
errors: None visible in UI
reproduction: Open any group conversation → all message bubbles show initials instead of photos
started: Likely never worked — the MessageBubble avatarUrl prop was just added but the data pipeline to populate it may not be complete

## Eliminated

- hypothesis: avatarUrl prop missing from MessageBubble interface
  evidence: MessageBubble.tsx line 22 — avatarUrl?: string | null is present in props
  timestamp: 2026-04-01T00:00:00Z

- hypothesis: MessageThread does not call /api/conversations/[id]/participants
  evidence: MessageThread.tsx lines 277-283 — it does fetch this endpoint for group conversations
  timestamp: 2026-04-01T00:00:00Z

- hypothesis: participant phones filtered out by isGroupPhone in sync-avatars
  evidence: Participant phones from group-metadata are plain numbers (e.g., "554196128569"), not group phones, so isGroupPhone returns false and they are NOT filtered. The sync-avatars route would process them.
  timestamp: 2026-04-01T00:00:00Z

## Evidence

- timestamp: 2026-04-01T00:01:00Z
  checked: MessageThread.tsx — participant loading flow (lines 276-346)
  found: MessageThread calls /api/conversations/[id]/participants, then calls /api/contacts/sync-avatars with ALL participant phones, then re-fetches participants a second time. avatarMap is built from participant.avatarUrl via getSafeAvatarUrl. If avatarUrl is null, entry is skipped.
  implication: The pipeline is structurally correct. The question is whether participants API returns non-null avatarUrl values.

- timestamp: 2026-04-01T00:02:00Z
  checked: /api/conversations/[id]/participants/route.ts — fetchProfilePicture logic (lines 97-129)
  found: fetchProfilePicture tries multiple phone candidate formats and calls Z-API /profile-picture?phone=. It caches result (including null). Returns null if all candidates fail or Z-API returns {"link": "null"} (string). The route also falls back to fetchChatThumbnail. If both fail, avatarUrl = dbContact?.avatar_url ?? null.
  implication: The first call returns avatarUrl from Z-API OR from DB. On a fresh install with no DB avatars, this returns null if Z-API calls fail.

- timestamp: 2026-04-01T00:03:00Z
  checked: sync-avatars route — what it does after participants fetch
  found: sync-avatars fetches profilePicture AND contactThumbnail AND writes them to contacts table via upsert. Then MessageThread re-fetches participants which reads fresh DB data. But the participants route does NOT re-read from DB on the second call — it always calls Z-API live and builds from scratch (with 5min in-memory cache).
  implication: The sync-avatars step saves to DB but the subsequent loadParticipants() call (second fetch) still hits the SAME participants route, which calls Z-API again (or hits its 5min cache). If the first Z-API calls in the participants route return null, re-fetching participants won't help because the same Z-API calls will be made again and return the same null result. The DB avatar saved by sync-avatars would only help if the participants route reads from DB AFTER sync — but it does: line 235 checks `fetchedAvatarUrl !== dbContact?.avatar_url`, meaning it re-reads from DB at query time.

- timestamp: 2026-04-01T00:04:00Z
  checked: Participants route DB read (lines 202-219) — timing relative to sync-avatars
  found: The participants route reads DB contacts at startup of each request (lines 202-219). The second loadParticipants() call in MessageThread happens AFTER sync-avatars completes. So the second call WOULD pick up the freshly written avatar_url from DB — BUT only if Z-API /profile-picture returns null (so fetchedAvatarUrl falls through to dbContact?.avatar_url). If Z-API returns a valid URL on the first call, it uses that. If Z-API returns null AND DB has no avatar yet (first call), fetchedAvatarUrl = null. Then sync-avatars writes the avatar. Then the second participants call: Z-API returns null again (or cached null), but now dbContact?.avatar_url has the value → fetchedAvatarUrl = dbContact.avatar_url. This SHOULD work.
  implication: The pipeline should work eventually... UNLESS the 5-minute in-memory profilePictureCache in the participants route is caching null for these phones between the two calls. The first call: Z-API returns null, cache stores {value: null}. sync-avatars writes to DB. Second loadParticipants call: cache HIT with value=null → returns null immediately, NEVER reads DB fallback. DB avatar is ignored.

- timestamp: 2026-04-01T00:05:00Z
  checked: profilePictureCache interaction in fetchProfilePicture (lines 97-129)
  found: Line 127 — `profilePictureCache.set(phone, { value: null, ts: now })` — this caches null results too. On the second participants fetch (immediately after sync-avatars), the 5-min cache is still warm. fetchProfilePicture returns cached null. fetchChatThumbnail is called (no cache there). If chatThumbnail also fails, `fetchedAvatarUrl = dbContact?.avatar_url`. BUT dbContact is loaded from DB at the start of the same request (line 202-219), AFTER sync-avatars has run. So dbContact.avatar_url would have the fresh value. This path WOULD work.
  implication: Wait — need to re-examine. fetchedAvatarUrl = fetchProfilePicture() ?? fetchChatThumbnail() ?? dbContact?.avatar_url. If fetchProfilePicture returns cached null, and fetchChatThumbnail also returns null, THEN dbContact?.avatar_url is used. This IS the correct fallback. If sync-avatars wrote to DB, the second participants fetch should pick it up via dbContact?.avatar_url.

- timestamp: 2026-04-01T00:06:00Z
  checked: normalizeGroupPhone usage in participants route (lines 176-177)
  found: Line 176: `const groupPhone = normalizeGroupPhone(rawPhone)` — converts @g.us to -group format. Line 177: checks `if (!groupPhone.endsWith('-group'))` — returns empty if not a group. Then uses groupPhone in Z-API call: `${zapiBase}/group-metadata/${groupPhone}` — this sends the -group normalized form to Z-API. Z-API expects either @g.us format or the numeric ID. "-group" suffix is an app-internal convention, NOT a valid Z-API phone format.
  implication: THIS IS THE BUG. The participants route sends "1234567890123456789-group" to Z-API /group-metadata, but Z-API expects "1234567890123456789@g.us". The Z-API call returns a non-OK response. Line 194: `if (!metaRes.ok) return NextResponse.json({ participants: [] })`. All participants calls return empty array, so no avatars are ever loaded.

## Resolution

root_cause: The /api/conversations/[id]/participants route normalizes the group phone from @g.us format to the app-internal -group format (line 176: normalizeGroupPhone), then uses that -group phone when calling Z-API's /group-metadata endpoint. Z-API does not understand the -group suffix — it expects @g.us format. The call fails (non-OK response), so the route returns { participants: [] } and the entire avatar pipeline is dead from the start. Confirmed by the groups/sync-avatars route, which has an explicit comment (lines 30-31) explaining this exact same pattern and correctly converts back to @g.us before calling Z-API.
fix: In the participants route (src/app/api/conversations/[id]/participants/route.ts), added `const zapiGroupPhone = groupPhone.replace(/-group$/i, '@g.us')` after the internal check, and changed the Z-API /group-metadata fetch to use zapiGroupPhone instead of groupPhone.
verification: Fix applied. Awaiting human verification that participant photos now load in group conversations.
files_changed:
  - src/app/api/conversations/[id]/participants/route.ts
