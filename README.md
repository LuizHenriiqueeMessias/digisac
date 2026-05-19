# Digisac

![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-149ECA?style=for-the-badge&logo=react&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?style=for-the-badge&logo=supabase&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)
![Private](https://img.shields.io/badge/Visibility-Private-6F42C1?style=for-the-badge&logo=github&logoColor=white)

## Visao geral

Digisac - Node.js, TypeScript, Next.js, React

Este repositorio foi organizado para manter o codigo-fonte, configuracoes e documentacao principal do projeto **Digisac**. O snapshot publicado remove dependencias instaladas, builds locais, caches e arquivos de ambiente reais para manter o repositorio limpo e seguro.

## Status do projeto

| Campo | Valor |
| --- | --- |
| Repositorio | `digisac` |
| Pasta local original | `IA-AVANT/Digisac` |
| Visibilidade | Privado |
| Producao | [https://app.vercel.app/api/webhook`](https://app.vercel.app/api/webhook`) |
| Stack detectada | Node.js, TypeScript, Next.js, React, Supabase, Tailwind CSS, Fastify, Docker, Vercel |

## Stack e arquitetura

| Camada | Tecnologias detectadas |
| --- | --- |
| Aplicacao | Node.js, TypeScript, Next.js, React, Supabase, Tailwind CSS, Fastify, Docker, Vercel |
| Deploy | Vercel/configuracao por vercel.json |
| Banco/Backend as a Service | Supabase |
| Containerizacao | Docker/Docker Compose |

## Estrutura principal

- `.github` - dir
- `.husky` - dir
- `.planning` - dir
- `docs` - dir
- `public` - dir
- `scripts` - dir
- `src` - dir
- `supabase` - dir
- `vps` - dir
- `.editorconfig` - file
- `.env.example` - file
- `.gitattributes` - file
- `.gitignore` - file
- `.mcp.json` - file
- `components.json` - file
- `CONTRIBUTING.md` - file
- `eslint.config.mjs` - file
- `jest.config.ts` - file

## Pacotes e workspaces

| Caminho | Pacote |
| --- | --- |
| `package.json` | `digisac-squad` |
| `vps\package.json` | `digisac-webhook` |

## Como rodar localmente

`ash
npm install
`

Depois da instalacao, confira os scripts disponiveis abaixo e crie um arquivo `.env` local com base nos exemplos versionados.

## Scripts conhecidos

| Script | Comando | Escopo |
| --- | --- | --- |
| `predev` | `node scripts/repair-quick-lru.mjs` | root |
| `dev` | `next dev --turbopack` | root |
| `prebuild` | `node scripts/repair-quick-lru.mjs` | root |
| `build` | `next build` | root |
| `prestart` | `node scripts/repair-quick-lru.mjs` | root |
| `start` | `next start` | root |
| `lint` | `eslint .` | root |
| `test` | `vitest run` | root |
| `postinstall` | `node scripts/repair-quick-lru.mjs` | root |
| `prepare` | `husky` | root |
| `db:types` | `supabase gen types --lang=typescript --project-id "$SUPABASE_PROJECT_ID" > src/types/database.ts` | root |
| `db:push` | `supabase db push` | root |

## Variaveis de ambiente

- `NEXT_PUBLIC_SUPABASE_URL (.env.example)`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY (.env.example)`
- `SUPABASE_SERVICE_ROLE_KEY (.env.example)`
- `SUPABASE_URL (.env.example)`
- `DIGISAC_WEBHOOK_API_URL (.env.example)`
- `NEXT_PUBLIC_API_URL (.env.example)`
- `CRON_SECRET (.env.example)`
- `LOG_LEVEL (.env.example)`
- `DEFAULT_SQUAD_ID (.env.example)`
- `ENABLE_AUTOMATION_HEALTH_ALERTS (.env.example)`
- `AUTOMATION_HEALTH_ALERT_CRON (.env.example)`
- `AUTOMATION_HEALTH_ALERT_GROUP_NAME (.env.example)`
- `AUTOMATION_HEALTH_ALERT_GROUP_PHONE (.env.example)`
- `AUTOMATION_HEALTH_ALERT_SUPPORT_ACCOUNT (.env.example)`
- `AUTOMATION_HEALTH_ALERT_MIN_SEVERITY (.env.example)`
- `AUTOMATION_HEALTH_ALERT_REPEAT_MINUTES (.env.example)`
- `ENABLE_GROUP_ROUTING_INTEGRITY_AUDIT (.env.example)`
- `GROUP_ROUTING_INTEGRITY_CRON (.env.example)`
- `ENABLE_MONDAY_INTERACTION_REPROCESS_QUEUE (.env.example)`
- `MONDAY_INTERACTION_REPROCESS_QUEUE_CRON (.env.example)`
- `ENABLE_SLA_GROUP_FOLLOWUPS (.env.example)`
- `ENABLE_ZAPI_RECONCILIATION (.env.example)`
- `ENABLE_MONDAY_INTERACTION_CHECKS (.env.example)`
- `ENABLE_MONDAY_OVERDUE_ALERTS (.env.example)`
- `ZAPI_INSTANCE_ID (.env.example)`
- `ZAPI_TOKEN (.env.example)`
- `ZAPI_CLIENT_TOKEN (.env.example)`
- `ZAPI_ELEVAX_INSTANCE_ID (.env.example)`
- `ZAPI_ELEVAX_TOKEN (.env.example)`
- `ZAPI_ELEVAX_CLIENT_TOKEN (.env.example)`
- `ZAPI_TIKTOK_INSTANCE_ID (.env.example)`
- `ZAPI_TIKTOK_TOKEN (.env.example)`
- `ZAPI_TIKTOK_CLIENT_TOKEN (.env.example)`
- `DEFAULT_TIKTOK_SQUAD_ID (.env.example)`
- `ZAPI_ADSCALE_INSTANCE_ID (.env.example)`
- `ZAPI_ADSCALE_TOKEN (.env.example)`
- `ZAPI_ADSCALE_CLIENT_TOKEN (.env.example)`
- `DEFAULT_ADSCALE_SQUAD_ID (.env.example)`
- `ENABLE_MONDAY_DEMAND_COMMAND (.env.example)`
- `MONDAY_API_TOKEN (.env.example)`

## Deploy

1. Configure as variaveis de ambiente no provedor de deploy.
2. Execute o build indicado pelo `package.json` ou pela configuracao do projeto.
3. Publique a branch `main`.
4. Atualize este README com a URL final de producao caso ela ainda esteja marcada como nao informada.

## Boas praticas aplicadas

- README na raiz para o GitHub renderizar a documentacao principal do repositorio.
- `.gitignore` com exclusao de `node_modules`, builds, caches, logs e arquivos `.env` reais.
- `.env.example` mantido quando existente para documentar configuracao sem expor segredos.
- Branch principal padronizada como `main`.
- Repositorios privados por padrao; somente `marketing-next` foi publicado como publico.
- Topicos GitHub configurados por stack para facilitar organizacao e busca.

## Seguranca

Nao commite tokens, chaves privadas, dumps de banco ou arquivos `.env` reais. Para novas credenciais, use secrets do GitHub/Vercel/Supabase ou o gerenciador de segredos do ambiente de producao.

## Manutencao

Projeto mantido por Luiz Henrique / AVANT I.A.
