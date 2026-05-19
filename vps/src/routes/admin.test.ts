import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockFrom = vi.fn()
const mockProcessMondayInteractionChecks = vi.fn()
const mockProcessAutomationHealthAlerts = vi.fn()
const mockRecordIntegrationAuditEvent = vi.fn()

vi.mock('../lib/supabase.js', () => ({
  supabaseAdmin: {
    auth: {
      getUser: (...args: unknown[]) => mockGetUser(...args),
    },
    from: (...args: unknown[]) => mockFrom(...args),
  },
}))

vi.mock('../services/mondayInteractionChecks.js', () => ({
  processMondayInteractionChecks: (...args: unknown[]) =>
    mockProcessMondayInteractionChecks(...args),
}))

vi.mock('../services/automationHealthAlerts.js', () => ({
  processAutomationHealthAlerts: (...args: unknown[]) =>
    mockProcessAutomationHealthAlerts(...args),
}))

vi.mock('../services/integrationAudit.js', () => ({
  recordIntegrationAuditEvent: (...args: unknown[]) =>
    mockRecordIntegrationAuditEvent(...args),
}))

vi.mock('./webhook.js', () => ({
  webhookRoutes: async () => {},
}))

import { buildApp } from '../server.js'

function mockProfile(role: string, fullName = 'Supervisor') {
  mockFrom.mockImplementation((table: string) => {
    if (table !== 'profiles') {
      throw new Error(`Unexpected table ${table}`)
    }

    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { role, full_name: fullName },
        error: null,
      }),
    }
  })
}

const summary = {
  enabled: true,
  dryRun: false,
  dateKey: '2026-05-04',
  skippedReason: null,
  scannedRoutes: 1,
  scannedGroups: 1,
  matchedInteractions: 1,
  updatedItems: 1,
  alreadyCheckedItems: 0,
  missingContacts: 0,
  missingItems: 0,
  failures: 0,
}

const alertResult = {
  enabled: true,
  test: true,
  destinationName: 'ELEVATE ECOM | SISTEMA',
  destinationPhone: '120363000000000000-group',
  findings: [],
  sent: true,
  skippedReason: null,
}

describe('adminRoutes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('LOG_LEVEL', 'silent')
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: 'user-supervisor',
          email: 'supervisor@elevate.test',
        },
      },
      error: null,
    })
    mockProfile('supervisor')
    mockProcessMondayInteractionChecks.mockResolvedValue(summary)
    mockProcessAutomationHealthAlerts.mockResolvedValue(alertResult)
    mockRecordIntegrationAuditEvent.mockResolvedValue(true)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('requires a bearer token', async () => {
    const app = await buildApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/admin/monday/interactions/reprocess',
        payload: { dateKey: '2026-05-04' },
      })

      expect(response.statusCode).toBe(401)
      expect(mockProcessMondayInteractionChecks).not.toHaveBeenCalled()
    } finally {
      await app.close()
    }
  })

  it('is also reachable through the public webhook admin prefix', async () => {
    const app = await buildApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/webhook/admin/monday/interactions/reprocess',
        payload: { dateKey: '2026-05-04' },
      })

      expect(response.statusCode).toBe(401)
      expect(mockProcessMondayInteractionChecks).not.toHaveBeenCalled()
    } finally {
      await app.close()
    }
  })

  it('rejects users without admin or supervisor role', async () => {
    mockProfile('agent')
    const app = await buildApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/admin/monday/interactions/reprocess',
        headers: { authorization: 'Bearer user-token' },
        payload: { dateKey: '2026-05-04' },
      })

      expect(response.statusCode).toBe(403)
      expect(mockProcessMondayInteractionChecks).not.toHaveBeenCalled()
    } finally {
      await app.close()
    }
  })

  it('forces a dated reprocess with an optional group filter', async () => {
    const app = await buildApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/admin/monday/interactions/reprocess',
        headers: { authorization: 'Bearer user-token' },
        payload: {
          dateKey: '2026-05-04',
          groupName: 'Dilla Moda - TikTok Shop Elevate',
          dryRun: false,
        },
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({
        ok: true,
        dateKey: '2026-05-04',
        groupName: 'Dilla Moda - TikTok Shop Elevate',
        dryRun: false,
        summary,
      })
      expect(mockGetUser).toHaveBeenCalledWith('user-token')
      expect(mockProcessMondayInteractionChecks).toHaveBeenCalledWith({
        dateKey: '2026-05-04',
        force: true,
        dryRun: false,
        groupFilter: ['Dilla Moda - TikTok Shop Elevate'],
      })
      expect(mockRecordIntegrationAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'integration.monday.interaction_reprocess',
          status: 'success',
          entityId: 'Dilla Moda - TikTok Shop Elevate',
        })
      )
    } finally {
      await app.close()
    }
  })

  it('sends a manual automation health alert test for supervisors', async () => {
    const app = await buildApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/webhook/admin/automation-health-alerts/test',
        headers: { authorization: 'Bearer user-token' },
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({
        ok: true,
        result: alertResult,
      })
      expect(mockProcessAutomationHealthAlerts).toHaveBeenCalledWith({ test: true })
      expect(mockRecordIntegrationAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'integration.automation.health_alert',
          status: 'success',
          entityType: 'automation_health_alert_test',
        })
      )
    } finally {
      await app.close()
    }
  })
})
