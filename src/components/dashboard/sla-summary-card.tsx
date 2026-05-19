interface SlaSummaryCardProps {
  triggered: number
  resolved: number
  active: number
}

export function SlaSummaryCard({ triggered, resolved, active }: SlaSummaryCardProps) {
  const resolvedRate = triggered > 0 ? Math.round((resolved / triggered) * 100) : 0

  return (
    <div className="sla-summary">
      <div className="sla-summary-header">
        <span className="sla-summary-title">Resumo de SLA</span>
        {active > 0 ? <span className="tag tag-red">Critico</span> : <span className="tag tag-lime">Estavel</span>}
      </div>
      <div className="sla-summary-grid">
        <div className="sla-summary-cell">
          <div className="sla-summary-value" style={{ color: 'var(--amber)' }}>
            {triggered > 0 ? triggered : '--'}
          </div>
          <div className="sla-summary-label">Disparados</div>
        </div>
        <div className="sla-summary-cell">
          <div className="sla-summary-value" style={{ color: 'var(--t3)' }}>
            {resolved > 0 ? resolved : '--'}
          </div>
          <div className="sla-summary-label">Resolvidos</div>
        </div>
        <div className="sla-summary-cell">
          <div className="sla-summary-value" style={{ color: 'var(--red)' }}>
            {active > 0 ? active : '--'}
          </div>
          <div className="sla-summary-label">Ativos agora</div>
        </div>
      </div>
      <div className="sla-summary-note">
        {triggered > 0
          ? `${resolvedRate}% dos alertas do periodo foram resolvidos.`
          : active > 0
            ? `${active} alertas ativos seguem pendentes fora do recorte do periodo.`
            : 'Nenhum alerta disparado no periodo selecionado.'}
      </div>
    </div>
  )
}
