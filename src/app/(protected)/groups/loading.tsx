export default function GroupsLoading() {
  return (
    <div className="page-enter">
      <div className="pg-header">
        <div>
          <div className="pg-eyebrow">configuracao</div>
          <h1 className="pg-title">GRUPOS</h1>
          <div className="pg-sub">Carregando grupos e vinculacoes...</div>
        </div>
      </div>
      <div className="pg-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 260, height: 40, borderRadius: 'var(--r2)', background: 'var(--s1)' }} />
          <div style={{ width: 180, height: 40, borderRadius: 'var(--r2)', background: 'var(--s1)' }} />
          <div style={{ width: 280, height: 40, borderRadius: 'var(--r2)', background: 'var(--s1)' }} />
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Grupo</th>
                <th>Squad</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 8 }).map((_, index) => (
                <tr key={index}>
                  <td>
                    <div style={{ display: 'grid', gap: 8 }}>
                      <div style={{ width: `${180 + index * 8}px`, maxWidth: '70%', height: 12, borderRadius: 999, background: 'var(--s2)' }} />
                      <div style={{ width: 160, height: 10, borderRadius: 999, background: 'var(--s1)' }} />
                    </div>
                  </td>
                  <td>
                    <div style={{ width: 180, height: 28, borderRadius: 'var(--r2)', background: 'var(--s1)' }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
