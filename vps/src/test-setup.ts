// Set required env vars before any module imports to prevent supabase/web-push init failure
process.env.SUPABASE_URL = process.env.SUPABASE_URL ?? 'https://placeholder.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'placeholder-service-role-key'
// VAPID keys: use real format keys (web-push validates the public key at module init)
// These are the project VAPID keys from Plan 02 (safe to include — not secret)
process.env.VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY
  ?? 'BI8qp6w9fabv3pSG5G3HHzQWb-b77clT500OCg59jODxt11eydqQVEJICiiuDWJL9g971ckNm4xC4nwG7PUBkNs'
process.env.VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY
  ?? 'ROFrZG5byYZcO3T-xh1evcEPjTdBcOosIuoKZWygpkU'
