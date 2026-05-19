export default function SettingsLoading() {
  return (
    <div className="page-enter">
      <div className="pg-header">
        <div>
          <div className="pg-eyebrow">configuracao</div>
          <h1 className="pg-title">CONFIGURACOES</h1>
          <div className="pg-sub">Carregando preferencias e integracoes...</div>
        </div>
      </div>
      <div className="pg-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {Array.from({ length: 4 }).map((_, index) => (
          <div
            key={index}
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
            <div style={{ width: `${160 + index * 30}px`, maxWidth: '40%', height: 14, borderRadius: 999, background: 'var(--s2)' }} />
            <div style={{ width: '70%', height: 10, borderRadius: 999, background: 'var(--s2)' }} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 6 }}>
              <div style={{ height: 36, borderRadius: 'var(--r2)', background: 'var(--s2)' }} />
              <div style={{ height: 36, borderRadius: 'var(--r2)', background: 'var(--s2)' }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
