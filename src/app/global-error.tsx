'use client'

import { useEffect } from 'react'

interface GlobalErrorProps {
  error: Error & { digest?: string }
  reset: () => void
}

export default function GlobalError({ error, reset }: GlobalErrorProps) {
  useEffect(() => {
    if (typeof window !== 'undefined') {
      console.error('[app:global-error]', {
        message: error.message,
        digest: error.digest,
        stack: error.stack,
      })
    }
  }, [error])

  return (
    <html lang="pt-BR">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          background: '#0e0e0e',
          color: '#f1f1f1',
          fontFamily:
            'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
        }}
      >
        <div
          style={{
            maxWidth: 480,
            width: '100%',
            textAlign: 'center',
            padding: '36px 28px',
            border: '1px solid #2a2a2a',
            borderRadius: 14,
            background: '#161616',
          }}
        >
          <div
            style={{
              fontSize: 48,
              letterSpacing: '0.04em',
              fontWeight: 800,
              marginBottom: 12,
              color: '#f5f5f5',
            }}
          >
            ERRO CRITICO
          </div>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>
            A aplicacao precisou ser recarregada
          </div>
          <div
            style={{
              fontSize: 13,
              color: '#a0a0a0',
              maxWidth: 360,
              margin: '0 auto',
              lineHeight: 1.5,
            }}
          >
            Tivemos um erro grave fora do escopo de uma pagina especifica. Tente
            recarregar a aplicacao.
          </div>

          {error.digest ? (
            <div
              style={{
                marginTop: 18,
                padding: '8px 12px',
                fontFamily: 'ui-monospace, "SFMono-Regular", Menlo, monospace',
                fontSize: 11,
                color: '#888',
                background: '#1f1f1f',
                borderRadius: 8,
                wordBreak: 'break-all',
              }}
              aria-label="Identificador do erro"
            >
              ref: {error.digest}
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => reset()}
            style={{
              marginTop: 24,
              padding: '10px 18px',
              borderRadius: 10,
              background: '#f5f5f5',
              color: '#111',
              fontSize: 13,
              fontWeight: 700,
              border: 'none',
              cursor: 'pointer',
              letterSpacing: '0.02em',
            }}
          >
            Recarregar aplicacao
          </button>
        </div>
      </body>
    </html>
  )
}
