# Contributing

Obrigado por contribuir! Este guia cobre o setup local, ciclo de desenvolvimento e como abrir PRs que mergeam rápido.

## Setup local

Pré-requisitos:

- **Node.js 22+** (a CI usa `node-version: 22`)
- **npm** (vem com Node)
- Acesso ao Supabase do projeto (pra rodar contra dados reais) ou um projeto Supabase próprio (pra dev isolado)

```bash
# 1. Clone
git clone https://github.com/IA-AVANT/Digisac.git
cd Digisac

# 2. Instale (configura husky pre-commit automaticamente)
npm install
cd vps && npm install && cd ..

# 3. Configure env
cp .env.example .env.local
# Preencha os valores — veja .env.example para o que cada variável faz

# 4. Rode em dev
npm run dev
```

## Estrutura do repo

```
.
├── src/                  # Next.js app (frontend + API routes)
│   ├── app/              # Páginas e API routes (App Router)
│   ├── components/       # Componentes React
│   ├── lib/              # Helpers, integrações, queries Supabase
│   └── actions/          # Server actions
├── vps/                  # Worker que roda no VPS (PM2)
│   ├── src/services/     # Lógica do webhook Z-API, crons, integrações
│   ├── src/cron/         # Jobs agendados
│   └── deploy.sh         # Deploy script (build → ship → health check → rollback)
├── supabase/migrations/  # Schema migrations
├── docs/                 # Runbooks operacionais e documentação
└── .github/              # CI workflows, PR template, dependabot
```

## Ciclo de desenvolvimento

### Antes de codar

- Confira o PR template em `.github/PULL_REQUEST_TEMPLATE.md` — ele lista tudo que vai ser revisado
- Se for adicionar env var, **já adicione em `.env.example`** com comentário
- Se for criar cron novo no VPS, siga o [padrão `isRunning` guard + sleep entre páginas](docs/security/secret-rotation.md) (template em `vps/src/cron/outboundRetry.ts`)

### Enquanto coda

- O pre-commit hook roda `eslint --fix` em arquivos staged automaticamente. Se algo for inalcançavel, conserte antes de commitar
- Use `rtk` (Rust Token Killer) para reduzir tokens em comandos longos: `rtk git status`, `rtk npm test`, etc.

### Checagens antes do PR

```bash
# App
npx tsc --noEmit       # type check
npm run lint           # eslint
npm test               # vitest (203+ tests)

# VPS worker
cd vps
npx tsc --noEmit
npm test               # 228+ tests
```

Todos devem passar 100% antes de abrir o PR. O CI roda os mesmos comandos.

### Abrindo o PR

```bash
git checkout -b feat/minha-feature   # ou fix/, chore/, perf/, refactor/, docs/, test/
# ... commits atômicos com mensagens claras ...
git push -u origin feat/minha-feature
gh pr create --base master
```

- O PR template aparece automaticamente
- Preencha **risco** (🟢/🟡/🔴) e **test plan** com cuidado — é o que orienta a revisão
- PRs pequenos (1 concern, idealmente <300 linhas) mergem mais rápido

### Após o merge

- **VPS**: se mexeu em `vps/`, rode `./vps/deploy.sh` da raiz do repo
- **Vercel**: deploy é automático no merge para `master`, mas o domínio `elevax.net.br` **não auto-segue**. Depois do auto-deploy:
  ```bash
  vercel alias set https://digisac-<NEW-DEPLOY-ID>-i9automations-projects.vercel.app elevax.net.br
  vercel alias set https://digisac-<NEW-DEPLOY-ID>-i9automations-projects.vercel.app www.elevax.net.br
  ```
- **Migrations**: se adicionou `supabase/migrations/*.sql`, aplique em produção via Supabase Studio ou `supabase db push` com cuidado

## Padrões de código

- TypeScript estrito — evite `any`, prefira `unknown` + narrow types
- Componentes React em PascalCase, hooks em `useFoo`
- API routes em `kebab-case` no path, mas a função handler é `POST`/`GET` etc.
- Server-side: nunca importe de `@/lib/supabase/server` em código que roda no browser
- Não commit secrets — `.env*` já está no `.gitignore`

## Padrões de commit

Seguimos [Conventional Commits](https://www.conventionalcommits.org):

- `feat(escopo): adiciona X` — funcionalidade nova
- `fix(escopo): corrige X` — bug fix
- `perf(escopo): melhora performance de X`
- `refactor(escopo): extrai X para módulo próprio`
- `chore(escopo): atualiza dependências`
- `docs(escopo): documenta X`
- `test(escopo): cobre X com testes`

O escopo é tipicamente `app`, `vps`, `inbox`, `monday`, `elevater`, `auth`, `repo`, `ci`, `deps`, etc.

## Padrões operacionais (já existem)

- **Cron com paginação externa**: sempre `isRunning` guard no nível do cron + `await wait(500)` entre páginas. Veja `vps/src/cron/outboundRetry.ts` e [docs/security/secret-rotation.md](docs/security/secret-rotation.md) para contexto.
- **Migrations idempotentes**: use `do $$ ... $$` blocks com existence checks. Migrations rodam contra prod já populada.
- **Webhook handlers nunca lançam**: o caller engole pra não derrubar o worker. Logue o erro com contexto suficiente para debug.
- **Z-API events que ignoramos por padrão**: edits e deletes às vezes não chegam — não confie cegamente no realtime stream para reconciliar estado.

## Onde pedir ajuda

- GitHub issues: bugs e feature requests
- Email: inoveautomations@gmail.com (operações e questões de segurança — veja [SECURITY.md](SECURITY.md))

## Code of conduct

Seja respeitoso, construtivo e foque no código. Comportamento abusivo resulta em ban do repositório.
