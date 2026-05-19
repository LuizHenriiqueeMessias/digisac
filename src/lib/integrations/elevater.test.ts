import { describe, expect, it } from 'vitest'

import {
  buildElevaterAnalysisMessage,
  normalizeElevaterMarketplaceKey,
  normalizeElevaterStatus,
  scoreElevaterGroupCandidate,
} from './elevater'

describe('elevater integration helpers', () => {
  it('normalizes status values sent in Portuguese or English', () => {
    expect(normalizeElevaterStatus('entrando_em_queda')).toBe('entering_decline')
    expect(normalizeElevaterStatus('conta em queda')).toBe('in_decline')
    expect(normalizeElevaterStatus('Recovered')).toBe('recovered')
    expect(normalizeElevaterStatus('')).toBe('attention')
  })

  it('normalizes common marketplace aliases', () => {
    expect(normalizeElevaterMarketplaceKey('Mercado Livre')).toBe('mercado-livre')
    expect(normalizeElevaterMarketplaceKey('AMZ')).toBe('amazon')
    expect(normalizeElevaterMarketplaceKey('TikTok Shop')).toBe('tiktok-shop')
  })

  it('scores an assigned group by client name and marketplace', () => {
    const score = scoreElevaterGroupCandidate({
      clientName: 'Feita Mao',
      marketplace: 'Shopee',
      groupName: 'Feita Mão - Shopee',
      contactName: 'Feita Mão - Shopee',
    })

    expect(score).toBeGreaterThanOrEqual(80)
  })

  it('builds the WhatsApp alert message', () => {
    const message = buildElevaterAnalysisMessage({
      clientName: 'Feita Mao',
      marketplace: 'Shopee',
      status: 'in_decline',
      analysisDate: '2026-05-07T17:00:00.000Z',
      reason: 'ROAS caiu por aumento de CPC.',
      resolutions: ['Revisar lances', 'Pausar campanhas sem venda'],
      metrics: { roas: 1.7, cpc: 'R$ 2,10' },
    })

    expect(message).toContain('*Elevater - analise de conta*')
    expect(message).toContain('Status: Em queda')
    expect(message).toContain('1. Revisar lances')
    expect(message).toContain('- roas: 1.7')
  })
})
