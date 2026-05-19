import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// Load .env.local manually (no dotenv dependency)
const envPath = resolve(__dirname, '..', '.env.local')
const envContent = readFileSync(envPath, 'utf-8')
for (const line of envContent.split('\n')) {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('#')) continue
  const eqIndex = trimmed.indexOf('=')
  if (eqIndex === -1) continue
  const key = trimmed.slice(0, eqIndex)
  const value = trimmed.slice(eqIndex + 1)
  if (!process.env[key]) process.env[key] = value
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const ADMIN_EMAIL = 'admin@digisac.com'
const ADMIN_PASSWORD = 'admin123'
const ADMIN_NAME = 'Administrador'

async function main() {
  // Check if user already exists
  const { data: existing } = await supabase.auth.admin.listUsers()
  const alreadyExists = existing?.users.find(u => u.email === ADMIN_EMAIL)

  if (alreadyExists) {
    console.log(`User ${ADMIN_EMAIL} already exists (id: ${alreadyExists.id})`)
    console.log('Ensuring profile exists...')

    const { error: upsertError } = await supabase
      .from('profiles')
      .upsert({ user_id: alreadyExists.id, full_name: ADMIN_NAME, role: 'admin' }, { onConflict: 'user_id' })

    if (upsertError) {
      console.error('Error upserting profile:', upsertError.message)
      process.exit(1)
    }

    console.log('Profile OK. You can login with:')
    console.log(`  Email: ${ADMIN_EMAIL}`)
    console.log(`  Password: ${ADMIN_PASSWORD}`)
    return
  }

  // Create auth user
  const { data, error } = await supabase.auth.admin.createUser({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: ADMIN_NAME },
  })

  if (error) {
    console.error('Error creating user:', error.message)
    process.exit(1)
  }

  // Create profile
  const { error: profileError } = await supabase
    .from('profiles')
    .insert({ user_id: data.user.id, full_name: ADMIN_NAME, role: 'admin' })

  if (profileError) {
    console.error('Error creating profile:', profileError.message)
    await supabase.auth.admin.deleteUser(data.user.id)
    process.exit(1)
  }

  console.log('Admin user created successfully!')
  console.log(`  Email: ${ADMIN_EMAIL}`)
  console.log(`  Password: ${ADMIN_PASSWORD}`)
  console.log(`  Role: admin`)
}

main()
