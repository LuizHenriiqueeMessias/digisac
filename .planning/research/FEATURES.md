# Feature Research

**Domain:** WhatsApp multi-agent customer service platform with squad-based segmentation
**Researched:** 2026-03-25
**Confidence:** HIGH (cross-referenced Digisac, Zenvia, Take Blip, WATI, DelightChat, Kommunicate, and community sources)

---

## Feature Landscape

### Table Stakes (Users Expect These)

Features users assume exist. Missing these = product feels incomplete or broken.

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Shared inbox (multi-agent) | Every competitor has it; single-person WhatsApp Web is the alternative users are escaping | MEDIUM | Core abstraction: conversation belongs to a team, not a phone |
| Conversation assignment to agent | Without this, everyone is responsible = no one is responsible | LOW | Can be manual-first, then auto later |
| Real-time message delivery (WebSocket/Realtime) | WhatsApp is synchronous by nature; polling feels broken | MEDIUM | Supabase Realtime covers this; must handle reconnects |
| Conversation status (open / pending / resolved) | Agents need to know what's done and what needs action | LOW | Three states suffice for v1; avoid over-engineering with sub-states |
| Message history / full conversation thread | Agents frequently pick up mid-conversation; context is mandatory | LOW | Paginated load with infinite scroll is the expected UX |
| Contact list with basic info | Who is this person? Name, number, last contact — minimum viable context | LOW | Digisac confirms: Aba Contatos is a primary tab |
| Inbox filters (by status, by team/squad) | Without filters, inbox becomes unusable past ~20 conversations | LOW | Filter by status + squad covers 90% of use cases |
| Unread / notification indicators | Visual badge and browser sound alert on new message | LOW | Standard browser Notification API + visual red dot |
| Quick replies / canned responses | Agents type the same things dozens of times per day | LOW | Slash-command UX (`/`) is the industry standard |
| Role-based access (admin, supervisor, agent) | Data privacy and operational control require permission tiers | MEDIUM | Three levels: Admin, Squad Leader, Agent — maps exactly to PROJECT.md |
| Agent name prefix on outbound messages | WhatsApp shows one number; customers need to know who they're talking to | LOW | Format `*Name:* message` — already in PROJECT.md requirements |
| Basic metrics dashboard | Managers need visibility without reading raw data | MEDIUM | Response time, open conversations, volume per agent |
| SLA / response time alerts | 1h without response is a missed customer; managers need a signal | MEDIUM | Business-hours-aware timer is non-trivial; count only seg-sex 9-12, 13:30-18 |
| Conversation search | Agents need to find past conversations; ctrl+F on a list doesn't scale | LOW | Full-text search on message body + contact name |

### Differentiators (Competitive Advantage)

Features that set the product apart. Not required to exist, but create clear competitive advantage.

| Feature | Value Proposition | Complexity | Notes |
|---------|-------------------|------------|-------|
| Squad-scoped visibility | Agents see only their squad's conversations on a shared number — no cross-team data leakage | HIGH | Core differentiator vs. generic platforms; requires RLS at DB level, not just UI filtering |
| Business-hours-aware SLA timer | Alerts don't fire at 2am for a message sent at 11:50pm; lunch pause doesn't penalize agents | MEDIUM | Competitor platforms typically use wall-clock time; this is operationally correct |
| Conversation-belongs-to-squad (not contact) | Same contact can have parallel conversations in different squads without merging | MEDIUM | Generic CRMs link threads to contacts; this model is more flexible for internal teams |
| Agent performance ranking | Leaderboard-style view motivates agents and gives leads visibility into productivity | LOW | Requires response time data already collected for SLA; rendering is trivial |
| Zero-chatbot simplicity | No flow builder, no bot config, no "AI setup" — pure human-to-human | LOW | Deliberately removing complexity is a differentiator for internal tools; reduces onboarding time to minutes |
| Admin-managed account creation | No self-signup, no email verification flows; admin provisions accounts | LOW | Appropriate for internal tools; reduces misuse risk |

### Anti-Features (Commonly Requested, Often Problematic)

Features that seem good but create problems for this specific product.

| Feature | Why Requested | Why Problematic | Alternative |
|---------|---------------|-----------------|-------------|
| Chatbot / automated flows | Every competitor has it; managers assume it's needed | Adds a flow-builder UI, state machine complexity, and testing surface that dwarfs everything else in scope; v1 hypothesis is unproven | Add canned responses and quick replies instead; handle FAQs with human speed |
| Multi-channel (Telegram, Instagram, email) | "While we're at it..." scope creep | Each channel has different threading semantics, rate limits, and APIs; adding one channel doubles integration complexity | Nail WhatsApp first; abstract channels later if needed |
| Mobile app (iOS/Android) | Agents want to work from phones | Native app = separate codebase, App Store review cycles, push notification infrastructure; internal tools rarely need this | PWA with responsive layout covers mobile use without native overhead |
| NPS / CSAT post-conversation surveys | Looks useful on dashboards | Requires end-of-conversation detection, template message approval from Meta, and response collection flow; adds 2-3 weeks | Collect informal feedback in squad meetings for v1 |
| Conversation transfer between squads | Agents encounter "wrong squad" conversations | Transfers create ambiguity about ownership, notification storms, and history gaps if not done carefully | In v1: agent notifies the correct squad via internal note; formal transfer can be v2 |
| AI summarization / suggested replies | Trendy feature in 2025 | LLM latency + cost + hallucination risk on customer-facing messages; requires prompt engineering and human review workflow | Save for v2 when volume justifies the infrastructure cost |
| Bulk message / broadcast campaigns | Digisac and Zenvia offer this | Broadcast is a separate product concern (Meta template approval, opt-in management, send-rate throttling); contaminates the inbox data model | Keep inbox and broadcast as separate products |
| Real-time typing indicators | Polished UX detail | Z-API does not expose typing status for received messages; implementing this would require a custom workaround with no reliable signal | Mark messages as read on open; that's the signal |

---

## Feature Dependencies

```
Auth (login + roles)
    └──requires──> All other features (nothing works without identity)

Squad CRUD
    └──requires──> Auth
    └──enables──>  Squad-scoped visibility
                       └──requires──> RLS policies in Supabase

Contact CRUD
    └──requires──> Auth
    └──enables──>  Conversation inbox (conversations need a contact)

WhatsApp receive (Z-API webhook)
    └──requires──> Contact CRUD (to attach incoming msg to contact)
    └──enables──>  Shared inbox, real-time updates

WhatsApp send (Z-API REST)
    └──requires──> Auth (only assigned agents should send)
    └──requires──> Conversation exists (can't send without context)
    └──enables──>  Agent name prefix (applied at send time)

Inbox (conversation list + thread view)
    └──requires──> WhatsApp receive + send
    └──requires──> Squad-scoped visibility
    └──enables──>  SLA timer (timer starts on last inbound message)

SLA Alert system
    └──requires──> Inbox + business-hours calendar
    └──requires──> Cron job (VPS Hostinger) — not Vercel serverless

Dashboard / metrics
    └──requires──> Inbox (needs event data to aggregate)
    └──requires──> SLA Alert system (alert counts are a key metric)

Quick replies
    └──requires──> Inbox send UI
    └──enhances──> Agent response speed (reduces time per message)
```

### Dependency Notes

- **Auth requires everything:** No feature is safe to build before the role model (Admin / Leader / Agent) is locked; changing roles mid-build breaks RLS policies.
- **Squad visibility requires RLS, not UI filters:** If visibility is enforced only in the frontend, a motivated agent can bypass it via direct API calls. Supabase Row Level Security is the correct enforcement layer.
- **SLA timer requires cron on VPS:** Vercel serverless functions have a maximum execution timeout and no persistent scheduler. The SLA check job must live on the Hostinger VPS to fire reliably every few minutes.
- **Dashboard requires inbox event data:** Metrics are derived from conversation events (opened, first-replied, closed). These events must be stored as the inbox is built, or the dashboard has nothing to aggregate.
- **WhatsApp send conflicts with broadcast:** The inbox send path (single conversation) and broadcast path (bulk template) have different Z-API endpoints, rate limits, and Meta policy requirements. Mixing them in one data model creates bugs.

---

## MVP Definition

### Launch With (v1)

Minimum viable product — what's needed to replace Digisac for this team.

- [ ] Auth with three roles (Admin, Leader, Agent) — without this nothing else is safe
- [ ] Squad CRUD with member assignment — core organizational unit
- [ ] Contact CRUD with default squad assignment — who we talk to
- [ ] WhatsApp receive via Z-API webhook — inbound messages land in the system
- [ ] WhatsApp send via Z-API REST with agent name prefix — agents can reply
- [ ] Inbox with squad-scoped visibility (Supabase RLS) — each agent sees only their squads
- [ ] Conversation status (open / resolved) — operational hygiene
- [ ] Supabase Realtime for live inbox updates — without this the inbox feels like email
- [ ] SLA alert: flag conversations with no response after 1h business time — the stated operational pain point
- [ ] Dashboard with: open conversations, avg response time, alerts fired, message volume, agent ranking — management visibility

### Add After Validation (v1.x)

Features to add once core is working and the team has adopted the tool.

- [ ] Quick replies / canned responses — trigger: agents complaining about repetitive typing
- [ ] Conversation search — trigger: inbox grows past ~200 historical conversations
- [ ] Inbox filters beyond squad (by status, by date range) — trigger: multiple squads are active simultaneously
- [ ] Internal notes (agent-only comments on a conversation) — trigger: squad leads ask for coordination tools

### Future Consideration (v2+)

Features to defer until product-market fit is established.

- [ ] Conversation transfer between squads — needs ownership model refinement first
- [ ] NPS/CSAT surveys — needs Meta template approval workflow
- [ ] Mobile-optimized PWA — defer until agents request it
- [ ] AI suggested replies / summarization — needs message volume data to justify cost
- [ ] Chatbot / automated flows — fundamentally different product scope

---

## Feature Prioritization Matrix

| Feature | User Value | Implementation Cost | Priority |
|---------|------------|---------------------|----------|
| Auth + roles | HIGH | MEDIUM | P1 |
| Squad CRUD | HIGH | LOW | P1 |
| Contact CRUD | HIGH | LOW | P1 |
| WhatsApp receive (webhook) | HIGH | MEDIUM | P1 |
| WhatsApp send (REST) | HIGH | LOW | P1 |
| Agent name prefix | HIGH | LOW | P1 |
| Inbox with squad visibility + RLS | HIGH | HIGH | P1 |
| Supabase Realtime inbox | HIGH | MEDIUM | P1 |
| SLA alert (business-hours-aware) | HIGH | MEDIUM | P1 |
| Dashboard / metrics | HIGH | MEDIUM | P1 |
| Quick replies | MEDIUM | LOW | P2 |
| Conversation search | MEDIUM | LOW | P2 |
| Internal notes | MEDIUM | LOW | P2 |
| Advanced inbox filters | MEDIUM | LOW | P2 |
| Conversation transfer | MEDIUM | MEDIUM | P3 |
| CSAT surveys | LOW | HIGH | P3 |
| Mobile PWA | LOW | MEDIUM | P3 |
| AI suggestions | LOW | HIGH | P3 |

**Priority key:**
- P1: Must have for launch — without this the tool cannot replace Digisac
- P2: Should have, add when possible — improves daily UX but not blockers
- P3: Nice to have, future consideration

---

## Competitor Feature Analysis

Platforms compared: Digisac, Zenvia, Take Blip, WATI, DelightChat.

| Feature | Digisac | Zenvia | Take Blip | Our Approach |
|---------|---------|--------|-----------|--------------|
| Multi-agent shared inbox | Yes | Yes | Yes | Yes — scoped by squad |
| Department / team segmentation | Yes (departments) | Yes | Yes (teams) | Yes — squads with RLS |
| Conversation assignment | Yes (manual + auto) | Yes | Yes (rules-based) | Manual v1, auto v2 |
| Real-time updates | Yes | Yes | Yes | Supabase Realtime |
| SLA / response alerts | Yes (wall-clock) | Yes | Yes | Business-hours-aware (differentiator) |
| Chatbot / automation | Yes — full flow builder | Yes — AI-heavy | Yes — flagship feature | Deliberately excluded from v1 |
| Multi-channel | Yes — WhatsApp, Insta, Telegram, email | Yes — full omnichannel | Yes | WhatsApp only (focus) |
| Analytics dashboard | Yes | Yes — AI-driven | Yes | Basic metrics + agent ranking |
| Quick replies | Yes | Yes | Yes | v1.x |
| Mobile app | Yes | Yes | Yes | Not planned (web-first) |
| CRM / contact history | Yes | Yes — full CRM | Yes | Lightweight contacts + conversation history |
| Agent visibility scoping | No — all agents see all | No | No | Core differentiator |
| Per-squad conversation ownership | No | No | No | Core differentiator |

---

## Sources

- [Digisac Manual — Chat de Atendimento](https://digisac.gitbook.io/manual-digisac-2-0/chat-de-atendimento)
- [Digisac Platform Overview](https://digisac.com.br/en/digisac-i-plataforma-de-atendimento-multicanal-english/)
- [Zenvia Customer Cloud Features](https://zenvia.com/en/whatsapp/)
- [WhatsApp Shared Inbox: Routing, Roles, and SLAs — Kommunicate](https://www.kommunicate.io/blog/whatsapp-shared-inbox/)
- [7 Best WhatsApp Multiple Agent Platforms in 2025 — DelightChat](https://www.delightchat.io/blog/whatsapp-multiple-agent)
- [What is a Multi-agent Inbox for WhatsApp — Aurora Inbox](https://www.aurorainbox.com/en/2026/02/03/what-is-inbox-multiagent/)
- [Best WhatsApp Customer Service Tools for 2025 — Aurora Inbox](https://www.aurorainbox.com/en/2026/01/29/best-whatsapp-customer-service-tools/)
- [10 Best WhatsApp CRM Systems in 2026 — ChatMaxima](https://chatmaxima.com/blog/10-best-whatsapp-crm-systems-2026/)
- [WhatsApp-first Anti-Patterns — DEV Community](https://dev.to/fullagenticstack/fullagenticstack-top-10-whatsapp-first-anti-patterns-2ddd)
- [Common WhatsApp Automation Mistakes — AutoChat](https://createautochat.com/common-whatsapp-automation-mistakes-and-how-to-fix-them/)
- [Agent Collision Detection — LiveAgent](https://www.liveagent.com/features/agent-collision-detection/)

---
*Feature research for: WhatsApp customer service platform with squad-based segmentation*
*Researched: 2026-03-25*
