# Phase 2: Authentication - Context

**Gathered:** 2026-03-26
**Status:** Ready for planning

<domain>
## Phase Boundary

This phase delivers the complete authentication system: login page, session management, role-based access control, admin user creation, and protected route middleware. After this phase, every route is protected and roles are enforced.

</domain>

<decisions>
## Implementation Decisions

### Login Page UX
- Layout centralizado simples — logo + form no centro da tela
- Erros de login mostrados inline abaixo do form: "Email ou senha incorretos" — sem especificar qual campo
- Após login bem-sucedido, redirect para /inbox (tela principal)

### Admin Panel — Criar Usuários
- Página `/admin/users` com tabela de usuários + botão "Novo" que abre modal
- Admin define senha inicial e entrega ao usuário (sem fluxo de convite por email)
- Campos do cadastro: nome, email, senha, role (dropdown: admin/leader/agent)

### Proteção de Rotas
- Middleware do Next.js redireciona para /login se sem sessão válida
- Middleware verifica role; acesso negado retorna página 403 com mensagem "Sem permissão"
- Sidebar fixa à esquerda com itens visíveis por role — admin vê tudo, leader vê inbox + contatos + dashboard, agent vê só inbox

### Claude's Discretion
- Componentes de UI library (shadcn/ui recomendado pela pesquisa)
- Estrutura de pastas do Next.js App Router
- Implementação específica do Supabase Auth (signUp, signInWithPassword)
- Estilização e cores (Tailwind)

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/types/database.ts` — TypeScript types gerados do schema (profiles table com role enum)
- `supabase/migrations/` — 3 migration files com schema completo
- `package.json` — Supabase CLI já instalado

### Established Patterns
- Supabase como backend (PostgreSQL + Auth + Realtime)
- RLS policies já criadas — role vem de `profiles.role`, não JWT metadata

### Integration Points
- Supabase Auth para signUp/signIn/signOut
- `profiles` table para armazenar role e nome do usuário
- Middleware do Next.js para proteção de rotas
- Layout root para sidebar de navegação

</code_context>

<specifics>
## Specific Ideas

- Login page deve ser minimalista — ferramenta interna, sem marketing
- Admin cria conta via Supabase Auth admin API (service_role key no server-side)
- Role é armazenado na tabela `profiles`, não nos JWT claims

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope

</deferred>
