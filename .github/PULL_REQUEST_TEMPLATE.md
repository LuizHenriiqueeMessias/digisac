<!--
Obrigado por contribuir! Preencha o checklist abaixo. Itens que não se
aplicam, marque como [N/A].
-->

## Resumo

<!-- 1–3 frases sobre o que muda e por quê. Não cole o diff. -->

## Tipo de mudança

- [ ] `feat` — funcionalidade nova
- [ ] `fix` — correção de bug
- [ ] `perf` — performance
- [ ] `refactor` — refactor sem mudança de comportamento
- [ ] `chore` — infra/build/CI/docs
- [ ] `docs` — só documentação
- [ ] `test` — só testes

## Risco

- [ ] 🟢 Baixo — só adiciona código, dev-only, ou docs
- [ ] 🟡 Médio — toca fluxo central, mas com fallback
- [ ] 🔴 Alto — toca produção (DB, webhook, cron, secrets)

## Checklist técnico

- [ ] `npx tsc --noEmit` passa
- [ ] `npm run lint` passa
- [ ] `npm test` passa (na app)
- [ ] `cd vps && npm test` passa (se tocou no worker)
- [ ] Tipos novos não usam `any` injustificado

## Checklist de deploy

- [ ] **Migration nova?** Listada abaixo e idempotente
- [ ] **Env vars novas?** Adicionadas em `.env.example` e no Vercel/VPS
- [ ] **Cron novo?** Tem `isRunning` guard + rate-limit entre páginas (ver `vps-cron-isrunning-pattern`)
- [ ] **VPS afetado?** `./vps/deploy.sh` planejado após merge
- [ ] **Vercel alias** — lembrar: `elevax.net.br` não auto-segue. Após merge: `vercel alias set <deploy-url> elevax.net.br`

## Test plan

<!-- Como verificar o comportamento esperado após merge -->

- [ ] …

## Plano de rollback

<!-- Se algo der errado em produção, como reverter? -->

- [ ] Revert do merge commit, ou
- [ ] `gh pr close` se ainda não mergeou, ou
- [ ] Comando SQL/script específico: `…`
