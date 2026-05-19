import { Check, CheckCheck, X, Loader2 } from 'lucide-react'

interface DeliveryStatusIconProps {
  status: string
}

export function DeliveryStatusIcon({ status }: DeliveryStatusIconProps) {
  const iconStyle = { width: 12, height: 12 }

  switch (status) {
    case 'pending':
      return (
        <span aria-label="Enviando" title="Enviando">
          <Loader2 style={{ ...iconStyle, color: 'var(--t3)', animation: 'spin 1s linear infinite' }} />
        </span>
      )
    case 'sent':
      return (
        <span aria-label="Enviado" title="Enviado">
          <Check style={{ ...iconStyle, color: 'var(--t3)' }} />
        </span>
      )
    case 'delivered':
      return (
        <span aria-label="Entregue" title="Entregue">
          <CheckCheck style={{ ...iconStyle, color: 'var(--t3)' }} />
        </span>
      )
    case 'read':
      return (
        <span aria-label="Lido" title="Lido">
          <CheckCheck style={{ ...iconStyle, color: 'var(--lime)' }} />
        </span>
      )
    case 'failed':
      return (
        <span aria-label="Falha na entrega" title="Falha na entrega">
          <X style={{ ...iconStyle, color: 'var(--red)' }} />
        </span>
      )
    default:
      return null
  }
}
