export default function TeamSettingsLoading() {
  return (
    <div className="page-enter">
      <div className="pg-header">
        <div>
          <div className="pg-eyebrow">configuracao</div>
          <h1 className="pg-title">EQUIPES</h1>
          <div className="pg-sub">Carregando squads e indicadores...</div>
        </div>
      </div>
      <div className="pg-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              style={{
                width: 180,
                height: 38,
                borderRadius: 'var(--r2)',
                background: 'var(--s1)',
              }}
            />
          ))}
        </div>
        <div className="kpi-grid">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="kpi-cell">
              <div style={{ width: 110, height: 10, background: 'var(--s3)', borderRadius: 2, marginBottom: 12 }} />
              <div style={{ width: 70, height: 28, background: 'var(--s3)', borderRadius: 2 }} />
            </div>
          ))}
        </div>
        <div
          style={{
            padding: 18,
            border: '1px solid var(--b2)',
            borderRadius: 'var(--r2)',
            background: 'var(--s1)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ width: 200, height: 14, borderRadius: 999, background: 'var(--s2)' }} />
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={idx}
              style={{
                height: 36,
                borderRadius: 'var(--r2)',
                background: 'var(--s2)',
              }}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
