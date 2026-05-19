export default function DashboardLoading() {
  return (
    <div>
      <div className="pg-header">
        <div>
          <div className="pg-eyebrow">visão geral</div>
          <h1 className="pg-title">DASHBOARD</h1>
        </div>
      </div>
      <div className="pg-body" style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
        {/* Filter skeleton */}
        <div style={{ display: 'flex', gap: 10 }}>
          {[1, 2, 3].map(i => (
            <div key={i} style={{ width: 160, height: 34, background: 'var(--s2)', borderRadius: 'var(--r2)' }} />
          ))}
        </div>

        {/* KPI skeleton */}
        <div className="kpi-grid">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="kpi-cell">
              <div style={{ width: 100, height: 10, background: 'var(--s3)', borderRadius: 2, marginBottom: 12 }} />
              <div style={{ width: 60, height: 32, background: 'var(--s3)', borderRadius: 2 }} />
            </div>
          ))}
        </div>

        {/* Chart skeleton */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          {[1, 2].map(i => (
            <div key={i} style={{ height: 240, background: 'var(--s1)', border: '1px solid var(--b2)', borderRadius: 'var(--r2)' }} />
          ))}
        </div>

        {/* SLA skeleton */}
        <div style={{ height: 120, background: 'var(--s1)', border: '1px solid var(--b2)', borderRadius: 'var(--r2)' }} />
      </div>
    </div>
  )
}
