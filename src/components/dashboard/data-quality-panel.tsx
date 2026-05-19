import { AlertTriangle, Database, GitPullRequestArrow, Inbox } from 'lucide-react'
import type { DataQualitySnapshot } from '@/lib/monitoring/data-quality-core'

function formatUpdatedAt(value: string): string {
  const timestamp = new Date(value).getTime()
  if (Number.isNaN(timestamp)) {
    return 'agora'
  }

  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(timestamp))
}

export function DashboardDataQualityPanel({
  snapshot,
}: {
  snapshot: DataQualitySnapshot | null
}) {
  if (!snapshot) {
    return null
  }

  const issueCount =
    snapshot.duplicateOpenConversationRows +
    snapshot.zeroDirectMessageOpenConversations +
    snapshot.unlinkedNamedGroups

  return (
    <section id="dashboard-data-quality" className="dashboard-data-quality-panel">
      <div className={`operations-data-quality-summary ${issueCount > 0 ? 'operations-data-quality-summary--active' : ''}`}>
        <div className="operations-data-quality-copy">
          <span>Auditoria de dados</span>
          <strong>{issueCount > 0 ? 'Limpeza operacional pendente' : 'Base sem alerta estrutural'}</strong>
          <small>Atualizado {formatUpdatedAt(snapshot.generatedAt)}</small>
        </div>
        <div className="operations-data-quality-total">
          <strong>{issueCount}</strong>
          <span>ponto{issueCount === 1 ? '' : 's'} de atencao</span>
        </div>
      </div>

      <div className="operations-data-quality-grid">
        <div className="operations-data-quality-card">
          <Database size={16} aria-hidden="true" />
          <span>Conversas abertas</span>
          <strong>{snapshot.openConversations}</strong>
          <small>Total atual em aberto.</small>
        </div>
        <div className="operations-data-quality-card">
          <GitPullRequestArrow size={16} aria-hidden="true" />
          <span>Duplicadas</span>
          <strong>{snapshot.duplicateOpenConversationRows}</strong>
          <small>Mesmo contato e squad com mais de uma conversa aberta.</small>
        </div>
        <div className="operations-data-quality-card">
          <Inbox size={16} aria-hidden="true" />
          <span>Vazias</span>
          <strong>{snapshot.zeroDirectMessageOpenConversations}</strong>
          <small>Conversas abertas sem historico de mensagens.</small>
        </div>
        <div className="operations-data-quality-card">
          <GitPullRequestArrow size={16} aria-hidden="true" />
          <span>Grupos sem squad</span>
          <strong>{snapshot.unlinkedNamedGroups}</strong>
          <small>Grupos nomeados sem squad padrao vinculado.</small>
        </div>
      </div>

      {issueCount > 0 ? (
        <div className="operations-data-quality-warning">
          <AlertTriangle size={17} aria-hidden="true" />
          Revisar duplicadas, vazias e grupos sem squad evita sumico de fila e leitura errada da operacao.
        </div>
      ) : null}

      <div className="operations-data-quality-samples">
        <div className="operations-data-quality-list">
          <h3>Duplicadas para revisar</h3>
          {snapshot.duplicateSamples.length > 0 ? (
            snapshot.duplicateSamples.slice(0, 4).map((sample) => (
              <div key={`${sample.contactId}:${sample.squadId}`} className="operations-data-quality-row">
                <div>
                  <strong>{sample.contactName}</strong>
                  <span>{sample.squadName}</span>
                  <small>{sample.count} conversas abertas para o mesmo contato.</small>
                </div>
              </div>
            ))
          ) : (
            <div className="operations-data-quality-row">
              <div>
                <strong>Nenhuma duplicada aberta</strong>
                <span>Estrutura OK</span>
              </div>
            </div>
          )}
        </div>

        <div className="operations-data-quality-list">
          <h3>Conversas vazias</h3>
          {snapshot.zeroDirectMessageSamples.length > 0 ? (
            snapshot.zeroDirectMessageSamples.slice(0, 4).map((sample) => (
              <div key={sample.conversationId} className="operations-data-quality-row">
                <div>
                  <strong>{sample.contactName}</strong>
                  <span>{sample.squadName}</span>
                  <small>{sample.contactPhone ?? 'Sem telefone registrado'}</small>
                </div>
              </div>
            ))
          ) : (
            <div className="operations-data-quality-row">
              <div>
                <strong>Nenhuma conversa vazia</strong>
                <span>Historico OK</span>
              </div>
            </div>
          )}
        </div>

        <div className="operations-data-quality-list">
          <h3>Grupos sem squad padrao</h3>
          {snapshot.unlinkedNamedGroupSamples.length > 0 ? (
            snapshot.unlinkedNamedGroupSamples.slice(0, 4).map((sample) => (
              <div key={sample.contactId} className="operations-data-quality-row">
                <div>
                  <strong>{sample.contactName}</strong>
                  <span>{sample.linkedSquadName ?? 'Sem squad vinculado'}</span>
                  <small>
                    {sample.linkedConversationStatus
                      ? `Conversa ${sample.linkedConversationStatus}`
                      : sample.contactPhone ?? 'Grupo sem conversa'}
                  </small>
                </div>
              </div>
            ))
          ) : (
            <div className="operations-data-quality-row">
              <div>
                <strong>Nenhum grupo sem squad</strong>
                <span>Vinculos OK</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
