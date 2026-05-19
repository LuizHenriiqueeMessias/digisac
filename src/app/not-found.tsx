import Link from 'next/link'

export default function NotFound() {
  return (
    <div
      className="page-enter"
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
      }}
    >
      <div
        className="empty-state"
        style={{
          maxWidth: 480,
          width: '100%',
          textAlign: 'center',
          padding: '36px 28px',
          border: '1px solid var(--b2)',
          borderRadius: 'var(--r2)',
          background: 'var(--s1)',
        }}
      >
        <div
          className="empty-code"
          style={{ fontSize: 64, letterSpacing: '0.04em', marginBottom: 10 }}
        >
          404
        </div>
        <div className="empty-label">Pagina nao encontrada</div>
        <div
          className="empty-sub"
          style={{ marginTop: 8, maxWidth: 360, marginLeft: 'auto', marginRight: 'auto' }}
        >
          O endereco que voce abriu nao existe ou foi movido. Verifique o link
          ou volte para a inbox.
        </div>

        <div
          style={{
            marginTop: 24,
            display: 'flex',
            gap: 10,
            justifyContent: 'center',
            flexWrap: 'wrap',
          }}
        >
          <Link
            href="/inbox"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '10px 16px',
              borderRadius: 'var(--r2)',
              background: 'var(--accent, #111)',
              color: 'var(--accent-fg, #fff)',
              fontSize: 13,
              fontWeight: 600,
              textDecoration: 'none',
              letterSpacing: '0.02em',
            }}
          >
            Voltar para a inbox
          </Link>
        </div>
      </div>
    </div>
  )
}
