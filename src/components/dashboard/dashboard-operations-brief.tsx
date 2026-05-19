import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileText,
  ShieldCheck,
  SplitSquareVertical,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import type { AccessAuditSnapshot } from '@/lib/monitoring/access-audit'
import type { DataQualitySnapshot } from '@/lib/monitoring/data-quality-core'
import type { MediaReliabilitySnapshot } from '@/lib/monitoring/media-reliability-core'
import type { SupportAccountSeparationSnapshot } from '@/lib/monitoring/support-account-separation'

type OperationsBriefCard = {
  label: string
  value: number
  detail: string
  icon: LucideIcon
}

function formatUpdatedAt(value: string | null | undefined): string {
  const timestamp = new Date(value ?? '').getTime()
  if (Number.isNaN(timestamp)) {
    return 'agora'
  }

  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(timestamp))
}

function getMediaIssueCount(snapshot: MediaReliabilitySnapshot | null): number {
  return snapshot ? snapshot.failedOutboundCount + snapshot.mediaWithoutUrlCount : 0
}

function getAccessIssueCount(snapshot: AccessAuditSnapshot | null): number {
  return snapshot
    ? snapshot.missingProfiles +
        snapshot.profilesWithoutAuth +
        snapshot.unconfirmedUsers +
        snapshot.operationalWithoutSquad +
        snapshot.invalidRoleProfiles
    : 0
}

function getAccountIssueCount(snapshot: SupportAccountSeparationSnapshot | null): number {
  return snapshot
    ? snapshot.conversationContactAccountMismatches +
        snapshot.messageAccountMismatches +
        snapshot.namedAccountMismatches
    : 0
}

function getDataIssueCount(snapshot: DataQualitySnapshot | null): number {
  return snapshot
    ? snapshot.duplicateOpenConversationRows +
        snapshot.zeroDirectMessageOpenConversations +
        snapshot.unlinkedNamedGroups
    : 0
}

function getLatestUpdate(...values: Array<string | null | undefined>): string {
  const timestamps = values
    .map((value) => new Date(value ?? '').getTime())
    .filter((value) => !Number.isNaN(value))

  if (timestamps.length === 0) {
    return 'agora'
  }

  return formatUpdatedAt(new Date(Math.max(...timestamps)).toISOString())
}

export function DashboardOperationsBrief({
  mediaReliability,
  supportAccountSeparation,
  accessAudit,
  dataQuality,
}: {
  mediaReliability: MediaReliabilitySnapshot | null
  supportAccountSeparation: SupportAccountSeparationSnapshot | null
  accessAudit: AccessAuditSnapshot | null
  dataQuality: DataQualitySnapshot | null
}) {
  const mediaIssues = getMediaIssueCount(mediaReliability)
  const accountIssues = getAccountIssueCount(supportAccountSeparation)
  const accessIssues = getAccessIssueCount(accessAudit)
  const dataIssues = getDataIssueCount(dataQuality)
  const totalIssues = mediaIssues + accountIssues + accessIssues + dataIssues

  const cards: OperationsBriefCard[] = [
    {
      label: 'Midia',
      value: mediaIssues,
      detail: mediaReliability
        ? `${mediaReliability.sentDocumentCount} docs enviados`
        : 'Sem leitura',
      icon: FileText,
    },
    {
      label: 'Contas',
      value: accountIssues,
      detail: supportAccountSeparation
        ? supportAccountSeparation.openByAccount.map((account) => `${account.name}: ${account.count}`).join(' / ') || 'Sem abertas'
        : 'Sem leitura',
      icon: SplitSquareVertical,
    },
    {
      label: 'Acessos',
      value: accessIssues,
      detail: accessAudit ? `${accessAudit.confirmedUsers} logins confirmados` : 'Sem leitura',
      icon: UsersRound,
    },
    {
      label: 'Dados',
      value: dataIssues,
      detail: dataQuality ? `${dataQuality.openConversations} conversas abertas` : 'Sem leitura',
      icon: Database,
    },
  ]
  const visibleCards = totalIssues > 0 ? cards.filter((card) => card.value > 0) : cards

  return (
    <section className={`dashboard-ops-brief ${totalIssues > 0 ? 'dashboard-ops-brief--active' : ''}`}>
      <div className="dashboard-ops-brief-head">
        <div>
          <span>Monitoramento tecnico</span>
          <strong>{totalIssues > 0 ? `${totalIssues} ajuste${totalIssues === 1 ? '' : 's'} para revisar` : 'Estrutura operacional OK'}</strong>
          <small>
            Atualizado {getLatestUpdate(
              mediaReliability?.generatedAt,
              supportAccountSeparation?.generatedAt,
              accessAudit?.generatedAt,
              dataQuality?.generatedAt
            )}
          </small>
        </div>
        <div className="dashboard-ops-status">
          {totalIssues > 0 ? <AlertTriangle size={16} aria-hidden="true" /> : <ShieldCheck size={16} aria-hidden="true" />}
          {totalIssues > 0 ? 'Revisar sem urgencia de atendimento' : 'Sem alerta estrutural'}
        </div>
      </div>

      <div className="dashboard-ops-brief-grid">
        {visibleCards.map((card) => {
          const Icon = card.icon
          return (
            <div key={card.label} className={`dashboard-ops-pill ${card.value > 0 ? 'dashboard-ops-pill--active' : ''}`}>
              <Icon size={15} aria-hidden="true" />
              <span>{card.label}</span>
              <strong>{card.value}</strong>
              <small>{card.detail}</small>
            </div>
          )
        })}
      </div>

      {totalIssues > 0 ? (
        <details className="dashboard-ops-details">
          <summary>Ver detalhes tecnicos</summary>
          <div className="dashboard-ops-details-grid">
            {mediaReliability?.samples.slice(0, 3).map((sample) => (
              <div key={`media:${sample.messageId}`}>
                <strong>{sample.contactName}</strong>
                <span>Midia / {sample.squadName} / {sample.status ?? 'sem status'}</span>
              </div>
            ))}
            {supportAccountSeparation?.samples.slice(0, 3).map((sample) => (
              <div key={`account:${sample.kind}:${sample.id}`}>
                <strong>{sample.contactName}</strong>
                <span>Conta / {sample.supportAccountName}</span>
              </div>
            ))}
            {accessAudit?.samples.slice(0, 3).map((sample) => (
              <div key={`access:${sample.userId}:${sample.issue}`}>
                <strong>{sample.name}</strong>
                <span>Acesso / {sample.issue}</span>
              </div>
            ))}
            {dataQuality?.zeroDirectMessageSamples.slice(0, 3).map((sample) => (
              <div key={`data:${sample.conversationId}`}>
                <strong>{sample.contactName}</strong>
                <span>Dados / conversa vazia</span>
              </div>
            ))}
          </div>
        </details>
      ) : (
        <div className="dashboard-ops-clean">
          <CheckCircle2 size={15} aria-hidden="true" />
          Auditorias recolhidas para a dashboard ficar focada em clientes, respostas e fila.
        </div>
      )}
    </section>
  )
}
