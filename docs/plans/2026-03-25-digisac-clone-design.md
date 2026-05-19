# DigisacSquad — Design Document

> Sistema interno de atendimento WhatsApp segmentado por squads

## Stack

| Serviço | Função |
|---|---|
| **Vercel** | Next.js App Router (UI + API routes) |
| **VPS Hostinger** | Worker de webhooks Z-API + cron de alertas SLA |
| **Supabase** | PostgreSQL + Auth (email/senha) + Realtime |
| **Z-API** | Integração WhatsApp (webhooks + REST) |

## Modelo de Dados

### users
| Campo | Tipo | Descrição |
|---|---|---|
| id | uuid | PK |
| email | text | Único |
| name | text | Nome exibido nas mensagens |
| role | enum | admin, leader, agent |
| created_at | timestamp | |
| updated_at | timestamp | |

> Autenticação gerenciada pelo Supabase Auth. Senha não fica no schema — Supabase cuida.

### squads
| Campo | Tipo | Descrição |
|---|---|---|
| id | uuid | PK |
| name | text | Nome do squad |
| description | text | Descrição opcional |
| created_at | timestamp | |

### squad_members
| Campo | Tipo | Descrição |
|---|---|---|
| user_id | uuid | FK → users |
| squad_id | uuid | FK → squads |
| role | enum | leader, agent |

> Composto PK (user_id, squad_id). Um usuário pode estar em múltiplos squads.

### contacts
| Campo | Tipo | Descrição |
|---|---|---|
| id | uuid | PK |
| name | text | Nome do contato |
| phone | text | Telefone (formato internacional) |
| squad_id | uuid | FK → squads (squad padrão) |
| created_at | timestamp | |
| updated_at | timestamp | |

### conversations
| Campo | Tipo | Descrição |
|---|---|---|
| id | uuid | PK |
| contact_id | uuid | FK → contacts |
| squad_id | uuid | FK → squads (independente do contato) |
| assigned_to | uuid | FK → users (nullable) |
| status | enum | open, closed |
| last_message_at | timestamp | |
| created_at | timestamp | |

> A conversa pertence ao squad, não ao contato. Um contato pode ter conversas em squads diferentes.

### messages
| Campo | Tipo | Descrição |
|---|---|---|
| id | uuid | PK |
| conversation_id | uuid | FK → conversations |
| sender_type | enum | contact, agent, system |
| sender_id | uuid | FK → users (quando agent) |
| content | text | Corpo da mensagem |
| media_url | text | URL de mídia (nullable) |
| zapi_message_id | text | ID da Z-API (nullable) |
| created_at | timestamp | |

### sla_alerts
| Campo | Tipo | Descrição |
|---|---|---|
| id | uuid | PK |
| conversation_id | uuid | FK → conversations |
| triggered_at | timestamp | Quando o alerta disparou |
| resolved_at | timestamp | Quando foi respondido (nullable) |

## Regras de Visibilidade

| Role | Vê conversas de |
|---|---|
| **Admin** | Todos os squads |
| **Líder** | Squads que lidera |
| **Atendente** | Squads que está vinculado |

Aplicado em **duas camadas**: query no banco (RLS do Supabase) + middleware na API.

## Arquitetura e Fluxo de Dados

### Mensagem recebida (cliente → atendente)
1. Cliente envia mensagem no WhatsApp
2. Z-API dispara webhook POST para VPS Hostinger
3. VPS identifica contato pelo telefone, localiza conversa/squad, salva no Supabase
4. Supabase Realtime notifica o frontend do atendente

### Mensagem enviada (atendente → cliente)
1. Atendente digita e envia no painel
2. API Route (Vercel) prefixa o nome do atendente: `*Eduardo:* Mensagem aqui`
3. Chama Z-API REST para enviar no WhatsApp
4. Salva mensagem no Supabase

### Cron de alertas SLA (VPS)
- Executa a cada 5 minutos durante horário comercial
- **Horário comercial:** seg-sex, 9:00–12:00 e 13:30–18:00
- **Regra:** conversa aberta com última mensagem do contato sem resposta do agente há ≥ 1 hora (tempo útil — pausa no almoço e fora do expediente não conta)
- Gera registro em `sla_alerts` → Supabase Realtime exibe no painel

## Telas

### Login
- Email/senha via Supabase Auth
- Redirect para Inbox após login

### Inbox (tela principal)
```
┌──────────────────────────────────────────────────┐
│  Logo    🔔 Alertas              Nome ▼          │
├─────────────┬────────────────────────────────────┤
│ [Squad A ▼] │  João da Silva         11:32       │
│             │  ┌─────────────────────────────┐   │
│ 🔍 Buscar   │  │ Olá, preciso de ajuda       │   │
│             │  │                     11:30   │   │
│ ● Maria     │  │                             │   │
│   Última ms │  │     *Eduardo:* Claro! ──┐   │   │
│             │  │     Em que posso ajudar? │   │   │
│ ● Carlos    │  │                   11:32  │   │   │
│   Última ms │  └─────────────────────────────┘   │
│             │                                    │
│ ⚠ Pedro     │  ┌─────────────────────────────┐   │
│   1h s/resp │  │ Digite sua mensagem...  📎 ➤│   │
│             │  └─────────────────────────────┘   │
├─────────────┴────────────────────────────────────┤
│  💬 Inbox  │  👥 Contatos  │  📊 Dashboard      │
└──────────────────────────────────────────────────┘
```

- Layout estilo WhatsApp Web (lista + chat)
- Filtro por squad no topo da lista de conversas
- Conversas com alerta 1h destacadas (⚠)
- Nome do atendente prefixado em negrito nas mensagens enviadas

### Contatos (Líder/Admin)
- Lista de contatos com busca e filtro por squad
- Adicionar, editar, remover contatos
- Atribuir contato a squad

### Squads (Admin)
- Criar/editar squads
- Adicionar/remover membros
- Definir líderes

### Usuários (Admin)
- Criar contas (email/senha)
- Definir role (admin, leader, agent)
- Ativar/desativar

### Dashboard (Líder/Admin)
| Métrica | Descrição |
|---|---|
| Tempo médio de resposta | Por squad e por atendente |
| Conversas abertas | Total e por squad |
| Alertas disparados (1h) | Quantidade por dia/semana |
| Mensagens por período | Volume enviado/recebido |
| Ranking de atendentes | Velocidade e volume de resposta |

Filtros: por squad, por período (dia/semana/mês), por atendente.
