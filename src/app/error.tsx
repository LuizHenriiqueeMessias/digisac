'use client'

import { useEffect } from 'react'
import Link from 'next/link'

interface ErrorProps {
  error: Error & { digest?: string }
  reset: () => void
}

export default function GlobalErrorBoundary({ error, reset }: ErrorProps) {
  useEffect(() => {
    if (typeof window !== 'undefined') {
      console.error('[app:error-boundary]', {
        message: error.message,
        digest: error.digest,
        stack: error.stack,
      })
    }
  }, [error])

  return (
    <div
      className="page-enter"
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      <div
        className="empty-state"
        style={{
          maxWidth: 520,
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
          style={{ fontSize: 48, letterSpacing: '0.04em', marginBottom: 10 }}
        >
          ERRO
        </div>
        <div className="empty-label">Algo deu errado</div>
        <div
          className="empty-sub"
          style={{ marginTop: 8, maxWidth: 400, marginLeft: 'auto', marginRight: 'auto' }}
        >
          Tivemos um problema ao carregar essa pagina. Tente novamente ou
          volte para a inbox.
        </div>

        {error.digest ? (
          <div
            style={{
              marginTop: 18,
              padding: '8px 12px',
              fontFamily: 'var(--font-ibm-plex-mono, ui-monospace), monospace',
              fontSize: 11,
              color: 'var(--muted, #777)',
              background: 'var(--s2)',
              borderRadius: 'var(--r2)',
              wordBreak: 'break-all',
            }}
            aria-label="Identificador do erro"
          >
            ref: {error.digest}
          </div>
        ) : null}

        <div
          style={{
            marginTop: 24,
            display: 'flex',
            gap: 10,
            justifyContent: 'center',
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            onClick={() => reset()}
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
              border: 'none',
              cursor: 'pointer',
              letterSpacing: '0.02em',
            }}
          >
            Tentar novamente
          </button>
          <Link
            href="/inbox"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '10px 16px',
              borderRadius: 'var(--r2)',
              background: 'var(--s2)',
              color: 'var(--text, inherit)',
              fontSize: 13,
              fontWeight: 600,
              textDecoration: 'none',
              border: '1px solid var(--b2)',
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
