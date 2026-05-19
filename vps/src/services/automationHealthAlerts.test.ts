import { describe, expect, it } from 'vitest'

process.env.SUPABASE_URL ??= 'https://example.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key'

const { automationHealthAlertInternals } = await import('./automationHealthAlerts.js')

const { buildGroupRoutingIntegrityFinding } = automationHealthAlertInternals

function routingAudit(metadata: Record<string, unknown>) {
  return [
    {
      action: 'integration.routing_integrity.audit',
      status: 'failure',
      created_at: '2026-05-07T12:00:00.000Z',
      entity_id: 'daily',
      metadata,
    },
  ]
}

describe('automation health routing alerts', () => {
  it('does not send WhatsApp alerts when only group-to-squad links are pending', () => {
    const findings = buildGroupRoutingIntegrityFinding(routingAudit({
      issueCount: 21,
      groupWithoutSquad: 21,
      shopeeOutsideJaguar: 0,
      tiktokOutsideFox: 0,
      adscaleOutsideAdscale: 0,
      meliInsideShopeeOrFox: 0,
      squadWithoutSupervisor: 0,
    }))

    expect(findings).toEqual([])
  })

  it('alerts only the critical routing count and keeps pending groups as context', () => {
    const findings = buildGroupRoutingIntegrityFinding(routingAudit({
      issueCount: 22,
      groupWithoutSquad: 21,
      shopeeOutsideJaguar: 1,
      tiktokOutsideFox: 0,
      adscaleOutsideAdscale: 0,
      meliInsideShopeeOrFox: 0,
      squadWithoutSupervisor: 0,
    }))

    expect(findings).toHaveLength(1)
    expect(findings[0]?.detail).toContain('1 problema(s) critico(s) de roteamento')
    expect(findings[0]?.detail).toContain('21 grupo(s) sem squad no painel')
  })
})
