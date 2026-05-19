import { describe, expect, it } from 'vitest'
import {
  buildAutomationHealthSnapshot,
  buildOperationsHealthSnapshot,
  formatHealthAge,
  type AutomationAuditRow,
  type OutboundMessageJobHealthRow,
  type SystemHealthRow,
  type WebhookEventHealthRow,
} from './system-health'

const NOW = new Date('2026-04-14T20:00:00.000Z')

function healthRow(overrides: Partial<SystemHealthRow>): SystemHealthRow {
  return {
    service: 'zapi',
    status: 'connected',
    checked_at: '2026-04-14T19:50:00.000Z',
    metadata: { connected: true, smartphoneConnected: true },
    ...overrides,
  }
}

function auditRow(overrides: Partial<AutomationAuditRow>): AutomationAuditRow {
  return {
    action: 'integration.monday.interaction_run',
    status: 'success',
    created_at: '2026-04-14T19:55:00.000Z',
    entity_type: 'monday_interaction_run',
    entity_id: '2026-04-14',
    metadata: {},
    ...overrides,
  }
}

function webhookRow(overrides: Partial<WebhookEventHealthRow>): WebhookEventHealthRow {
  return {
    status: 'processed',
    event_type: 'message',
    attempts: 1,
    max_attempts: 6,
    created_at: '2026-04-14T19:56:00.000Z',
    updated_at: '2026-04-14T19:56:00.000Z',
    ...overrides,
  }
}

function outboundRow(overrides: Partial<OutboundMessageJobHealthRow>): OutboundMessageJobHealthRow {
  return {
    status: 'sent',
    created_at: '2026-04-14T19:57:00.000Z',
    updated_at: '2026-04-14T19:57:00.000Z',
    processed_at: '2026-04-14T19:57:00.000Z',
    message_payload: {},
    zapi_endpoint_path: '/send-text',
    ...overrides,
  }
}

describe('system-health', () => {
  it('reports a stable operation when core services are healthy', () => {
    const snapshot = buildOperationsHealthSnapshot([healthRow({})], { now: NOW })

    expect(snapshot.overallSeverity).toBe('ok')
    expect(snapshot.overallLabel).toBe('Operacao estavel')
    expect(snapshot.services.map((service) => service.severity)).toEqual(['ok', 'ok', 'ok'])
    expect(snapshot.services.find((service) => service.service === 'zapi')?.detail).toContain('instancia conectada')
  })

  it('marks Z-API as down when the latest check is disconnected', () => {
    const snapshot = buildOperationsHealthSnapshot([
      healthRow({
        status: 'disconnected',
        metadata: { connected: false, smartphoneConnected: false },
      }),
    ], { now: NOW })

    const zapi = snapshot.services.find((service) => service.service === 'zapi')
    expect(snapshot.overallSeverity).toBe('down')
    expect(zapi?.severity).toBe('down')
    expect(zapi?.statusLabel).toBe('Falha')
  })

  it('includes named Z-API accounts in the operational health rollup', () => {
    const snapshot = buildOperationsHealthSnapshot([
      healthRow({ metadata: { accountName: 'Elevax', connected: true, smartphoneConnected: true } }),
      healthRow({
        service: 'zapi:tiktok',
        metadata: { accountName: 'TikTok', connected: true, smartphoneConnected: true },
      }),
      healthRow({
        service: 'zapi:adscale',
        status: 'disconnected',
        metadata: { accountName: 'ADSCALE', connected: false, smartphoneConnected: false },
      }),
      healthRow({
        service: 'zapi:reconciliation:adscale',
        status: 'down',
        metadata: { accountName: 'ADSCALE' },
      }),
    ], { now: NOW })

    const zapi = snapshot.services.find((service) => service.service === 'zapi')
    expect(snapshot.overallSeverity).toBe('down')
    expect(zapi?.severity).toBe('down')
    expect(zapi?.detail).toBe('Contas com falha: ADSCALE.')
  })

  it('warns when the Z-API health cron is stale', () => {
    const snapshot = buildOperationsHealthSnapshot([
      healthRow({ checked_at: '2026-04-14T18:30:00.000Z' }),
    ], { now: NOW })

    const zapi = snapshot.services.find((service) => service.service === 'zapi')
    expect(snapshot.overallSeverity).toBe('warning')
    expect(zapi?.severity).toBe('warning')
    expect(zapi?.detail).toBe('A ultima leitura esta atrasada; confira o cron da VPS.')
  })

  it('formats health check ages for the UI', () => {
    expect(formatHealthAge(null)).toBe('sem horario')
    expect(formatHealthAge(0)).toBe('agora')
    expect(formatHealthAge(12)).toBe('12min atras')
    expect(formatHealthAge(60)).toBe('1h atras')
    expect(formatHealthAge(75)).toBe('1h 15min atras')
  })

  it('builds an automation health snapshot from audit, webhook and outbound signals', () => {
    const snapshot = buildAutomationHealthSnapshot([healthRow({})], {
      now: NOW,
      auditRows: [
        auditRow({
          metadata: {
            dateKey: '2026-04-14',
            scannedGroups: 10,
            matchedInteractions: 3,
            updatedItems: 2,
          },
        }),
        auditRow({
          action: 'integration.monday.command',
          metadata: { client: 'Essenza', mondayBoardName: 'Crow' },
        }),
      ],
      webhookRows: [webhookRow({})],
      outboundRows: [outboundRow({}), outboundRow({ message_payload: { media_type: 'video' } })],
    })

    expect(snapshot.overallSeverity).toBe('ok')
    expect(snapshot.services.map((service) => service.service)).toContain('monday_interactions')
    expect(snapshot.services.find((service) => service.service === 'monday_interactions')?.detail)
      .toContain('3 interacoes')
    expect(snapshot.services.find((service) => service.service === 'media_delivery')?.detail)
      .toContain('1 midia')
  })

  it('marks automation health down when webhook or outbound rows are dead', () => {
    const snapshot = buildAutomationHealthSnapshot([healthRow({})], {
      now: NOW,
      auditRows: [auditRow({})],
      webhookRows: [webhookRow({ status: 'dead' })],
      outboundRows: [outboundRow({ status: 'dead' })],
    })

    expect(snapshot.overallSeverity).toBe('down')
    expect(snapshot.services.find((service) => service.service === 'webhook_inbox')?.severity).toBe('down')
    expect(snapshot.services.find((service) => service.service === 'outbound_queue')?.severity).toBe('down')
  })
})
