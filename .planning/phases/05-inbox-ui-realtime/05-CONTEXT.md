# Phase 5: Inbox UI + Realtime - Context

**Gathered:** 2026-03-26
**Status:** Ready for planning

<domain>
## Phase Boundary

This phase delivers the core inbox interface — a WhatsApp Web-style layout where agents see and interact with conversations from their squads in real time. Visibility is enforced by RLS at the database layer. Real-time updates use Supabase Broadcast (pushed from VPS). Includes conversation list, chat thread, squad filtering, unread indicators, and search.

</domain>

<decisions>
## Implementation Decisions

### Layout do Inbox
- Split 30% lista / 70% chat — padrão WhatsApp Web
- Estado vazio (sem conversa selecionada): ilustração simples + texto "Selecione uma conversa" no painel direito
- Mobile: só lista, chat abre como página separada (sem split)
- Filtro de squad: dropdown no topo da lista de conversas

### Lista de Conversas
- Info visível por conversa: nome do contato + preview da última mensagem + horário + badge de não lida
- Ordenação: última mensagem recebida (mais recente primeiro)
- Conversa com alerta SLA: background amarelo claro + ícone ⚠ à esquerda do nome
- Ao fechar conversa: desaparece da lista (filtro padrão = conversas abertas)

### Chat / Thread de Mensagens
- Balões de mensagem estilo WhatsApp (contato à esquerda, agente à direita) com horário embaixo
- Nome do agente em negrito acima do balão internamente — no WhatsApp aparece como *Nome:* no início do texto
- Mídia: imagens exibidas inline no balão, documentos como link clicável
- Scroll infinito reverso para histórico (scroll para cima carrega mensagens antigas)

### Realtime & Busca
- Supabase Broadcast (VPS pusha eventos) — sem Postgres Changes (performance)
- Nova mensagem: se conversa está aberta, msg aparece + auto-scroll. Se não, badge na lista
- Busca: barra no topo da lista, busca por nome de contato e conteúdo de mensagem, resultados inline
- Debounce de 300ms na busca

### Claude's Discretion
- Componentes shadcn/ui específicos
- State management approach (Zustand, React context, etc.)
- Estrutura de hooks para Realtime subscriptions
- Implementação de paginação reversa

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/types/database.ts` — tipos TypeScript das tabelas (conversations, messages, contacts, squads, squad_members)
- `createClient` from `@/lib/supabase/server` — server-side Supabase client factory (Fase 2)
- `supabase.rpc('get_my_profile')` — database function para obter perfil do usuário logado (retorna array, usar `[0]`)
- Middleware de autenticação e proteção de rotas (Fase 2)
- Sidebar com navegação por role (Fase 2) — sem aba Contacts (removida)
- Squad CRUD com member management (Fase 3) — Contact CRUD removido, contatos são criados automaticamente via webhook
- Foreign key pattern: `profiles!squad_members_profile_fkey(user_id, full_name)` para joins em squad_members

### Established Patterns
- Supabase como backend (PostgreSQL + Auth + Realtime)
- RLS policies enforçando visibilidade por squad
- shadcn/ui + Tailwind para componentes
- Next.js App Router com route groups
- Server components usam `createClient` de `@/lib/supabase/server` (NÃO `createServerClient` manual)
- Role do usuário obtido via `supabase.rpc('get_my_profile')` (NÃO query direta na tabela profiles)

### Integration Points
- `/inbox` route dentro do `(protected)` layout
- Supabase Realtime Broadcast channel para updates
- VPS webhook receiver (Fase 4) pusha mensagens que o inbox consome
- Squad filter usa squads do usuário logado (via squad_members)

</code_context>

<specifics>
## Specific Ideas

- O inbox é a tela principal do sistema — `/inbox` é o redirect após login
- Visibilidade por squad é enforçada pelo RLS, não por filtros no frontend
- O VPS (Fase 4) faz broadcast quando recebe mensagem — o inbox escuta via Supabase Realtime channel
- Admin vê todos os squads no filtro; agente/líder vê apenas os seus

</specifics>

<deferred>
## Deferred Ideas

- Envio de mensagens (Fase 6 — esta fase é read-only)
- Alertas SLA visuais (Fase 7 — esta fase só prepara o highlight visual)
- Notificações push do navegador (Fase 7)
- Quick replies / respostas rápidas (v2)

</deferred>
