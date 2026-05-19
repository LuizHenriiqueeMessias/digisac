import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

interface EmptyStateProps {
  /**
   * Big uppercase eyebrow above the label (e.g. "404", "INBOX", "ERRO").
   * Rendered with the .empty-code class — display font, large.
   */
  code?: ReactNode
  /** Short uppercase/mono label that names the state. Required. */
  label: ReactNode
  /** Optional body copy below the label. */
  description?: ReactNode
  /** Optional action area (buttons, links). Rendered below the description. */
  action?: ReactNode
  /** Additional className appended to the wrapper. */
  className?: string
  /**
   * Optional variant for context-specific layouts already defined in
   * globals.css (e.g. "chat-panel-empty"). Each variant is applied as
   * `empty-state ${variant}`.
   */
  variant?: string
}

/**
 * Reusable empty-state surface. Wraps the existing `.empty-state` CSS
 * pattern (defined in src/app/globals.css) so callers can write
 *
 *   <EmptyState code="404" label="Pagina nao encontrada" description="..." />
 *
 * instead of repeating the same div/class structure across the app.
 */
export function EmptyState({
  code,
  label,
  description,
  action,
  className,
  variant,
}: EmptyStateProps) {
  return (
    <div className={cn('empty-state', variant, className)} role="status">
      {code ? <div className="empty-code">{code}</div> : null}
      <div className="empty-label">{label}</div>
      {description ? <div className="empty-sub">{description}</div> : null}
      {action ? <div className="empty-actions">{action}</div> : null}
    </div>
  )
}
