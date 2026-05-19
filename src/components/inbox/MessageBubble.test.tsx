// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { act } from 'react'
import { MessageBubble } from './MessageBubble'
import type { MessageRow } from '@/types/inbox'

function makeMessage(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: 'msg-1',
    conversation_id: 'conv-1',
    external_id: 'ext-1',
    direction: 'inbound',
    body: 'Hello',
    sender_name: null,
    status: 'RECEIVED',
    created_at: '2026-03-26T12:00:00Z',
    body_tsv: null,
    media_type: null,
    media_url: null,
    ...overrides,
  }
}

function mockElementRect(element: Element, rect: { left: number; top: number; width: number; height: number }) {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () =>
      ({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
        x: rect.left,
        y: rect.top,
        toJSON: () => ({}),
      }) as DOMRect,
  })
}

describe('MessageBubble', () => {
  const defaultProps = {
    fallbackSenderName: 'Contato teste',
    onReply: () => {},
  }

  it('renders plain text paragraph when media_type is null', () => {
    const { container } = render(
      <MessageBubble
        message={makeMessage({ body: 'Hello world', media_type: null })}
        {...defaultProps}
      />
    )
    const p = container.querySelector('p.msg-body')
    expect(p).not.toBeNull()
    expect(p!.textContent).toBe('Hello world')
  })

  it('renders known mentions as clickable contact profiles', () => {
    render(
      <MessageBubble
        message={makeMessage({ body: 'Fala @Lucas Rosa hoje', media_type: null })}
        {...defaultProps}
        mentionDisplayNames={{ '555192483433': 'Lucas Rosa' }}
        mentionProfiles={{
          '555192483433': {
            displayName: 'Lucas Rosa',
            phone: '+55 51 9248-3433',
            avatarUrl: null,
          },
          'lucas rosa': {
            displayName: 'Lucas Rosa',
            phone: '+55 51 9248-3433',
            avatarUrl: null,
          },
        }}
      />
    )

    const mention = screen.getByRole('button', { name: /abrir perfil de lucas rosa/i })
    expect(mention).toHaveClass('msg-mention')
    expect(mention).toHaveTextContent('@Lucas Rosa')

    fireEvent.click(mention)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('+55 (51) 9248-3433')).toBeInTheDocument()
  })

  it('shows forward action for forwardable messages', () => {
    const forwarded: MessageRow[] = []

    render(
      <MessageBubble
        message={makeMessage({ body: 'Pode encaminhar', media_type: null })}
        {...defaultProps}
        onForward={(message) => forwarded.push(message)}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /encaminhar mensagem/i }))

    expect(forwarded).toHaveLength(1)
    expect(forwarded[0].body).toBe('Pode encaminhar')
  })

  it('opens edit dialog for recent outbound text messages', async () => {
    const onEdit = vi.fn().mockResolvedValue(undefined)
    const recentCreatedAt = new Date().toISOString()

    render(
      <MessageBubble
        message={makeMessage({
          direction: 'outbound',
          body: '*Yuri:* Texto antigo',
          status: 'sent',
          created_at: recentCreatedAt,
          external_id: 'zapi-msg-1',
        })}
        {...defaultProps}
        onEdit={onEdit}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /editar mensagem/i }))
    const textarea = screen.getByLabelText(/novo texto da mensagem/i)
    expect(textarea).toHaveValue('Texto antigo')

    fireEvent.change(textarea, { target: { value: 'Texto corrigido' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^salvar$/i }))
    })

    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'msg-1' }), 'Texto corrigido')
  })

  it('shows edited label on edited messages', () => {
    render(
      <MessageBubble
        message={makeMessage({
          direction: 'outbound',
          body: '*Yuri:* Texto corrigido',
          status: 'sent',
          edited_at: new Date().toISOString(),
        })}
        {...defaultProps}
      />
    )

    expect(screen.getByText('editada')).toBeInTheDocument()
  })

  it('shows forwarded label without the internal marker', () => {
    render(
      <MessageBubble
        message={makeMessage({ body: '*Yuri / Monkey:*\n[[_forwarded_]]\nMensagem original', direction: 'outbound' })}
        {...defaultProps}
      />
    )

    expect(screen.getByText('Encaminhada')).toBeInTheDocument()
    expect(screen.getByText('Mensagem original')).toBeInTheDocument()
    expect(screen.queryByText(/\[\[_forwarded_]]/)).toBeNull()
  })

  it('renders quote-only outbound replies as a quoted block instead of raw transport text', () => {
    render(
      <MessageBubble
        message={makeMessage({
          direction: 'outbound',
          body: '*Joao Miguel:*\n> Eu sou o Yuri da sg\n\nman',
          sender_name: 'Joao Miguel',
          status: 'sent',
        })}
        {...defaultProps}
        replySenderNameOverride="Yuri"
      />
    )

    expect(screen.getByText('Yuri')).toBeInTheDocument()
    expect(screen.getByText('Eu sou o Yuri da sg')).toBeInTheDocument()
    expect(screen.getByText('man')).toBeInTheDocument()
    expect(screen.queryByText('Mensagem respondida')).not.toBeInTheDocument()
    expect(screen.queryByText(/^> Eu sou o Yuri da sg$/)).not.toBeInTheDocument()
  })

  it('sanitizes ambiguous reply placeholders instead of showing fake contato labels', () => {
    render(
      <MessageBubble
        message={makeMessage({
          direction: 'inbound',
          body: '*Respondendo a Contato:*\n> Mensagem respondida\n\nO brabo',
          sender_name: null,
          status: 'received',
        })}
        {...defaultProps}
      />
    )

    expect(screen.queryByText('Contato')).not.toBeInTheDocument()
    expect(screen.getByText('Mensagem anterior')).toBeInTheDocument()
    expect(screen.getByText('O brabo')).toBeInTheDocument()
  })

  it('calls the quoted message jump handler when the quoted preview is clicked', () => {
    const onQuotedMessageClick = vi.fn()
    const message = makeMessage({
      direction: 'outbound',
      body: '*Joao Miguel:*\n> Eu sou o Yuri da sg\n\nman',
      sender_name: 'Joao Miguel',
      status: 'sent',
    })

    render(
      <MessageBubble
        message={message}
        {...defaultProps}
        replySenderNameOverride="Yuri"
        onQuotedMessageClick={onQuotedMessageClick}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /ir para mensagem respondida/i }))

    expect(onQuotedMessageClick).toHaveBeenCalledWith(expect.objectContaining({ id: message.id }))
  })

  it('uses senderNameOverride when building the reply target in group messages', () => {
    const onReply = vi.fn()

    render(
      <MessageBubble
        message={makeMessage({
          direction: 'inbound',
          body: 'boa',
          sender_name: null,
          status: 'received',
        })}
        fallbackSenderName="Grupo teste"
        onReply={onReply}
        senderNameOverride="Joao Miguel"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /responder mensagem/i }))

    expect(onReply).toHaveBeenCalledWith(expect.objectContaining({
      senderName: 'Joao Miguel',
      excerpt: 'boa',
    }))
  })

  it('prefers the current sticker label over a nested ambiguous reply placeholder when replying', () => {
    const onReply = vi.fn()

    render(
      <MessageBubble
        message={makeMessage({
          direction: 'inbound',
          body: '*Respondendo a Lucas:*\n> Mensagem respondida\n\n[[_sticker_]]',
          sender_name: 'Lucas',
          status: 'received',
          media_type: 'image',
          media_url: 'https://example.com/sticker.webp',
        })}
        {...defaultProps}
        onReply={onReply}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /responder mensagem/i }))

    expect(onReply).toHaveBeenCalledWith(expect.objectContaining({
      senderName: 'Lucas',
      excerpt: 'Figurinha',
    }))
  })

  it('prefers the outbound body prefix when it differs from the persisted sender name', () => {
    render(
      <MessageBubble
        message={makeMessage({
          direction: 'outbound',
          body: '*Joao Miguel:*\nTexto de teste',
          sender_name: 'Contato errado',
          status: 'sent',
        })}
        {...defaultProps}
      />
    )

    expect(screen.getByText('Joao Miguel')).toBeInTheDocument()
    expect(screen.queryByText('Contato errado')).not.toBeInTheDocument()
  })

  it('shows a clear failed delivery message for outbound failures', () => {
    render(
      <MessageBubble
        message={makeMessage({ body: '*Yuri:* Mensagem com erro', direction: 'outbound', status: 'failed' })}
        {...defaultProps}
      />
    )

    expect(screen.getByText('Falha no envio. A mensagem nao chegou ao WhatsApp.')).toBeInTheDocument()
    expect(screen.getByLabelText('Falha na entrega')).toBeInTheDocument()
  })

  it('shows forward action for audio-only messages', () => {
    const forwarded: MessageRow[] = []

    render(
      <MessageBubble
        message={makeMessage({ body: '', media_type: 'audio', media_url: 'https://example.com/audio.ogg' })}
        {...defaultProps}
        onForward={(message) => forwarded.push(message)}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /encaminhar mensagem/i }))

    expect(forwarded).toHaveLength(1)
    expect(forwarded[0].media_type).toBe('audio')
  })

  it('renders img element with src=media_url when media_type is image', () => {
    const url = 'https://example.com/photo.jpg'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'image', media_url: url, body: '' })}
        {...defaultProps}
      />
    )
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    expect(img!.getAttribute('src')).toBe(url)
  })

  it('opens image preview inside the system when the image is clicked', () => {
    const url = 'https://example.com/photo.jpg'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'image', media_url: url, body: '' })}
        {...defaultProps}
      />
    )

    const trigger = container.querySelector('button.msg-media-trigger')
    expect(trigger).not.toBeNull()

    fireEvent.click(trigger!)

    const previewImage = document.body.querySelector('.media-preview-image')
    expect(previewImage).not.toBeNull()
    expect(previewImage!.getAttribute('src')).toBe(url)
  })

  it('lets the user zoom into the clicked image area and reset the preview', () => {
    const url = 'https://example.com/photo.jpg'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'image', media_url: url, body: '' })}
        {...defaultProps}
      />
    )

    fireEvent.click(container.querySelector('button.msg-media-trigger')!)

    const previewImage = document.body.querySelector('.media-preview-image') as HTMLImageElement
    const previewShell = document.body.querySelector('.media-preview-shell') as HTMLElement
    const previewViewport = document.body.querySelector('.media-preview-viewport') as HTMLElement
    mockElementRect(previewViewport, { left: 0, top: 0, width: 600, height: 400 })
    mockElementRect(previewShell, { left: 100, top: 50, width: 400, height: 200 })
    expect(previewImage.style.transform).toContain('scale(1)')

    fireEvent.click(screen.getByRole('button', { name: /ampliar imagem/i }))
    expect(previewImage.style.transform).toContain('scale(1.5)')
    expect(screen.getByText('150%')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /ajustar imagem/i }))
    expect(previewImage.style.transform).toContain('scale(1)')

    fireEvent.click(previewShell, { clientX: 200, clientY: 100 })
    expect(previewImage.style.transform).toContain('scale(2)')
    expect(previewImage.style.transform).toContain('translate3d(100px, 0px, 0)')
  })

  it('renders caption text below image when body is non-empty and media_type is image', () => {
    const url = 'https://example.com/photo.jpg'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'image', media_url: url, body: 'Caption text' })}
        {...defaultProps}
      />
    )
    const p = container.querySelector('p.msg-body')
    expect(p).not.toBeNull()
    expect(p!.textContent).toBe('Caption text')
  })

  it('renders custom audio player when media_type is audio', () => {
    const url = 'https://example.com/audio.ogg'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'audio', media_url: url })}
        {...defaultProps}
      />
    )
    const audio = container.querySelector('audio')
    expect(audio).not.toBeNull()
    expect(audio!.querySelector('source')!.getAttribute('src')).toBe(url)
    expect(screen.getByRole('button', { name: 'Reproduzir audio' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Abrir' })).toHaveAttribute('href', url)
  })

  it('renders video element with controls attribute when media_type is video', () => {
    const url = 'https://example.com/video.mp4'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'video', media_url: url })}
        {...defaultProps}
      />
    )
    const video = container.querySelector('video')
    expect(video).not.toBeNull()
    expect(video!.hasAttribute('controls')).toBe(true)
  })

  it('renders the caption text below the video preview', () => {
    const url = 'https://example.com/video.mp4'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'video', media_url: url, body: 'Mensagem antes do video' })}
        {...defaultProps}
      />
    )

    const body = container.querySelector('p.msg-body')
    const video = container.querySelector('video')

    expect(body).not.toBeNull()
    expect(video).not.toBeNull()
    expect(body!.textContent).toBe('Mensagem antes do video')
    expect(Boolean(video!.compareDocumentPosition(body!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
  })

  it('renders anchor with download attribute when media_type is document', () => {
    const url = 'https://example.com/file.pdf'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'document', media_url: url, body: 'file.pdf' })}
        {...defaultProps}
      />
    )
    const a = container.querySelector('a[download]')
    expect(a).not.toBeNull()
    expect(a!.textContent).toContain('file.pdf')
    expect(a!.textContent).toContain('Arquivo PDF')
    expect(container.querySelector('.msg-document--pdf')).not.toBeNull()
  })

  it('renders zip documents with extension badge', () => {
    const url = 'https://example.com/downloads/Fotos%20Alma%20%26%20Pe.zip'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'document', media_url: url, body: '' })}
        {...defaultProps}
      />
    )

    const a = container.querySelector('a[download]')
    expect(a).not.toBeNull()
    expect(a!.getAttribute('download')).toBe('Fotos Alma & Pe.zip')
    expect(a!.textContent).toContain('ZIP')
    expect(container.querySelector('.msg-document--zip')).not.toBeNull()
  })

  it('normalizes docx downloads stored with a MIME-like suffix', () => {
    const url =
      'https://example.supabase.co/storage/v1/object/public/media/conv-1/3EB042BE7DFB33096364C1.vnd.openxmlformats-officedocument.wordprocessingml.document'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'document', media_url: url, body: '' })}
        {...defaultProps}
      />
    )

    const a = container.querySelector('a[download]')
    expect(a).not.toBeNull()
    expect(a!.getAttribute('download')).toBe('3EB042BE7DFB33096364C1.docx')
    expect(a!.getAttribute('href')).toContain('/api/media/download?')
    expect(a!.textContent).toContain('Arquivo DOCX')
    expect(container.querySelector('.msg-document--docx')).not.toBeNull()
  })

  it('renders body as fallback text when media_type is set but media_url is null', () => {
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'image', media_url: null, body: 'Upload failed' })}
        {...defaultProps}
      />
    )
    // Should NOT render img since media_url is null
    const img = container.querySelector('img')
    expect(img).toBeNull()
    // Should render body text as plain paragraph
    const p = container.querySelector('p.msg-body')
    expect(p).not.toBeNull()
    expect(p!.textContent).toBe('Upload failed')
  })

  it('renders sticker image with sticker styling when media_type is sticker', () => {
    const url = 'https://example.com/sticker.webp'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'sticker', media_url: url, body: '' })}
        {...defaultProps}
      />
    )

    const sticker = container.querySelector('img.msg-sticker')
    expect(sticker).not.toBeNull()
    expect(sticker!.getAttribute('src')).toBe(url)
  })

  it('renders sticker styling for fallback sticker messages stored as images', () => {
    const url = 'https://example.com/sticker.webp'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ media_type: 'image', media_url: url, body: '[[_sticker_]]' })}
        {...defaultProps}
      />
    )

    const sticker = container.querySelector('img.msg-sticker')
    expect(sticker).not.toBeNull()
    expect(sticker!.getAttribute('src')).toBe(url)
    expect(container.querySelector('p.msg-body')?.textContent ?? '').toBe('')
  })

  it('renders outbound styling when direction is missing but body has outbound prefix', () => {
    const { container } = render(
      <MessageBubble
        message={makeMessage({
          direction: '' as MessageRow['direction'],
          sender_name: 'Yuri Monkey',
          body: '*Yuri Monkey:* oi',
          status: 'sent',
        })}
        {...defaultProps}
      />
    )

    const row = container.querySelector('.msg-row')
    const bubble = container.querySelector('.msg-outbound')

    expect(row).toHaveClass('is-outbound')
    expect(bubble).not.toBeNull()
  })

  it('uses the configured head squad instead of appending the current conversation squad', () => {
    render(
      <MessageBubble
        message={makeMessage({
          direction: 'outbound',
          sender_name: 'Milena',
          body: '*Milena:* Bom dia',
          status: 'sent',
        })}
        currentSquadName="Black Panther"
        {...defaultProps}
      />
    )

    expect(screen.getByText('Milena / Jaguar')).toBeInTheDocument()
    expect(screen.queryByText('Milena / Black Panther')).toBeNull()
  })

  it('shows the logged user identity for pending outbound messages without sender_name', () => {
    render(
      <MessageBubble
        message={makeMessage({
          direction: 'outbound',
          sender_name: null,
          body: 'Oi',
          status: 'pending',
        })}
        currentUserDisplayName="CodeHub / TI"
        {...defaultProps}
      />
    )

    expect(screen.getByText('CodeHub / TI')).toBeInTheDocument()
  })

  it('does not attribute confirmed outbound messages without sender_name to the logged user', () => {
    render(
      <MessageBubble
        message={makeMessage({
          direction: 'outbound',
          sender_name: null,
          body: '.',
          status: 'read',
        })}
        currentUserDisplayName="Guilherme / Black Panther"
        {...defaultProps}
      />
    )

    expect(screen.getByText('Atendente')).toBeInTheDocument()
    expect(screen.queryByText('Guilherme / Black Panther')).toBeNull()
  })

  it('uses the outbound body prefix when sender_name is unavailable', () => {
    render(
      <MessageBubble
        message={makeMessage({
          direction: 'outbound',
          sender_name: null,
          body: '*Yuri Rosa*: Cara a gente tem como metrica que segunda feira e um dia ruim',
          status: 'sent',
        })}
        currentUserDisplayName="CodeHub / TI"
        {...defaultProps}
      />
    )

    expect(screen.getByText('Yuri Rosa')).toBeInTheDocument()
    expect(screen.queryByText('CodeHub / TI')).toBeNull()
    expect(screen.getByText('Cara a gente tem como metrica que segunda feira e um dia ruim')).toBeInTheDocument()
    expect(screen.queryByText(/^\*Yuri Rosa/)).toBeNull()
  })

  it('prefers the body prefix sender when it conflicts with the persisted outbound sender_name', () => {
    render(
      <MessageBubble
        message={makeMessage({
          direction: 'outbound',
          sender_name: 'Ezequiel',
          body: '*Maria Gabriela:* Segue o arquivo',
          status: 'sent',
        })}
        currentUserDisplayName="Ezequiel"
        {...defaultProps}
      />
    )

    expect(screen.getByText('Maria Gabriela / Financeiro')).toBeInTheDocument()
    expect(screen.queryByText('Ezequiel')).toBeNull()
    expect(screen.getByText('Segue o arquivo')).toBeInTheDocument()
  })

  it('resolves known head sender names to their official squad instead of the conversation squad', () => {
    render(
      <MessageBubble
        message={makeMessage({
          direction: 'outbound',
          sender_name: null,
          body: '*Maria Gabriela*: Segue o arquivo',
          status: 'sent',
        })}
        currentUserDisplayName="CodeHub / TI"
        currentSquadName="Jaguar"
        {...defaultProps}
      />
    )

    expect(screen.getByText('Maria Gabriela / Financeiro')).toBeInTheDocument()
    expect(screen.queryByText('Maria Gabriela / Jaguar')).toBeNull()
    expect(screen.queryByText('CodeHub / TI')).toBeNull()
  })

  it('removes an accidental conversation squad suffix from persisted sender labels', () => {
    render(
      <MessageBubble
        message={makeMessage({
          direction: 'outbound',
          sender_name: 'CodeHub / TI / Jaguar',
          body: 'Oi',
          status: 'sent',
        })}
        currentUserDisplayName="CodeHub / TI"
        currentSquadName="Jaguar"
        {...defaultProps}
      />
    )

    expect(screen.getByText('CodeHub / TI')).toBeInTheDocument()
    expect(screen.queryByText('CodeHub / TI / Jaguar')).toBeNull()
  })

  it('renders inbound avatar when avatar url is provided', () => {
    const url = 'https://example.com/avatar.jpg'
    const { container } = render(
      <MessageBubble
        message={makeMessage({ direction: 'inbound', body: 'Oi' })}
        avatarUrl={url}
        {...defaultProps}
      />
    )

    const avatarImage = container.querySelector('.msg-avatar-wrap img')
    expect(avatarImage).not.toBeNull()
    expect(avatarImage!.getAttribute('src')).toBe(url)
  })

  it('replaces opaque numeric mentions with participant names', () => {
    const { getByText, queryByText } = render(
      <MessageBubble
        message={makeMessage({
          direction: 'inbound',
          body: '@115457898070138',
        })}
        mentionDisplayNames={{ '115457898070138': 'E.Mendes' }}
        {...defaultProps}
      />
    )

    expect(getByText('@E.Mendes')).toBeInTheDocument()
    expect(queryByText('@115457898070138')).toBeNull()
  })

  it('falls back to a readable identifier for opaque mentions without a match', () => {
    const { getByText, queryByText } = render(
      <MessageBubble
        message={makeMessage({
          direction: 'inbound',
          body: '@115457898070138',
        })}
        currentUserDisplayName="Yuri Monkey"
        {...defaultProps}
      />
    )

    expect(getByText('@perfil 070138')).toBeInTheDocument()
    expect(queryByText('@Yuri Monkey')).toBeNull()
    expect(queryByText('@mencionado')).toBeNull()
  })

  it('renders a deleted-message placeholder instead of the original body', () => {
    render(
      <MessageBubble
        message={makeMessage({
          body: 'Texto secreto que foi apagado',
          deleted_at: new Date().toISOString(),
          deleted_scope: 'everyone',
        })}
        {...defaultProps}
      />
    )

    expect(screen.getByText(/Mensagem apagada/i)).toBeInTheDocument()
    expect(screen.queryByText('Texto secreto que foi apagado')).toBeNull()
  })

  it('renders inline links for plain-text message bodies', () => {
    render(
      <MessageBubble
        message={makeMessage({
          direction: 'inbound',
          body: 'Acesse https://example.com/teste agora',
        })}
        {...defaultProps}
      />
    )

    const link = screen.getByRole('link', { name: 'https://example.com/teste' })
    expect(link).toHaveAttribute('href', 'https://example.com/teste')
    expect(link).toHaveAttribute('target', '_blank')
  })
})
