# Requirements: DigisacSquad

**Defined:** 2026-03-25
**Core Value:** Atendentes veem apenas as conversas dos squads aos quais estão vinculados, garantindo organização e privacidade entre equipes que compartilham o mesmo número de WhatsApp.

## v1 Requirements

### Authentication

- [x] **AUTH-01**: Admin can create user accounts with email and password
- [x] **AUTH-02**: User can log in with email and password
- [x] **AUTH-03**: User session persists across browser refresh (stays logged in)
- [x] **AUTH-04**: Three role levels enforced: Admin, Leader, Agent

### Squad Management

- [x] **SQUD-01**: Admin can create, edit, and delete squads
- [x] **SQUD-02**: Admin can add/remove members to squads
- [x] **SQUD-03**: Admin can assign squad leaders
- [x] **SQUD-04**: Leader can view members of their squad(s)

### Contact Management

- [x] **CONT-01**: Leader/Admin can create contacts with name and phone number
- [x] **CONT-02**: Leader/Admin can edit and delete contacts
- [x] **CONT-03**: Leader/Admin can assign contacts to a default squad
- [x] **CONT-04**: Contact list filterable by squad

### Conversations & Visibility

- [x] **CONV-01**: Conversations belong to a squad (independent of contact's default squad)
- [x] **CONV-02**: Agent sees only conversations from squads they are a member of
- [x] **CONV-03**: Leader sees only conversations from squads they lead
- [x] **CONV-04**: Admin sees all conversations across all squads
- [x] **CONV-05**: Conversation has status: open or closed
- [x] **CONV-06**: Visibility enforced at database level via Supabase RLS

### Inbox UI

- [x] **INBX-01**: Inbox displays conversation list + chat panel (WhatsApp Web layout)
- [x] **INBX-02**: Conversation list filterable by squad
- [x] **INBX-03**: Unread message indicator on conversations
- [x] **INBX-04**: Real-time message updates via Supabase Realtime
- [x] **INBX-05**: Full conversation thread with message history
- [x] **INBX-06**: Search conversations by contact name or message content

### WhatsApp Integration

- [x] **WAPI-01**: Receive WhatsApp messages via Z-API webhook on VPS
- [x] **WAPI-02**: Send WhatsApp messages via Z-API REST API
- [x] **WAPI-03**: Outgoing messages prefixed with agent name (e.g., *Eduardo:* message)
- [x] **WAPI-04**: Incoming messages matched to existing contact by phone number
- [x] **WAPI-05**: New conversations auto-created when unknown contact messages

### SLA Alerts

- [x] **SLA-01**: Alert triggered when conversation has no agent response for 1h of business time
- [x] **SLA-02**: Business hours: Mon-Fri 9:00-12:00 and 13:30-18:00 (BRT)
- [x] **SLA-03**: SLA timer pauses outside business hours and during lunch
- [x] **SLA-04**: Conversations with active SLA alert highlighted in inbox
- [x] **SLA-05**: Browser push notification when SLA alert triggers

### Dashboard

- [x] **DASH-01**: Average response time displayed per squad and per agent
- [x] **DASH-02**: Open conversations count (total and per squad)
- [x] **DASH-03**: SLA alerts triggered per period (day/week/month)
- [x] **DASH-04**: Agent ranking by response speed and message volume
- [x] **DASH-05**: Filters by squad, period, and agent

### Media Messages

- [x] **MEDIA-01**: Inbound images display inline as thumbnails; full-size on click
- [x] **MEDIA-02**: Inbound documents show download link with filename
- [x] **MEDIA-03**: Inbound audio/video render as native HTML5 players
- [ ] **MEDIA-04**: Media files stored in Supabase Storage, only path saved in messages table

## v2 Requirements

### Quick Replies
- **QREP-01**: Agent can use pre-configured quick reply templates
- **QREP-02**: Admin can manage quick reply templates

### Conversation Transfer
- **XFER-01**: Agent can transfer conversation to another squad
- **XFER-02**: Transfer includes optional comment/context

### Customer Satisfaction
- **CSAT-01**: Post-conversation satisfaction survey
- **CSAT-02**: CSAT metrics on dashboard

### Internal Notes
- **NOTE-01**: Agent can add internal notes to conversations (invisible to customer)

## Out of Scope

| Feature | Reason |
|---------|--------|
| Chatbot / automated flows | Product-within-a-product complexity; v1 is human-to-human |
| Multi-channel (Telegram, Instagram) | Each channel doubles integration complexity; nail WhatsApp first |
| Mobile app | PWA with responsive layout covers mobile; native app is separate codebase |
| AI summarization / suggested replies | LLM cost + hallucination risk on customer-facing messages |
| Bulk message / broadcast | Separate product concern (Meta template approval, opt-in management) |
| Self-signup | Internal tool; admin provisions accounts |

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| AUTH-01 | Phase 2 | Complete |
| AUTH-02 | Phase 2 | Complete |
| AUTH-03 | Phase 2 | Complete |
| AUTH-04 | Phase 2 | Complete |
| SQUD-01 | Phase 3 | Complete |
| SQUD-02 | Phase 3 | Complete |
| SQUD-03 | Phase 3 | Complete |
| SQUD-04 | Phase 3 | Complete |
| CONT-01 | Phase 3 | Complete |
| CONT-02 | Phase 3 | Complete |
| CONT-03 | Phase 3 | Complete |
| CONT-04 | Phase 3 | Complete |
| CONV-01 | Phase 1 | Complete |
| CONV-02 | Phase 5 | Complete |
| CONV-03 | Phase 5 | Complete |
| CONV-04 | Phase 5 | Complete |
| CONV-05 | Phase 5 | Complete |
| CONV-06 | Phase 1 | Complete |
| INBX-01 | Phase 5 | Complete |
| INBX-02 | Phase 5 | Complete |
| INBX-03 | Phase 5 | Complete |
| INBX-04 | Phase 5 | Complete |
| INBX-05 | Phase 5 | Complete |
| INBX-06 | Phase 5 | Complete |
| WAPI-01 | Phase 4 | Complete |
| WAPI-02 | Phase 6 | Complete |
| WAPI-03 | Phase 6 | Complete |
| WAPI-04 | Phase 4 | Complete |
| WAPI-05 | Phase 4 | Complete |
| SLA-01 | Phase 7 | Complete |
| SLA-02 | Phase 7 | Complete |
| SLA-03 | Phase 7 | Complete |
| SLA-04 | Phase 7 | Complete |
| SLA-05 | Phase 7 | Complete |
| DASH-01 | Phase 8 | Complete |
| DASH-02 | Phase 8 | Complete |
| DASH-03 | Phase 8 | Complete |
| DASH-04 | Phase 8 | Complete |
| DASH-05 | Phase 8 | Complete |
| MEDIA-01 | Phase 9 | Complete |
| MEDIA-02 | Phase 9 | Complete |
| MEDIA-03 | Phase 9 | Complete |
| MEDIA-04 | Phase 9 | Pending |

**Coverage:**
- v1 requirements: 38 total
- Mapped to phases: 38
- Unmapped: 0

---
*Requirements defined: 2026-03-25*
*Last updated: 2026-03-25 after roadmap creation — all 34 requirements mapped*
