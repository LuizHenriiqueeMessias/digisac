---
status: awaiting_human_verify
trigger: "Groups in conversation list show random personal contact photos instead of group photo; some message senders inside conversations have no profile photo (show initials)"
created: 2026-04-01T00:00:00Z
updated: 2026-04-01T00:00:00Z
---

## Current Focus

hypothesis: TWO confirmed root causes.
  ISSUE 1 (group list shows wrong photos): When Z-API /chats/{groupPhone@g.us} returns a non-200 response OR returns isGroup !== true, fetchGroupChatMetadata returns null and the loop `continue`s — the poisoned avatar_url in the DB is never cleared. Additionally, even when metadata IS fetched (non-null), synced.push only runs if !error, so if the DB update fails, updatedCount stays 0. Most critically: if Z-API returns null but the group is valid (no group photo set), the avatar_url is set to null and synced — BUT the ConversationList only invalidates React Query cache when updatedCount > 0. Groups that get null from Z-API do trigger the update (avatar_url=null is still written, error is null), so those DO get counted. The real bottleneck is groups where Z-API returns non-ok HTTP (404) — those are skipped entirely.
  ISSUE 2 (participant initials): sender_name in messages (e.g. "E.Mendes") is never added to the participant aliases list. The aliases list is built only from Z-API data and DB data about the participant's phone number. If the sender used a different display name than what Z-API knows, fuzzy matching in resolveParticipantAvatarUrl fails.

test: confirmed by tracing code paths through all 4 files
expecting: fix (1) to clear poisoned URLs even when Z-API 404s; fix (2) to pass sender names to the participants endpoint so they can be added to aliases
next_action: implement fixes

## Symptoms

expected: Every group conversation shows the group WhatsApp photo; every message sender shows their WhatsApp profile photo when available
actual: Groups "Atacadão da CV", "Hiven | AMZ", "Manalinda - TikTok Shop", "Judá - Elevate", "Risty - Mercado Livre" show person photos; "Gobhub" chat shows "E.Mendes" → "E." initials, "Luiz Messias" → "LM" initials
errors: None visible
reproduction: Open inbox → observe group conversation list → open any group chat
started: Partially regressed after avatar fix attempt

## Eliminated

- hypothesis: sync-avatars route (groups) does NOT overwrite when Z-API returns null
  evidence: Line 86 of sync-avatars/route.ts: `updates.avatar_url = avatarUrl` — this unconditionally assigns the value (which may be null). Since `Object.keys(updates).length` is always >= 1 (avatar_url is always set), the DB.update() always runs. So sync-avatars DOES clear poisoned values correctly.
  timestamp: 2026-04-01

- hypothesis: The name normalization strips dots causing E.Mendes to become empty
  evidence: normalizeParticipantNameKey replaces `[^\p{L}\p{N}]+` with space, so "E.Mendes" → "e mendes" (not empty). But the alias list built for the participant must include whatever name the participant object has. If Z-API metadata returns name="E.Mendes", the key becomes "e mendes". The message sender_name is the real question.
  timestamp: 2026-04-01

## Evidence

- timestamp: 2026-04-01
  checked: vps/src/services/message.ts upsertGroup() at line 150
  found: `const resolvedAvatar = avatarUrl ?? existing?.avatar_url ?? null` — if current message payload has no groupPic/chatPhoto/chatImage (most messages won't), avatarUrl is null, so it falls back to `existing?.avatar_url`. This means the poisoned sender-photo URL in the DB is preserved on every webhook call, EVEN AFTER sync-avatars successfully cleared it.
  implication: ROOT CAUSE for group photo issue. sync-avatars fires once on page load and clears the poisoned value. But the very next inbound message from that group hits the VPS webhook, calls upsertGroup with avatarUrl=null, re-reads the now-cleared DB value... wait. If sync-avatars cleared it to null, then existing?.avatar_url is null, and resolvedAvatar=null. So it should stay null. BUT: if the poisoned value was never cleared (first visit), it gets preserved forever.

- timestamp: 2026-04-01
  checked: groups/sync-avatars/route.ts full file
  found: Line 96: `if (Object.keys(updates).length === 0) continue` — updates always has avatar_url key (line 90: `updates.avatar_url = avatarUrl`), so this skip never triggers. The update ALWAYS runs, even setting avatar_url=null. This correctly clears poisoned values.
  implication: sync-avatars is correct and does clear the poisoned URL. The group photo problem must come from the initial state — groups that haven't been sync'd yet, or the sync happens but then Z-API /chats returns null for the group (no group photo set on WhatsApp).

- timestamp: 2026-04-01
  checked: vps/src/services/message.ts upsertGroup() at line 150, cross-referenced with sync-avatars route behavior
  found: sync-avatars sets avatar_url=null when Z-API returns null. upsertGroup preserves existing avatar if new payload has none. So the cycle is: (1) old poisoned value in DB, (2) sync-avatars fires, Z-API /chats returns null for group (no group photo), (3) sync-avatars sets DB to null, (4) next webhook message hits upsertGroup, new payload also has no groupPic, resolvedAvatar = null ?? null = null. DB stays null. The cycle is actually fine once sync-avatars runs. BUT: the query invalidation in ConversationList only happens when `updatedCount > 0`. If all groups return null from Z-API, updatedCount=0, React Query is NOT invalidated, and the old poisoned data remains visible in the UI until a hard refresh.
  implication: CONFIRMED ROOT CAUSE for group photo issue: ConversationList.tsx line 118-126 — `if (!result || result.updatedCount === 0) return` skips query invalidation. If sync-avatars runs and finds no group photo for poisoned groups (Z-API returns null), updatedCount=0, cache is never invalidated, poisoned avatar_url stays visible in UI even though DB was correctly updated to null.

- timestamp: 2026-04-01
  checked: participants/route.ts — how participant aliases are built (lines 255-263)
  found: aliases array includes resolvedDbName, resolvedZapiName, metadataName, shortName, formattedPhone, participant.phone, phone@s.whatsapp.net. The message sender_name field is NOT necessarily any of these. WhatsApp group messages carry sender_name as the display name set by the sender — this can differ from Z-API metadata name.
  implication: If message.sender_name = "E.Mendes" but participant's metadataName from /group-metadata = "Eduardo Mendes" (different), normalizeParticipantNameKey("E.Mendes")="e mendes" will NOT match "eduardo mendes". The fuzzy token matching in resolveParticipantAvatarUrl requires ALL sender tokens to appear in candidate tokens ("e" and "mendes" both in "eduardo mendes"? "e" would NOT match). Root cause for partial initials: name mismatch between stored sender_name and Z-API metadata name.

- timestamp: 2026-04-01
  checked: resolveParticipantAvatarUrl in MessageThread.tsx lines 60-79
  found: The "shares all sender tokens" check (line 73) requires every token from the sender name to be present in the candidate. "e mendes" splits to ["e", "mendes"]. Candidate "eduardo mendes" has tokens ["eduardo", "mendes"]. "e" is NOT in ["eduardo", "mendes"]. So no match. The prefix/includes checks (lines 63-68) also fail since "e mendes" doesn't start with/include "eduardo mendes" and vice versa.
  implication: Confirmed: "E.Mendes" (sender_name) normalized to "e mendes" does NOT fuzzy-match "eduardo mendes". The participant gets no avatar.

- timestamp: 2026-04-01
  checked: participants/route.ts — does it include sender_name in aliases?
  found: No. The aliases are derived from Z-API metadata (participant.name, participant.short), DB name, Z-API contacts list name, and phone variants. The actual WhatsApp sender_name stored in messages table is never consulted. There is no mechanism to add the sender's display name (as it appears in messages) to the alias list.
  implication: The fix must either (a) add sender_name to participant aliases somehow, or (b) change how MessageThread calls the participants API to pass known sender names so the server can include them in aliases.

## Resolution

root_cause:
  ISSUE 1 (group list shows wrong photos):
    In `groups/sync-avatars/route.ts`, when Z-API's `/chats/{phone@g.us}` returns a non-2xx response or `isGroup !== true`, `fetchGroupChatMetadata` returns null and the loop `continue`s with `if (!metadata) continue` — the poisoned `avatar_url` in the DB is never touched. Combined with `ConversationList.tsx` only calling `queryClient.invalidateQueries` when `updatedCount > 0`, even successful null-writes (groups with no WhatsApp photo) could leave stale cached person-photos visible in the React Query cache.

  ISSUE 2 (participant photos showing initials for "E.Mendes", "Luiz Messias"):
    The `sender_name` stored in the messages table (e.g. "E.Mendes") often differs from the name Z-API group-metadata returns for that participant (e.g. "Eduardo Mendes"). The `aliases` array built in `participants/route.ts` was constructed solely from Z-API and DB data — it never included the names actually seen in messages. The client-side fuzzy matcher `resolveParticipantAvatarUrl` requires all sender tokens to appear in a candidate — "e" is not in ["eduardo", "mendes"], so "E.Mendes" fails to match "Eduardo Mendes".

fix:
  ISSUE 1 FIX (two parts):
    A) `src/app/api/groups/sync-avatars/route.ts`: Removed the `if (!metadata) continue` guard so that even when Z-API returns null/error, `avatar_url = null` is written to the DB (clearing any poisoned sender-photo value). `metadata?.profileThumbnail` safely returns null when metadata is null.
    B) `src/components/inbox/ConversationList.tsx`: Removed the `updatedCount === 0` guard — always call `queryClient.invalidateQueries` after a successful sync response, so the React Query cache is refreshed whether or not any photos were updated.

  ISSUE 2 FIX:
    `src/app/api/conversations/[id]/participants/route.ts`:
    - Added a parallel DB query to fetch distinct `sender_name` values from the messages table for this conversation.
    - After building the participants array, added a post-processing pass: for each observed sender_name, check if it shares a significant token (>1 char) with any of a participant's normalized aliases. If matched, the sender_name is appended to that participant's aliases list. This means "E.Mendes" (which shares "mendes" with "Eduardo Mendes") now appears as an alias for the right participant, and the client-side lookup finds a match.
    - Added two helper functions `normalizeNameKey` and `sharesSignificantToken` that mirror the client-side normalization.

files_changed:
  - src/app/api/groups/sync-avatars/route.ts
  - src/components/inbox/ConversationList.tsx
  - src/app/api/conversations/[id]/participants/route.ts

verification: ""
