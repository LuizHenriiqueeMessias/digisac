export default function AdminUsersLoading() {
  return (
    <div className="page-enter">
      <div className="pg-header">
        <div>
          <div className="pg-eyebrow">administracao</div>
          <h1 className="pg-title">USUARIOS</h1>
          <div className="pg-sub">Carregando contas e permissoes...</div>
        </div>
        <div style={{ width: 160, height: 38, borderRadius: 'var(--r2)', background: 'var(--s1)' }} />
      </div>
      <div className="pg-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 240, height: 38, borderRadius: 'var(--r2)', background: 'var(--s1)' }} />
          <div style={{ width: 200, height: 38, borderRadius: 'var(--r2)', background: 'var(--s1)' }} />
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Usuario</th>
                <th>Email</th>
                <th>Squads</th>
                <th>Funcao</th>
                <th style={{ width: 60 }} />
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 8 }).map((_, index) => (
                <tr key={index}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ width: 32, height: 32, borderRadius: 999, background: 'var(--s2)' }} />
                      <div style={{ width: `${130 + index * 8}px`, maxWidth: '70%', height: 12, borderRadius: 999, background: 'var(--s2)' }} />
                    </div>
                  </td>
                  <td>
                    <div style={{ width: 180, height: 10, borderRadius: 999, background: 'var(--s1)' }} />
                  </td>
                  <td>
                    <div style={{ width: 120, height: 22, borderRadius: 'var(--r2)', background: 'var(--s1)' }} />
                  </td>
                  <td>
                    <div style={{ width: 90, height: 20, borderRadius: 'var(--r2)', background: 'var(--s1)' }} />
                  </td>
                  <td>
                    <div style={{ width: 24, height: 24, borderRadius: 999, background: 'var(--s1)', marginLeft: 'auto' }} />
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
