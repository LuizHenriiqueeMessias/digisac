export default function ConversationLoading() {
  return (
    <div className="inbox-layout chat-layout--has-active">
      <section className="conv-panel" aria-hidden="true">
        <div className="conv-layout">
          <div className="conv-header">
            <div className="conv-header-title">Conversas</div>
            <div className="conv-skeleton-control" />
            <div className="conv-skeleton-search" />
          </div>
          <div className="conv-list">
            <div className="conv-skeleton-list">
              {Array.from({ length: 6 }).map((_, index) => (
                <div key={index} className="conv-skeleton-card">
                  <div className="conv-skeleton-avatar" />
                  <div className="conv-skeleton-copy">
                    <div className="conv-skeleton-line conv-skeleton-line--title" />
                    <div className="conv-skeleton-line conv-skeleton-line--preview" />
                  </div>
                  <div className="conv-skeleton-meta" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="chat-panel">
        <div className="empty-state chat-panel-empty">
          <div className="empty-code">Inbox</div>
          <div className="empty-label">Carregando conversa</div>
          <div className="empty-sub">Buscando o historico desta conversa...</div>
        </div>
      </section>
    </div>
  )
}
