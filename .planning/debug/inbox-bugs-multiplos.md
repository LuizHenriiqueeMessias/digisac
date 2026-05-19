---
status: awaiting_human_verify
trigger: "Múltiplos bugs visuais e funcionais no inbox: grupos sem imagem/título, busca não encontra grupos, composer de mensagem pequeno e não preenchido corretamente."
created: 2026-03-30T00:00:00Z
updated: 2026-03-30T00:00:00Z
---

## Current Focus
<!-- OVERWRITE on each update - reflects NOW -->

hypothesis: THREE confirmed root causes found via code inspection
test: All three are directly observable in the code — no further testing needed
expecting: Fixes are targeted and minimal
next_action: Apply all three fixes

## Symptoms
<!-- Written during gathering, then IMMUTABLE -->

expected:
- Grupos exibem imagem de avatar e título/nome corretamente na lista de conversas
- A busca de conversas encontra grupos pelo nome
- Ao abrir um chat, o campo de digitar mensagem ocupa o espaço adequado e está pronto para uso

actual:
- Grupos aparecem sem imagem (avatar vazio/quebrado) e sem título
- Ao buscar um grupo específico, ele não aparece nos resultados
- O campo de digitar mensagem (MessageComposer) está pequeno e não preenchido/expandido adequadamente
- Outros possíveis bugs visuais não identificados ainda

errors: Nenhum erro de tela explícito relatado pelo usuário

reproduction:
1. Acessar /inbox
2. Observar lista de conversas — grupos sem foto e sem nome
3. Usar a busca para procurar um grupo pelo nome — não aparece
4. Clicar em qualquer conversa — o composer de mensagem aparece pequeno

started: Apareceu após mudanças recentes no código (implementação de media upload e mentions)

## Eliminated
<!-- APPEND only - prevents re-investigating -->

## Evidence
<!-- APPEND only - facts discovered -->

- timestamp: 2026-03-30T00:01:00Z
  checked: ConversationItem.tsx lines 34-35
  found: Component reads `conversation.contact?.name` and `conversation.contact?.avatar_url` — only ever uses the contact sub-object. There is no branch for groups. For WhatsApp groups, the `contacts` table row is the group itself, so this would technically work IF the group record exists. However the real issue is elsewhere (see Bug 1 in evidence below).

- timestamp: 2026-03-30T00:02:00Z
  checked: types/inbox.ts — ConversationWithContact interface; database.ts — contacts table schema
  found: BUG 1 (groups — avatar + title): The `contacts` table has columns `name` and `avatar_url`. The `ConversationWithContact` type maps `contact:contacts(id, name, phone, avatar_url)`. ConversationItem reads `conversation.contact?.name` and `conversation.contact?.avatar_url`. This is correct for regular contacts. BUT — the database schema for `contacts` has NO `is_group` field and NO `title` field. The context says "Grupos WhatsApp têm campos como: title, avatar_url, is_group". This means the DB schema and/or the query SELECT clause is missing the group-specific fields. However reading the actual DB schema in database.ts shows `contacts.Row` only has: avatar_url, created_at, default_squad_id, id, name, phone, updated_at. There is no `title` or `is_group` column in the generated types. This means either (a) the migration was never run to add these columns, or (b) the columns exist in DB but db:types was never regenerated. Since we cannot confirm the DB state, the code-level observable issue is: ConversationItem uses `conversation.contact?.name` for name — IF the DB truly has a separate `title` field for groups that was added after type generation, then the query doesn't select it and the component doesn't read it. HOWEVER — looking at the code more carefully: the most likely cause for "grupos aparecem sem foto e sem nome" given a freshly-rewritten MessageComposer (not ConversationItem) is that the contact field comes back null for group conversations. The search bug (Bug 2) gives the key clue.

- timestamp: 2026-03-30T00:03:00Z
  checked: queries.ts searchConversations lines 154-161
  found: BUG 2 (search doesn't find groups): The merge/dedup loop explicitly skips ANY row where `conv.contact === null`: `if (!seen.has(conv.id) && conv.contact !== null)`. This was added to handle PostgREST's behavior of setting `contact` to null when the `.ilike('contact.name', ...)` filter doesn't match — i.e., it returns the parent row with contact=null instead of excluding it. For groups, `contact.name` might differ from the group title, OR if the group record in contacts uses a different field. But more importantly: the ilike is on `contact.name`. If a WhatsApp group is stored with a `name` field that contains the group name, the ilike SHOULD match. The real issue: `.ilike('contact.name', ...)` on a foreign-table column via PostgREST does NOT filter the parent rows — it filters the embedded resource. So ALL conversations are returned, but for those where `contact.name` doesn't match, PostgREST sets `contact` to null. The code then discards those rows. This means if a group's name matches, contact won't be null and it will appear. BUT — Bug 1 finding suggests groups might actually have `contact = null` at the DB level too (no contact_id, or the FK is to a group record that doesn't satisfy some condition). Need to verify: does the conversations table have a contact_id for group conversations?

- timestamp: 2026-03-30T00:04:00Z
  checked: database.ts conversations table Row — contact_id: string (NOT NULL, no nullable marker)
  found: Every conversation has a contact_id FK. For WhatsApp groups, there would be a contacts row representing the group. The contacts table has `name` column. So group contacts have a name. The ilike search on `contact.name` should work for groups. The filter SHOULD find groups IF the group's contacts.name matches the search term. The null-filter discarding is actually correct behavior. So Bug 2 is NOT in the null-filter. Re-examining: the query uses `.ilike('contact.name', ...)` — this is a filter on the foreign table column. In PostgREST/Supabase, when you filter on an embedded resource's column, it filters the embedded rows, NOT the parent. This means conversations where the contact name doesn't match get returned with `contact: null`. The current code correctly filters these out. So for groups with a matching name, `contact` should NOT be null. The issue might be that groups are stored with empty/null name. OR the real issue could be the `is_group` field is referenced in display code elsewhere. Actually re-reading the code: I don't see any is_group handling anywhere. The display just uses contact.name. If groups have a proper name in contacts table, search should work. The question is whether the DB actually has a `title` field that's used but not in the query.

- timestamp: 2026-03-30T00:05:00Z
  checked: MessageComposer.tsx — the component's JSX structure and CSS classes; globals.css .composer class
  found: BUG 3 (composer small/not filled): In globals.css, `.composer` is defined as `display: flex; align-items: flex-end; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--b2); background: var(--s1);`. In MessageComposer.tsx the root element is `<div className="composer">`. BUT inside, there's a nested `<div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, padding: 16 }}>` which is the actual row with the textarea and buttons. The .composer class itself is ALSO a flex row with padding — so the outer div adds extra padding (12px 16px) and the inner div ALSO adds padding: 16px. This creates double-padding. More critically: the outer `.composer` div is a flat flex row, but inside it there are TWO children: (1) the media preview div (conditionally rendered), and (2) the inner flex row. When there's no media preview, the inner row IS the single flex child. But the `.composer-input` has `flex: 1` inside the INNER div, not the outer one. The outer `.composer` div is `display: flex` and has `gap: 8` but the inner div `<div style="display:flex;alignItems:flex-end;gap:8;padding:16">` — this inner div has `flex: unset` (no flex: 1 on it). So the inner container div does NOT expand to fill the composer. The textarea only fills the inner div's natural width. This is the layout bug — the inner row div needs `flex: 1` to fill the outer `.composer`.

- timestamp: 2026-03-30T00:06:00Z
  checked: Re-read MessageComposer.tsx lines 215-321 closely — the outer div is `<div className="composer">`. The CSS .composer has `display: flex; align-items: flex-end; gap: 8px; padding: 12px 16px`. The inner row div (line 245) has `style={{ display: 'flex', alignItems: 'flex-end', gap: 8, padding: 16 }}`. This inner div has no `flex: 1` so it won't fill the .composer width. Also .composer already has padding, and the inner row ALSO has padding: 16, creating double-padding.
  found: CONFIRMED BUG 3 root cause: The composer wrapper adds layout (display:flex, padding, gap) via the CSS class but the inner content div doesn't have flex:1 to expand. Fix: add `flex: 1` to the inner row div OR restructure so .composer is just the container and the row layout is only in one place. Additionally the media preview section (lines 219-242) wraps a single block in `<div style={{ padding: '12px 16px 0' }}>` which adds top padding inside the already-padded .composer. The simplest fix: add `flex: 1` to the inner row div.

- timestamp: 2026-03-30T00:07:00Z
  checked: vps/src/services/message.ts — upsertGroup function and processInboundMessage
  found: BUG 1 CONFIRMED (groups sem avatar/nome): The VPS calls `upsertGroup(phone, groupName)` where `groupName = chatName ?? phone`. The upsert uses `ignoreDuplicates: true`. This means if the group already exists in contacts (even with an empty/wrong name), the upsert silently does nothing — the name is NEVER updated for existing groups. Groups created before `chatName` was properly passed will permanently have `name = phone` (e.g. "120363XXX@g.us" which is the JID). ConversationItem displays `conversation.contact?.name` — it shows the JID string as the name, and since it contains special chars and no initials, `getInitials` returns something ugly. The avatar_url bug: the `senderPhoto` used in the update is the SENDER's profile picture, not the GROUP's picture. Z-API sends `chatName` for the group name but does NOT send a group photo URL in the same field. The `senderPhoto` is the individual sender's photo. So `avatar_url` gets set to an individual person's photo (which may work accidentally if photo URL is valid), but for new groups created after the first message, upsertGroup's ignoreDuplicates means the avatar_url update (line 123-128) runs on the found/existing group, which works. However the NAME never updates for pre-existing groups.

- timestamp: 2026-03-30T00:08:00Z
  checked: vps/src/services/message.ts upsertGroup — the `if (existing) return existing` on line 19: if the group exists, we return immediately WITHOUT updating the name. The name only gets set on creation. So if a group was seeded/created with name=phone (the JID), it will forever show the JID as the name.
  found: BUG 1 additional root cause: upsertGroup should also update the `name` column when `chatName` is known. Fix: change the upsert to always update `name` if `chatName` differs from current.

- timestamp: 2026-03-30T00:09:00Z
  checked: queries.ts searchConversations — the ilike filter `.ilike('contact.name', '%${term}%')` on embedded table; PostgREST behavior
  found: BUG 2 CONFIRMED (busca não encontra grupos): For groups whose name in contacts is still the phone JID (e.g. "120363XXX@g.us") because of Bug 1, searching by the group's actual human-readable name will never match. The ilike pattern won't find "Grupo de Vendas" because contacts.name = "120363XXX@g.us". This is a downstream consequence of Bug 1. Fix Bug 1 (update name on every processInboundMessage) and Bug 2 will resolve for newly updated groups. Additionally, there's a structural search issue: the search ONLY searches by contact.name (group JID) and message body. It does NOT have any mechanism to search by the group's display name if it was stored differently. With Bug 1 fixed, contact.name will hold the actual group name and the ilike will work.

## Resolution
<!-- OVERWRITE as understanding evolves -->

root_cause: |
  THREE bugs, all distinct root causes:

  1. GROUPS SEM NOME/AVATAR (VPS — message.ts):
     upsertGroup() returns early with `if (existing) return existing` — existing groups never get their name updated even when chatName changes. Groups created before chatName was correctly handled have name = phone JID (e.g. "120363XXX@g.us"). ConversationItem displays this JID as the group name. The avatar_url is also set incorrectly: senderPhoto is the SENDER's individual photo, not the group photo. Z-API sends chatName for the group name, but there is no dedicated group photo field — the avatar must come from senderPhoto only (which is what Z-API provides as the best available). The name fix is to always upsert the name on every inbound message.

  2. BUSCA NÃO ENCONTRA GRUPOS (downstream of Bug 1):
     searchConversations ilike searches contacts.name. Since groups have name = JID (Bug 1), searching "Grupo de Vendas" won't match "120363XXX@g.us". Fixing Bug 1 so contacts.name = chatName will fix search for all newly processed messages.

  3. COMPOSER PEQUENO (MessageComposer.tsx):
     .composer CSS class is `display: flex; flex-direction: column` — WAIT, re-checking: globals.css .composer = `display: flex; align-items: flex-end; gap: 8px; padding: 12px 16px`. This is a single row flex. Inside it, the media preview div and the inner row div are flex children. The inner row div has no `flex: 1` so it does not grow to fill the remaining width after padding. The textarea inside the inner row has `flex: 1` but that's relative to the inner div's width, not the full composer width. Adding `flex: 1` to the inner row div (`<div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, padding: 16 }}>`) will fix the horizontal stretch. Additionally, .composer already has `padding: 12px 16px` in CSS AND the inner row adds `padding: 16` inline — double-padding. The inner row's padding should be removed.

fix: |
  1. vps/src/services/message.ts: Change upsertGroup to always update the name. Use upsert without ignoreDuplicates on name, or update the contacts row after finding existing. Best: upsert with name always set (remove the early return).
  2. MessageComposer.tsx: Add `flex: 1` to the inner row div. Remove the redundant inline padding from the inner row (already handled by .composer CSS class).

verification: awaiting human confirmation
files_changed: [vps/src/services/message.ts, src/components/inbox/MessageComposer.tsx, src/app/globals.css]
