# DigisacSquad

## What This Is

Sistema interno de atendimento ao cliente via WhatsApp, segmentado por squads. Permite que múltiplos atendentes compartilhem um único número de WhatsApp, com visibilidade restrita por squad. Cada mensagem enviada é prefixada com o nome do atendente. Inclui alertas de SLA e dashboard de métricas.

## Core Value

Atendentes veem apenas as conversas dos squads aos quais estão vinculados, garantindo organização e privacidade entre equipes que compartilham o mesmo número de WhatsApp.

## Requirements

### Validated

(None yet — ship to validate)

### Active

- [ ] Login com email/senha
- [ ] Três níveis de acesso: Admin, Líder de Squad, Atendente
- [ ] CRUD de squads com atribuição de membros e líderes
- [ ] CRUD de contatos com vinculação a squads
- [ ] Conversas pertencem ao squad (independente do contato)
- [ ] Visibilidade restrita: atendente vê só conversas dos seus squads
- [ ] Inbox estilo WhatsApp Web com filtro por squad
- [ ] Recebimento de mensagens WhatsApp via webhook Z-API
- [ ] Envio de mensagens WhatsApp via REST Z-API
- [ ] Nome do atendente prefixado nas mensagens enviadas (ex: *Eduardo:* Mensagem)
- [ ] Alertas de não resposta após 1h de tempo útil (seg-sex 9h-12h, 13:30-18h)
- [ ] Dashboard com métricas: tempo médio de resposta, conversas abertas, alertas disparados, volume de mensagens, ranking de atendentes
- [ ] Supabase Realtime para atualização em tempo real do inbox

### Out of Scope

- Chatbot / fluxos automáticos — complexidade desnecessária para v1
- Múltiplos canais (Telegram, Instagram, etc.) — apenas WhatsApp
- App mobile — web-first, uso interno
- Avaliação de atendimento (NPS/CSAT) — pode ser v2
- Transferência de conversa entre squads — pode ser v2

## Context

- Empresa dividida em squads, cada squad atende um grupo de clientes
- Todos usam um único número de WhatsApp compartilhado
- Hoje usam o Digisac (plataforma comercial) e querem sistema próprio
- Contatos têm squad padrão mas a lista é dinâmica (entradas/saídas de clientes)
- Um contato pode ter conversas em squads diferentes
- Horário comercial: seg-sex, 9:00-12:00 e 13:30-18:00
- Alertas de SLA contam apenas tempo útil (pausa no almoço e fora do expediente não conta)

## Constraints

- **Stack**: Next.js (App Router) — decisão do usuário
- **Hosting**: Vercel (frontend/API) + VPS Hostinger (webhooks/cron)
- **Database**: Supabase (PostgreSQL + Auth + Realtime)
- **WhatsApp**: Z-API (webhooks + REST)
- **Auth**: Supabase Auth com email/senha, admin cria contas

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Next.js App Router | Preferência do usuário, full-stack em uma stack | — Pending |
| Supabase para DB + Auth + Realtime | Cobre 3 necessidades em um serviço, simplifica arquitetura | — Pending |
| Z-API para WhatsApp | API brasileira, simples de integrar, boa para uso interno | — Pending |
| VPS Hostinger para webhooks + cron | Vercel serverless não ideal para cron; VPS garante URL fixa para Z-API | — Pending |
| Conversa pertence ao squad, não ao contato | Permite mesmo contato em squads diferentes, mais flexível | — Pending |
| Alerta SLA com tempo útil | 1h sem resposta contando apenas horário comercial, pausa no almoço | — Pending |

---
*Last updated: 2026-03-25 after initialization*
