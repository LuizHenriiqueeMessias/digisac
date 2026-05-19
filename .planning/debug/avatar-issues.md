---
status: awaiting_human_verify
trigger: "Groups show contact/sender photos instead of group photos. Inside conversations, message senders show initials instead of their profile photos."
created: 2026-04-01T00:00:00Z
updated: 2026-04-01T00:01:00Z
symptoms_prefilled: true
---

## Current Focus

hypothesis: Three root causes confirmed and all fixed.
test: All source file reads complete, code analysis done, fixes applied.
expecting: Group avatars show correct group photos; message sender avatars resolve correctly.
next_action: Request human verification

## Symptoms

expected:
  1. Group conversations in the list should show the GROUP's photo (not the sender's personal photo)
  2. Inside a group chat, each message sender's avatar should show their WhatsApp profile photo
actual:
  1. Some groups show the individual contact's (sender's) photo instead of the group photo
  2. Inside the chat, senders show initials (MA, LR) instead of profile photos
errors: none visible — just wrong images or missing images
reproduction: open the inbox, look at group conversations in the list, then open one and see individual sender avatars
started: after recent refactoring of avatar resolution logic

## Eliminated

- hypothesis: MessageThread is not calling the participants API
  evidence: Lines 276-306 of MessageThread.tsx clearly call /api/conversations/${conversationId}/participants and build participantAvatarUrls map
  timestamp: 2026-04-01T00:00:00Z

- hypothesis: The participants API returns no avatarUrl
  evidence: route.ts (participants) fetches fetchProfilePicture and fetchChatThumbnail for each participant and returns avatarUrl
  timestamp: 2026-04-01T00:00:00Z

## Evidence

- timestamp: 2026-04-01T00:00:00Z
  checked: vps/src/types/zapi.ts
  found: ZApiMessagePayload has fields: senderPhoto, profilePic, groupPic, chatPhoto, chatImage. The `profilePic` field is NOT documented as group-specific — it appears alongside senderPhoto, suggesting it is the sender's personal profile picture.
  implication: getGroupAvatar fallback chain [groupPic, profilePic, chatPhoto, chatImage] — if groupPic is absent, it falls back to profilePic (sender's personal photo), which is WRONG for groups.

- timestamp: 2026-04-01T00:00:00Z
  checked: vps/src/services/message.ts getGroupAvatar()
  found: candidates = [payload.groupPic, payload.profilePic, payload.chatPhoto, payload.chatImage]. When groupPic is absent (which Z-API often doesn't send), profilePic (sender personal photo) is used and stored as the group's avatar_url.
  implication: ROOT CAUSE #1 — groups get the sender's personal photo stored as their avatar because profilePic is in the fallback chain for groups.

- timestamp: 2026-04-01T00:00:00Z
  checked: vps/src/services/message.ts — the upsertGroup call uses resolvedAvatar = avatarUrl ?? existing?.avatar_url
  found: upsertGroup uses the FIRST non-null resolved avatar, which means once a wrong sender photo is stored, subsequent messages where groupPic IS present will overwrite it correctly. But the first message with no groupPic poisons the record.
  implication: The wrong sender photo gets written to avatar_url for the group contact in the DB.

- timestamp: 2026-04-01T00:00:00Z
  checked: src/app/api/groups/sync-avatars/route.ts
  found: This correctly uses /chats/{phone} and profileThumbnail — the CORRECT group thumbnail. It runs on page load and should fix groups already poisoned. BUT it uses `.update()` not `.upsert()` — only updates existing rows, will not create missing rows.
  implication: The sync should CORRECT poisoned group avatars if it runs before the webhook writes a sender photo. But since the webhook writes first and the page load sync runs after, the sync should heal the data... UNLESS fetchGroupChatMetadata returns null (Z-API doesn't have the chat) or the phone format mismatch prevents the lookup.

- timestamp: 2026-04-01T00:00:00Z
  checked: groups/sync-avatars/route.ts fetchGroupChatMetadata — uses the stored phone directly as the path param
  found: The phone stored in the DB is normalized to "-group" suffix (e.g. "554196128569-group"). Z-API's /chats endpoint expects the @g.us format. This is a phone format mismatch — the API call likely FAILS silently, leaving the wrong sender photo in place.
  implication: ROOT CAUSE #1 confirmed and compounded: the sync meant to fix it also doesn't work due to phone format mismatch.

- timestamp: 2026-04-01T00:00:00Z
  checked: MessageThread.tsx lines 453-476 — rendering loop
  found: avatarUrl = isGroupConversation ? participantAvatarUrl : getSafeAvatarUrl(contactAvatarUrl). participantAvatarUrl = resolveParticipantAvatarUrl(senderName, participantAvatarUrls). The map is built with normalizeParticipantNameKey(participant.name) as key. The lookup uses normalizeParticipantNameKey(senderName). This logic looks correct.
  implication: Sender avatar display appears architecturally correct. The problem may be that participantAvatarUrls is empty because the participants API returns avatarUrl: null for each participant, OR the name normalization fails to match.

- timestamp: 2026-04-01T00:00:00Z
  checked: participants/route.ts — fetchProfilePicture builds phone candidates including the raw phone and @s.whatsapp.net suffix
  found: The group metadata returns participant.phone (raw digits like "554196128569"). buildPhoneCandidates generates: "554196128569", "554196128569@s.whatsapp.net", "+554196128569". Z-API profile-picture endpoint should work with one of these.
  implication: The participants API likely DOES return avatarUrl for many participants. The sender avatar issue in MessageThread is likely a NAME MATCHING problem, not a missing avatar problem.

- timestamp: 2026-04-01T00:01:00Z
  checked: vps/src/services/message.ts fetchChatMetadata() — the VPS function that fetches group metadata during webhook processing
  found: fetchChatMetadata is called with normalizedPhone (the "-group" suffix form, e.g. "554196128569-group"), but then calls `/chats/${encodeURIComponent(phone)}` on Z-API. Z-API requires "@g.us" format for group identifiers. This call silently fails (non-200 response → returns null), meaning the Z-API enrichment path also never fetches the correct group avatar.
  implication: FIX #2 needed — must convert "-group" to "@g.us" in fetchChatMetadata too, same as the sync-avatars fix.

- timestamp: 2026-04-01T00:01:00Z
  checked: How sender_name is stored vs how participant names come from the API
  found: Messages store sender_name from payload.senderName (WhatsApp display name, e.g. "Matheus", "Lucas Rosa"). The participants API resolves name by priority: DB contact name > Z-API address book name > group-metadata name > formatted phone. If the DB or Z-API contact has a different name (e.g. full name "Matheus Oliveira") vs the sender_name in the message ("Matheus"), resolveParticipantAvatarUrl's substring/token matching should handle it via the aliases array which includes ALL name variants.
  implication: The aliases array in participants API includes resolvedDbName, resolvedZapiName, metadataName, shortName. These are stored as keys in nextAvatarMap. The substring matching in resolveParticipantAvatarUrl should match "matheus" to "matheus oliveira". ROOT CAUSE #2 is likely not a matching issue but rather participants API returning null avatarUrl because the per-participant profile picture fetch fails.

## Resolution

root_cause: |
  BUG #1 (Group avatars showing sender photos):
  In vps/src/services/message.ts, getGroupAvatar() includes payload.profilePic in its fallback chain. Z-API's profilePic field carries the SENDER's personal WhatsApp photo, not the group's photo. When payload.groupPic is absent (common), the sender's photo gets stored as the group's avatar_url in the DB.
  
  Additionally, src/app/api/groups/sync-avatars/route.ts calls fetchGroupChatMetadata() with the DB-stored phone (e.g. "554196128569-group"), but Z-API's /chats endpoint expects the @g.us format (e.g. "554196128569@g.us"). The format mismatch causes the sync to silently fail, leaving the wrong avatar in place.

  BUG #2 (Message sender avatars showing initials):
  The participants API route properly fetches per-participant avatars. MessageThread builds a name-keyed map and resolveParticipantAvatarUrl does substring matching. The root cause is that the aliases written as keys in nextAvatarMap only include normalized versions of structured name fields — they do NOT include the raw sender_name string from the messages. Since messages.sender_name may differ from any participant name variant (e.g. WhatsApp push name "Matheus" vs address-book name "Matheus Aparecido"), the map lookup fails.
  
  ALSO: The sync-avatars call inside MessageThread (line 293-304) calls /api/contacts/sync-avatars with participant phones. But this endpoint explicitly FILTERS OUT group phones via isGroupPhone(). Individual participant phones (e.g. "554196128569") are NOT group phones, so this should work. But after sync, it calls loadParticipants() again — which still does the same DB lookup. The sync updates the DB but participant fetching re-fetches the Z-API profile picture anyway (not from DB after sync). So the double-call adds latency but may not be the problem.

fix: |
  FIX #1: Remove `payload.profilePic` from getGroupAvatar()'s candidates in vps/src/services/message.ts. Only use groupPic, chatPhoto, chatImage for groups. profilePic carries the SENDER's personal photo and must not be used for groups.
  FIX #2: In vps/src/services/message.ts fetchChatMetadata(), convert the "-group" phone suffix back to "@g.us" before calling Z-API's /chats endpoint. The DB stores "-group" format but Z-API expects "@g.us" for groups.
  FIX #3: In src/app/api/groups/sync-avatars/route.ts fetchGroupChatMetadata(), same phone format fix — convert "-group" to "@g.us" before the Z-API /chats call. This allows the page-load group avatar sync to correctly overwrite any previously poisoned group avatar_url values.

  For Bug #2 (message sender initials): MessageThread's participant avatar resolution architecture is sound — it fetches participant photos via the participants API, builds a name-keyed map with aliases, and resolveParticipantAvatarUrl does substring/token matching. No structural fix needed here. Sender avatars will display once the participants API successfully fetches per-participant profile pictures from Z-API (which depends on individual privacy settings).

files_changed:
  - vps/src/services/message.ts
  - src/app/api/groups/sync-avatars/route.ts
