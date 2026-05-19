# Security policy

## Supported versions

Only the `master` branch is supported. We do not maintain prior releases — the production deploy at https://elevax.net.br always tracks the latest merge to `master`.

## Reporting a vulnerability

**Please do NOT open a public GitHub issue for security reports.**

Send an email to **inoveautomations@gmail.com** with:

- A clear description of the vulnerability
- Steps to reproduce (or a proof-of-concept)
- The impact you believe this has (data exposure, account takeover, denial of service, etc.)
- Your suggested remediation, if you have one
- Whether you'd like to be credited publicly after the fix is shipped

We aim to acknowledge reports within **2 business days** and ship a fix or mitigation within **14 days** for high-severity issues. Low-severity issues are scheduled into the regular release cadence.

## Scope

In scope:

- The web app at https://elevax.net.br (Next.js, Supabase RLS, Vercel edge)
- The VPS worker at `digisac-webhook` (Z-API webhook handler, cron jobs, Monday integration)
- Any code in this repository

Out of scope:

- The Z-API platform itself (report to Z-API: https://z-api.io)
- Monday.com platform issues (report to Monday: https://monday.com)
- Hostinger VPS infrastructure (report to Hostinger)
- Vercel infrastructure (report to Vercel)
- Social engineering of operators
- Physical attacks on operator workstations

## What we consider a vulnerability

- Authentication or authorization bypass (escalation of privileges, RLS bypass)
- Injection (SQL injection, XSS, command injection)
- Disclosure of sensitive data (PII, message content, secrets)
- Insecure direct object references (IDOR) crossing tenant boundaries
- Cross-tenant data leakage between `support_account` instances
- Misconfigurations that expose secrets in logs, error messages, or build output
- Insecure dependencies with known CVEs that materially affect us

## What we don't treat as vulnerabilities

- Missing best-practice headers on non-sensitive pages (CSP improvements welcome but not bounty-worthy alone)
- Rate-limiting absence on endpoints that aren't sensitive to abuse
- Self-XSS or attacks that require the victim to paste hostile JavaScript into their own console
- Known-and-acknowledged issues already tracked in the repository

## Recognition

We will credit reporters in the changelog and (with permission) in this `SECURITY.md` file under "Hall of fame" below.

### Hall of fame

_None yet — your name could be here._

## Operational security

See [`docs/security/secret-rotation.md`](docs/security/secret-rotation.md) for the operator-facing secret rotation runbook.
