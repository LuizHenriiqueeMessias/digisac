// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { EmptyState } from './empty-state'

describe('EmptyState', () => {
  it('renders the required label', () => {
    render(<EmptyState label="Carregando" />)
    expect(screen.getByText('Carregando')).not.toBeNull()
  })

  it('exposes a role="status" wrapper for assistive tech', () => {
    render(<EmptyState label="Sem dados" />)
    expect(screen.getByRole('status')).not.toBeNull()
  })

  it('renders the optional code, description, and action when provided', () => {
    render(
      <EmptyState
        code="404"
        label="Pagina nao encontrada"
        description="Verifique o link ou volte para a inbox."
        action={<button type="button">Voltar</button>}
      />
    )
    expect(screen.getByText('404')).not.toBeNull()
    expect(screen.getByText('Pagina nao encontrada')).not.toBeNull()
    expect(screen.getByText('Verifique o link ou volte para a inbox.')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Voltar' })).not.toBeNull()
  })

  it('omits the empty-code element when code is not passed', () => {
    const { container } = render(<EmptyState label="Sem ações" />)
    expect(container.querySelector('.empty-code')).toBeNull()
  })

  it('omits the empty-sub element when description is not passed', () => {
    const { container } = render(<EmptyState label="Pronto" />)
    expect(container.querySelector('.empty-sub')).toBeNull()
  })

  it('omits the empty-actions element when action is not passed', () => {
    const { container } = render(<EmptyState label="Pronto" />)
    expect(container.querySelector('.empty-actions')).toBeNull()
  })

  it('applies the variant class alongside the base empty-state class', () => {
    const { container } = render(
      <EmptyState label="Carregando conversa" variant="chat-panel-empty" />
    )
    const wrapper = container.firstChild as HTMLElement
    expect(wrapper.classList.contains('empty-state')).toBe(true)
    expect(wrapper.classList.contains('chat-panel-empty')).toBe(true)
  })

  it('appends a custom className without dropping the base class', () => {
    const { container } = render(
      <EmptyState label="Pronto" className="custom-thing" />
    )
    const wrapper = container.firstChild as HTMLElement
    expect(wrapper.classList.contains('empty-state')).toBe(true)
    expect(wrapper.classList.contains('custom-thing')).toBe(true)
  })

  it('accepts ReactNode label (not just strings)', () => {
    render(
      <EmptyState
        label={
          <span data-testid="rich-label">
            <strong>Erro</strong> grave
          </span>
        }
      />
    )
    expect(screen.getByTestId('rich-label')).not.toBeNull()
  })

  it('always emits the empty-label element', () => {
    const { container } = render(<EmptyState label="X" />)
    expect(container.querySelector('.empty-label')).not.toBeNull()
  })
})
