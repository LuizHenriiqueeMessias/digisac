'use client'

import { useState } from 'react'
import { Check, Clipboard, MessageSquareText } from 'lucide-react'

const MONDAY_TEMPLATES = [
  {
    id: 'blank',
    title: 'Modelo limpo',
    description: 'Use para qualquer executor mapeado.',
    body: [
      '/monday',
      'Cliente: ',
      'Tarefa: ',
      'Descricao: ',
      'Prazo: ',
      'Pessoa: ',
      'Nivel: ',
    ].join('\n'),
  },
  {
    id: 'william',
    title: 'Exemplo William',
    description: 'Direciona para o quadro novo do William.',
    body: [
      '/monday',
      'Cliente: Cliente',
      'Tarefa: Ajuste operacional',
      'Descricao: Descreva aqui a demanda com contexto.',
      'Prazo: 30/05',
      'Pessoa: William',
      'Nivel: 2',
    ].join('\n'),
  },
  {
    id: 'urgent',
    title: 'Resposta imediata',
    description: 'Use Nivel 4 quando a demanda for urgente.',
    body: [
      '/monday',
      'Cliente: Cliente',
      'Tarefa: Retorno urgente',
      'Descricao: Cliente precisa de retorno imediato.',
      'Prazo: 30/05',
      'Pessoa: Alexandre',
      'Nivel: 4',
    ].join('\n'),
  },
]

async function notify(type: 'success' | 'error', message: string) {
  const { toast } = await import('sonner')
  toast[type](message)
}

export function MondayCommandTemplateCard() {
  const [copiedId, setCopiedId] = useState<string | null>(null)

  async function copyTemplate(id: string, body: string) {
    try {
      await navigator.clipboard.writeText(body)
      setCopiedId(id)
      await notify('success', 'Template copiado.')
      window.setTimeout(() => setCopiedId(null), 1800)
    } catch {
      await notify('error', 'Nao foi possivel copiar o template.')
    }
  }

  return (
    <section className="settings-card automation-template-card" aria-labelledby="monday-template-title">
      <div className="settings-card-kicker">Automacoes</div>
      <h2 id="monday-template-title" className="settings-card-title">Templates /monday</h2>
      <p className="settings-copy">
        Copie um modelo pronto e envie no grupo autorizado do WhatsApp.
      </p>

      <div className="automation-template-list">
        {MONDAY_TEMPLATES.map((template) => {
          const isCopied = copiedId === template.id

          return (
            <article key={template.id} className="automation-template-block">
              <div className="automation-template-head">
                <span className="automation-template-icon" aria-hidden="true">
                  <MessageSquareText size={16} />
                </span>
                <div>
                  <strong>{template.title}</strong>
                  <span>{template.description}</span>
                </div>
              </div>
              <pre>{template.body}</pre>
              <button
                type="button"
                className="automation-action automation-action-secondary"
                onClick={() => void copyTemplate(template.id, template.body)}
              >
                {isCopied ? (
                  <Check size={16} aria-hidden="true" />
                ) : (
                  <Clipboard size={16} aria-hidden="true" />
                )}
                {isCopied ? 'Copiado' : 'Copiar'}
              </button>
            </article>
          )
        })}
      </div>
    </section>
  )
}
