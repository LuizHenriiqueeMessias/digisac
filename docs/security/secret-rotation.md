# Secret rotation procedure

This document is the operational runbook for rotating every secret the system depends on. Run a full rotation at least **every 90 days**, plus an emergency rotation if any secret may have leaked (former employee, accidental commit, breach disclosure from a vendor).

## General principles

1. **Rotate in pairs** — generate the new secret, deploy it everywhere it is consumed, *then* invalidate the old one. Never invalidate first.
2. **Have rollback ready** — keep the old secret in a sealed note for 24h before deleting it permanently. If rollout breaks something, restore the old value and debug.
3. **Track in audit log** — record who rotated what, when, and why. Use the `audit_log` table (`action: 'secret.rotated'`) or a paper trail in your password manager.
4. **Never commit secrets** — `.env.example` and `docs/` are version-controlled. Real values live in:
   - **Vercel**: project Settings → Environment Variables
   - **VPS**: `/root/digisac-webhook/.env` (read by PM2 via `ecosystem.config.cjs`)
   - **Password manager**: 1Password / Bitwarden — single source of truth for human-readable copies

---

## Secrets inventory

| Secret | Where used | Where stored | Rotation cadence |
|---|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | App + worker (admin client) | Vercel + VPS | 90 days |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | App (browser) | Vercel + VPS | 180 days |
| `ZAPI_*_TOKEN`, `ZAPI_*_CLIENT_TOKEN` | Worker outbound + reconciler | VPS | 90 days |
| `MONDAY_API_TOKEN` | Worker crons | VPS | 90 days |
| `ELEVATER_INTEGRATION_SECRET` | App route `/api/integrations/elevater/account-analysis` | Vercel | 180 days |
| `CRON_SECRET` | App protected cron endpoints | Vercel | 90 days |
| `VAPID_PRIVATE_KEY` (+ public pair) | Push notification server | Vercel | 365 days |
| Supabase database password | Server logs into Postgres directly | Vercel + VPS + Supabase | 180 days |
| VPS SSH key (`~/.ssh/digisac_vps`) | Local → VPS deploys | Hostinger panel + local `~/.ssh/` | 365 days |

---

## Procedures

### Supabase service role key

1. Go to https://supabase.com/dashboard → project → Settings → API
2. Click **Reveal** on `service_role` → copy current value to a sealed note (rollback)
3. Click **Reset service role key** → copy the new value
4. **Update Vercel**:
   - Vercel dashboard → project `digisac` → Settings → Environment Variables
   - Find `SUPABASE_SERVICE_ROLE_KEY` for Production + Preview + Development → edit → paste new value → save
   - Trigger a redeploy: `vercel deploy --prod --yes` then `vercel alias set <new-deploy-url> elevax.net.br`
5. **Update VPS**:
   ```bash
   ssh 187.77.236.157
   nano /root/digisac-webhook/.env   # replace SUPABASE_SERVICE_ROLE_KEY
   pm2 restart digisac-webhook --update-env
   pm2 logs digisac-webhook --lines 50   # verify no auth errors
   ```
6. Verify production: open `https://elevax.net.br/inbox`, send a test message, watch it reach the WhatsApp group.
7. Hold the old key for 24h. If everything is healthy, delete the sealed note.

### Z-API tokens

Each Z-API account (elevax / tiktok / adscale) has its own `INSTANCE_ID + TOKEN + CLIENT_TOKEN` triplet. Rotate **one account at a time** — never all three at once.

1. Log into https://app.z-api.io → select instance → Settings → Tokens
2. Note current values for rollback
3. Generate a new **client-token** (Z-API documents this as the rotatable one). The `TOKEN` and `INSTANCE_ID` are stable.
4. Update Vercel + VPS env vars: `ZAPI_<ACCOUNT>_CLIENT_TOKEN` (Vercel via dashboard; VPS via `nano /root/digisac-webhook/.env` then `pm2 restart`)
5. Send a test message *to* a group monitored by that account. Watch the worker log:
   ```bash
   pm2 logs digisac-webhook --lines 100 | grep -i "z-api\|outbound"
   ```
   Status should advance `sent → delivered → read`.
6. If green for 30 minutes, revoke the old client-token in the Z-API dashboard.

### Monday API token

1. Go to https://monday.com → Profile (top-right) → **Developers** → My Access Tokens
2. **Generate new token** → copy
3. Update VPS env: `MONDAY_API_TOKEN` in `/root/digisac-webhook/.env`
4. `pm2 restart digisac-webhook --update-env`
5. Verify next overdue-alert tick (within 1 min):
   ```bash
   pm2 logs digisac-webhook --lines 200 | grep -i "monday"
   ```
   Look for successful GraphQL responses, no 401/403.
6. After 1h of green logs, **revoke the old token** in Monday dashboard.

### Elevater integration secret

1. Coordinate with the Elevater side: they call our `/api/integrations/elevater/account-analysis` with `Authorization: Bearer <secret>`.
2. Generate a new secret (≥32 chars, e.g. `openssl rand -base64 32`)
3. Tell the Elevater team the new value via secure channel (1Password share)
4. Update `ELEVATER_INTEGRATION_SECRET` on Vercel (Production + Preview)
5. Trigger Vercel redeploy + `vercel alias set` (see [vercel-alias-manual] memory)
6. Wait for the Elevater team to confirm they've switched their config
7. Send a test analysis event from Elevater → watch it reach the WhatsApp group

> ⚠️ During rotation the endpoint will return 401 to either old or new secret depending on order. Coordinate timing — schedule it outside business hours.

### CRON_SECRET

Protects cron HTTP endpoints exposed by the Next.js app. Lower risk because the endpoints are internal-only.

1. Generate: `openssl rand -base64 32`
2. Update Vercel env (Production)
3. Redeploy + alias swap
4. If you have external pollers / monitors hitting these endpoints, update them too.

### VAPID keys (push notifications)

Rotating VAPID keys **invalidates all existing browser push subscriptions** — every user must re-subscribe. Don't rotate unless compromised.

1. Generate a new keypair: `npx web-push generate-vapid-keys`
2. Update `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY` on Vercel
3. Redeploy + alias swap
4. Optionally clear the `push_subscriptions` table — users will be prompted to re-subscribe on next visit

### VPS SSH key

If the local machine that holds `~/.ssh/digisac_vps` is lost/stolen.

1. Generate a new keypair locally: `ssh-keygen -t ed25519 -f ~/.ssh/digisac_vps_new -C "$(whoami)@$(hostname)"`
2. Add the new public key in Hostinger panel for the VPS
3. Verify access: `ssh -i ~/.ssh/digisac_vps_new root@187.77.236.157 'whoami'`
4. In the Hostinger panel, **remove the old public key**
5. Replace the local file: `mv ~/.ssh/digisac_vps_new ~/.ssh/digisac_vps`
6. Update `~/.ssh/config` if the path was different

---

## Emergency rotation checklist (suspected leak)

If a secret may have leaked (credential pushed to git, employee offboarded, vendor breach):

- [ ] Identify the exact secret
- [ ] Generate a new value
- [ ] Update all consumers (Vercel + VPS + any external integrator like Elevater)
- [ ] Invalidate the old value at the source (don't wait the usual 24h)
- [ ] Audit logs of the affected service for the past 30 days for anomalous use
- [ ] Open an incident note describing what leaked, when, blast radius, mitigations applied
- [ ] If customer data was potentially exposed, evaluate disclosure obligations under LGPD

---

## Tracking rotations

Record each rotation in the audit log:

```sql
insert into public.audit_log (action, entity_type, entity_id, metadata)
values (
  'secret.rotated',
  'integration',
  '<integration-name>',  -- e.g. 'supabase', 'z-api-elevax', 'monday'
  jsonb_build_object(
    'rotated_at', now(),
    'rotated_by', current_user,
    'reason', '<scheduled|leak-suspected|employee-offboarding>'
  )
);
```

Or keep a paper trail in 1Password / Bitwarden — the important thing is that a future operator can answer "when was X last rotated, by whom, and why" without guessing.
