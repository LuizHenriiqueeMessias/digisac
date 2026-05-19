import type { CSSProperties } from 'react'

/**
 * Skeleton placeholder shown while message history is loading, in place
 * of the plain "Carregando mensagens..." text that the inbox currently
 * renders. Mimics the rhythm of a real conversation — alternating
 * inbound/outbound bubbles of varying widths — so the user perceives
 * "the chat is almost ready" rather than "nothing is happening".
 *
 * Pure presentational. No data, no realtime, no fetch — safe to drop
 * anywhere a loading state is needed. Adopt by replacing the existing
 * `<div className="empty-state chat-panel-empty"><div className="empty-label">
 * Carregando mensagens...</div></div>` block with `<MessageThreadSkeleton />`.
 *
 * Uses inline styles only so it does not depend on changes to
 * globals.css (which is under active WIP).
 */

const SKELETON_BUBBLES: Array<{ side: 'in' | 'out'; width: number }> = [
  { side: 'in', width: 220 },
  { side: 'in', width: 160 },
  { side: 'out', width: 180 },
  { side: 'in', width: 260 },
  { side: 'out', width: 140 },
  { side: 'out', width: 220 },
  { side: 'in', width: 200 },
  { side: 'out', width: 170 },
]

const baseBubbleStyle: CSSProperties = {
  height: 32,
  borderRadius: 14,
  background: 'var(--s2, rgba(255,255,255,0.04))',
  position: 'relative',
  overflow: 'hidden',
}

const shimmerStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  background:
    'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.05) 50%, transparent 100%)',
  animation: 'msg-skeleton-shimmer 1.4s ease-in-out infinite',
}

export function MessageThreadSkeleton() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Carregando mensagens"
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: '24px 18px',
        overflow: 'hidden',
      }}
    >
      <style>{`
        @keyframes msg-skeleton-shimmer {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
      `}</style>
      {SKELETON_BUBBLES.map((bubble, index) => (
        <div
          key={index}
          style={{
            display: 'flex',
            justifyContent: bubble.side === 'out' ? 'flex-end' : 'flex-start',
          }}
        >
          <div style={{ ...baseBubbleStyle, width: bubble.width }}>
            <div style={shimmerStyle} />
          </div>
        </div>
      ))}
      <span
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          overflow: 'hidden',
          clip: 'rect(0 0 0 0)',
          clipPath: 'inset(50%)',
          whiteSpace: 'nowrap',
        }}
      >
        Carregando mensagens
      </span>
    </div>
  )
}
