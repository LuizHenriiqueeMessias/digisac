import Link from 'next/link'

export default function UnauthorizedPage() {
  return (
    <div className="empty-state" style={{ minHeight: '100vh', background: 'var(--void)' }}>
      <div className="empty-code">403</div>
      <div className="empty-label">Acesso negado</div>
      <div className="empty-sub">
        Você não tem permissão para acessar esta página.
      </div>
      <Link href="/" className="btn btn-ghost" style={{ marginTop: 16 }}>
        Voltar ao início
      </Link>
    </div>
  )
}
