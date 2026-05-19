# Roadmap: DigisacSquad

## Overview

DigisacSquad is built in 8 phases, each delivering a complete vertical slice. The order is dictated by hard architectural dependencies: schema and RLS must exist before any query is written, auth before any route is protected, VPS webhook before the inbox has real data, and SLA data before the dashboard has anything to show. Every phase can be smoke-tested end-to-end before the next begins.

## Phases

**Phase Numbering:**
- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [x] **Phase 1: Database Foundation** - Complete schema, RLS policies, and indexes in Supabase before any application code is written (completed 2026-03-26)
- [x] **Phase 2: Authentication** - Login, session management, and three-role access control fully enforced (completed 2026-03-26)
- [x] **Phase 3: Squad + Contact Management** - Admin and Leader CRUD for squads, members, and contacts (completed 2026-03-26)
- [x] **Phase 4: VPS Infrastructure + Webhook Receiver** - Fastify server on VPS receives Z-API webhooks and writes messages to Supabase (completed 2026-03-26)
- [x] **Phase 5: Inbox UI + Realtime** - WhatsApp Web-style inbox with squad filtering, live updates, and visibility enforcement (completed 2026-03-26)
- [x] **Phase 6: Outbound Message Sending** - Agents can reply to conversations via Z-API with name prefix (completed 2026-03-26)
- [x] **Phase 7: SLA Alert System** - Business-hours-aware SLA timer with inbox highlights and browser push notifications (completed 2026-03-26)
- [x] **Phase 8: Dashboard + Metrics** - Metrics dashboard with response times, open counts, SLA stats, and agent ranking (completed 2026-03-26)
- [x] **Phase 9: Media Message Support** - Images, audio, documents from WhatsApp stored in Supabase Storage and displayed inline (completed 2026-03-26)

## Phase Details

### Phase 1: Database Foundation
**Goal**: The complete database schema, RLS policies, and performance indexes exist in Supabase before any application code touches the database
**Depends on**: Nothing (first phase)
**Requirements**: CONV-01, CONV-06
**Success Criteria** (what must be TRUE):
  1. All tables (profiles, squads, squad_members, contacts, conversations, messages, sla_alerts, system_health) exist with correct columns and constraints
  2. RLS is enabled on every table and a user with Agent role cannot read rows belonging to a different squad
  3. UNIQUE constraint on messages.external_id rejects duplicate inserts
  4. Indexes on squad_id, contact_id, and last_inbound_at are present and query plans use them
  5. Supabase TypeScript types are generated from the schema via CLI and committed to the repo
**Plans**: 3 plans

Plans:
- [ ] 01-01-PLAN.md — Supabase toolchain setup + all 8 tables migration (CONV-01)
- [ ] 01-02-PLAN.md — RLS policies for all 8 tables (CONV-06)
- [ ] 01-03-PLAN.md — Performance indexes, Realtime publication, TypeScript type generation + deploy

### Phase 2: Authentication
**Goal**: Users can securely access the system with enforced role-based access; no protected route or API is reachable without a valid session
**Depends on**: Phase 1
**Requirements**: AUTH-01, AUTH-02, AUTH-03, AUTH-04
**Success Criteria** (what must be TRUE):
  1. Admin can create a new user account with email and password via the admin panel
  2. User can log in with email and password and remain logged in across browser refreshes
  3. Navigating to any protected route without a session redirects to the login page
  4. An Agent account cannot access Admin-only or Leader-only pages; role enforcement is confirmed at the route level
**Plans**: 5 plans

Plans:
- [ ] 02-01-PLAN.md — Deps + Next.js bootstrap + Supabase client utilities (browser/server/admin/middleware) + auth hook migration + jest scaffold
- [ ] 02-02-PLAN.md — Root middleware.ts (session refresh + RBAC enforcement)
- [ ] 02-03-PLAN.md — Login page + unauthorized page + root layout
- [ ] 02-04-PLAN.md — Protected layout + role-aware sidebar + admin users page + create-user API route
- [ ] 02-05-PLAN.md — Human smoke test checkpoint (AUTH-01 through AUTH-04)

### Phase 3: Squad + Contact Management
**Goal**: Admins can set up the organizational structure (squads, members, leaders) and leaders can manage the contact list that agents will work from
**Depends on**: Phase 2
**Requirements**: SQUD-01, SQUD-02, SQUD-03, SQUD-04, CONT-01, CONT-02, CONT-03, CONT-04
**Success Criteria** (what must be TRUE):
  1. Admin can create a squad, assign members from existing user accounts, and designate a leader
  2. Admin can remove a member from a squad and the change is immediately reflected in the member list
  3. Leader can view the members of their own squad(s) but cannot see members of other squads
  4. Leader or Admin can create a contact with name and phone number, assign it to a default squad, and edit or delete it
  5. Contact list can be filtered by squad and shows only contacts visible to the logged-in user's role
**Plans**: 5 plans

Plans:
- [ ] 03-01-PLAN.md — Foundation: shadcn components, Zod schemas, route group layouts, squad_members UPDATE policy (SQUD-03)
- [ ] 03-02-PLAN.md — Squad CRUD: Server Actions + squad list page with table/form/dialog (SQUD-01)
- [ ] 03-03-PLAN.md — Contact CRUD: Server Actions + contact list page with table/form/filter (CONT-01..04)
- [ ] 03-04-PLAN.md — Squad member management: add/remove members, role change (SQUD-02, SQUD-03, SQUD-04)
- [ ] 03-05-PLAN.md — Human smoke test checkpoint (SQUD-01..04, CONT-01..04)

### Phase 4: VPS Infrastructure + Webhook Receiver
**Goal**: A Fastify server running on the Hostinger VPS receives Z-API webhook events, writes messages idempotently to Supabase, and maintains a Z-API connection health status visible to the application
**Depends on**: Phase 1
**Requirements**: WAPI-01, WAPI-04, WAPI-05
**Success Criteria** (what must be TRUE):
  1. Z-API delivers a webhook event and the VPS responds HTTP 200 in under 500ms; message appears in the database
  2. Sending the same Z-API webhook event twice (duplicate) results in exactly one message row in the database (idempotency via external_id UNIQUE constraint)
  3. An inbound message from a known contact is matched by phone number and linked to that contact's default squad conversation
  4. An inbound message from an unknown phone number automatically creates a new contact and a new conversation
  5. A health-check cron runs every 5 minutes and writes Z-API connection status to system_health; a disconnected state is detectable via DB query
**Plans**: 2 plans

Plans:
- [ ] 04-01-PLAN.md — VPS project bootstrap + Fastify server + webhook route with Client-Token validation (WAPI-01)
- [ ] 04-02-PLAN.md — Message processing service (contact match, idempotent insert, broadcast) + health-check cron (WAPI-01, WAPI-04, WAPI-05)

### Phase 5: Inbox UI + Realtime
**Goal**: Agents see a live, squad-scoped WhatsApp Web-style inbox where conversations update in real time and visibility is enforced by RLS — not UI filters
**Depends on**: Phase 2, Phase 3, Phase 4
**Requirements**: CONV-02, CONV-03, CONV-04, CONV-05, INBX-01, INBX-02, INBX-03, INBX-04, INBX-05, INBX-06
**Success Criteria** (what must be TRUE):
  1. Agent logs in and sees only conversations from squads they are a member of; conversations from other squads are invisible even when inspecting network requests
  2. A new inbound message appears in the conversation list within 2 seconds without a page refresh (Supabase Realtime Broadcast)
  3. Selecting a conversation shows the full message thread with history; messages are ordered chronologically
  4. Conversation list can be filtered by squad; unread conversations show an unread indicator
  5. Agent can search conversations by contact name or message content and results appear within the same inbox view
  6. Admin switching to a different squad filter sees all conversations across squads
**Plans**: 5 plans

Plans:
- [ ] 05-01-PLAN.md — Schema migration: conversations.unread_count + messages.body_tsv GIN index + regen TypeScript types (INBX-03, INBX-06)
- [ ] 05-02-PLAN.md — Foundational modules: src/types/inbox.ts + Zustand store + Supabase queries library (CONV-02..05, INBX-02, INBX-06)
- [ ] 05-03-PLAN.md — Left panel: SquadFilter + SearchBar + ConversationItem + ConversationList + useConversationRealtime (INBX-01..04, INBX-06, CONV-02..04)
- [ ] 05-04-PLAN.md — Right panel: MessageBubble + MessageThread + ConversationPanel + useMessageRealtime (INBX-01, INBX-04, INBX-05, CONV-05)
- [ ] 05-05-PLAN.md — Wiring: InboxLayout + /inbox page.tsx + /inbox/[id] mobile route + human checkpoint (all INBX + CONV requirements)

### Phase 6: Outbound Message Sending
**Goal**: Agents can reply to conversations from the inbox; every outgoing message is prefixed with the agent's name server-side and delivery status is tracked
**Depends on**: Phase 5
**Requirements**: WAPI-02, WAPI-03
**Success Criteria** (what must be TRUE):
  1. Agent types a message and sends it; the message appears in the thread immediately (optimistic UI) and is delivered via Z-API to the contact's WhatsApp number
  2. Every outgoing message in WhatsApp appears prefixed with the agent's display name in bold italic format (*Name:* message) — prefix is applied server-side, not by the client
  3. A delivery status update (sent / delivered / read) from Z-API is reflected on the message in the thread
  4. An agent who is not a member of a conversation's squad cannot send a message to that conversation (enforced at the API layer)
**Plans**: 4 plans

Plans:
- [ ] 06-00-PLAN.md — Wave 0: Install vitest + create failing test stubs for Route Handler and VPS status service (WAPI-02, WAPI-03)
- [ ] 06-01-PLAN.md — Route Handler (POST /api/conversations/[id]/messages) with RBAC + name prefix + Z-API call + VPS delivery status webhook handler (WAPI-02, WAPI-03)
- [ ] 06-02-PLAN.md — MessageComposer with useOptimistic send + DeliveryStatusIcon + useMessageStatusRealtime hook (WAPI-02, WAPI-03)
- [ ] 06-03-PLAN.md — Human smoke test checkpoint: end-to-end send + delivery ticks + RBAC (WAPI-02, WAPI-03)

### Phase 7: SLA Alert System
**Goal**: Conversations that have received no agent response for 1 business hour are flagged; agents see highlighted alerts in the inbox and receive browser push notifications
**Depends on**: Phase 5, Phase 6
**Requirements**: SLA-01, SLA-02, SLA-03, SLA-04, SLA-05
**Success Criteria** (what must be TRUE):
  1. A conversation with a customer message that has gone unanswered for exactly 1 business hour (Mon-Fri 9:00-12:00 and 13:30-18:00 BRT) triggers an SLA alert
  2. A message received at 11:50 on a Friday does not trigger an alert until 50 minutes of the next Monday morning have elapsed (timer pauses outside business hours and during lunch)
  3. Conversations with an active SLA alert are visually highlighted in the inbox (color or badge) and sorted above non-alerted conversations
  4. Agent receives a browser push notification when an SLA alert triggers for a conversation in their squad
  5. Responding to a conversation clears the SLA alert; the highlight disappears from the inbox in real time
**Plans**: 5 plans

Plans:
- [ ] 07-01-PLAN.md — TDD: business-hours elapsed time calculator (SLA-01, SLA-02, SLA-03)
- [ ] 07-02-PLAN.md — Infrastructure: DB migration + CSS tokens + service worker (SLA-04, SLA-05)
- [ ] 07-03-PLAN.md — VPS SLA cron + push fan-out + alert resolution (SLA-01, SLA-03, SLA-05)
- [ ] 07-04-PLAN.md — Push subscription flow + SlaAlertBadge component (SLA-04, SLA-05)
- [ ] 07-05-PLAN.md — Inbox integration: useSlaAlerts hook + highlight wiring + PushPermissionBanner mount (SLA-04)

### Phase 8: Dashboard + Metrics
**Goal**: Leaders and Admins have a metrics dashboard showing squad and agent performance, open conversation volume, and SLA health across configurable time periods
**Depends on**: Phase 7
**Requirements**: DASH-01, DASH-02, DASH-03, DASH-04, DASH-05
**Success Criteria** (what must be TRUE):
  1. Dashboard shows average first-response time per agent and per squad for the selected period
  2. Dashboard shows count of currently open conversations, broken down by squad
  3. Dashboard shows SLA alerts triggered and resolved for the selected period (day / week / month)
  4. Agent ranking table orders agents by average response speed and message volume for the selected period
  5. All dashboard views can be filtered by squad, agent, and date period; filters apply without a page reload
**Plans**: 3 plans

Plans:
- [ ] 08-01-PLAN.md — Install recharts + shadcn chart/skeleton + Postgres RPC migration + dashboard queries module (DASH-01, DASH-02, DASH-03, DASH-04)
- [ ] 08-02-PLAN.md — Dashboard display components: MetricCard, ResponseTimeChart, OpenConvChart, SlaSummaryCard, AgentRankingTable, DashboardFilters (DASH-01..05)
- [ ] 08-03-PLAN.md — Dashboard page wiring + loading skeleton + human verification checkpoint (DASH-01..05)

### Phase 9: Media Message Support
**Goal**: Inbound images, audio, video, and documents from WhatsApp are downloaded from Z-API's temporary URLs, stored in Supabase Storage, and displayed inline in the inbox — keeping the database lightweight
**Depends on**: Phase 4, Phase 5
**Requirements**: MEDIA-01, MEDIA-02, MEDIA-03
**Success Criteria** (what must be TRUE):
  1. An inbound image message displays as an inline thumbnail in the conversation thread; clicking opens the full-size image
  2. An inbound document (PDF, etc.) shows a download link with filename; clicking downloads the file from Supabase Storage
  3. An inbound audio/video message renders a native HTML5 player in the conversation thread
  4. Media files are stored in Supabase Storage (bucket: `media`), not in the database — only the Storage path is saved in the messages table
  5. Z-API temporary URLs are fetched and uploaded to Storage within the webhook processing pipeline; expired URLs do not break the UI
**Plans**: 3 plans

Plans:
- [ ] 09-01-PLAN.md — DB migration: media_type + media_url columns on messages + Storage bucket + types regen + next.config.ts (MEDIA-01, MEDIA-02, MEDIA-03)
- [ ] 09-02-PLAN.md — VPS media upload service + processInboundMessage media detection + ZApiMessagePayload video type (MEDIA-01, MEDIA-02, MEDIA-03)
- [ ] 09-03-PLAN.md — MessageBubble media rendering: image thumbnails, audio/video players, document download links (MEDIA-01, MEDIA-02, MEDIA-03)

## Progress

**Execution Order:**
Phases execute in numeric order: 1 -> 2 -> 3 -> 4 -> 5 -> 6 -> 7 -> 8 -> 9

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Database Foundation | 3/3 | Complete    | 2026-03-26 |
| 2. Authentication | 5/5 | Complete   | 2026-03-26 |
| 3. Squad + Contact Management | 5/5 | Complete   | 2026-03-26 |
| 4. VPS Infrastructure + Webhook Receiver | 2/2 | Complete   | 2026-03-26 |
| 5. Inbox UI + Realtime | 5/5 | Complete   | 2026-03-26 |
| 6. Outbound Message Sending | 4/4 | Complete   | 2026-03-26 |
| 7. SLA Alert System | 5/5 | Complete   | 2026-03-26 |
| 8. Dashboard + Metrics | 3/3 | Complete   | 2026-03-26 |
| 9. Media Message Support | 3/3 | Complete   | 2026-03-26 |
