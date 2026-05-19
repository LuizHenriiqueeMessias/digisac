export default function SquadsLoading() {
  return (
    <div className="page-enter">
      <div className="pg-header">
        <div>
          <div className="pg-eyebrow">configuracao</div>
          <h1 className="pg-title">SQUADS</h1>
        </div>
        <div style={{ width: 160, height: 40, borderRadius: 'var(--r2)', background: 'var(--s1)' }} />
      </div>
      <div className="pg-body">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Nome</th>
                <th>Membros</th>
                <th>Conversas Ativas</th>
                <th style={{ width: 60 }} />
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 7 }).map((_, index) => (
                <tr key={index}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ width: 32, height: 32, borderRadius: 999, background: 'var(--s2)' }} />
                      <div style={{ width: `${140 + index * 10}px`, maxWidth: '65%', height: 12, borderRadius: 999, background: 'var(--s2)' }} />
                    </div>
                  </td>
                  <td><div style={{ width: 28, height: 10, borderRadius: 999, background: 'var(--s1)' }} /></td>
                  <td><div style={{ width: 28, height: 10, borderRadius: 999, background: 'var(--s1)' }} /></td>
                  <td><div style={{ width: 24, height: 24, borderRadius: 999, background: 'var(--s1)', marginLeft: 'auto' }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
