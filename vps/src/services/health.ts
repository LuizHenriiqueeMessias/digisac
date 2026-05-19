import { supabaseAdmin } from '../lib/supabase.js'
import {
  getConfiguredZapiAccounts,
  getZapiBaseUrl,
  getZapiHeaders,
} from '../lib/zapiAccounts.js'

function getZApiHealthServiceName(slug: string): string {
  return slug === 'elevax' ? 'zapi' : `zapi:${slug}`
}

export async function checkZApiHealth(): Promise<void> {
  const accounts = getConfiguredZapiAccounts()

  for (const account of accounts) {
    try {
      const res = await fetch(`${getZapiBaseUrl(account)}/status`, {
        headers: getZapiHeaders(account),
      })
      const json = await res.json() as { connected: boolean; smartphoneConnected: boolean; error?: string }

      const status = json.connected && json.smartphoneConnected
        ? 'connected'
        : 'disconnected'

      await supabaseAdmin.from('system_health').insert({
        service: getZApiHealthServiceName(account.slug),
        status,
        metadata: {
          ...json,
          supportAccount: account.slug,
          accountName: account.name,
          instanceId: account.instanceId,
        },
      })
    } catch (err) {
      await supabaseAdmin.from('system_health').insert({
        service: getZApiHealthServiceName(account.slug),
        status: 'disconnected',
        metadata: {
          error: String(err),
          supportAccount: account.slug,
          accountName: account.name,
          instanceId: account.instanceId,
        },
      })
    }
  }
}
