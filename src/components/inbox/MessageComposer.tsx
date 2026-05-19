'use client'
/* eslint-disable @next/next/no-img-element */

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react'
import { createPortal } from 'react-dom'
import dynamic from 'next/dynamic'
import { ClipboardList, FileText, Image as ImageIcon, Loader2, Paperclip, Send, Smile, X } from 'lucide-react'
import type { EmojiClickData } from 'emoji-picker-react'
import { createClient as createBrowserSupabaseClient } from '@/lib/supabase/client'
import {
  formatReplyBody,
  normalizeMessageRow,
  type ReplyTarget,
} from '@/lib/inbox/message-format'
import {
  collectMentionIdentifiersForText,
  getMentionTriggerAtCursor,
  normalizeMentionAllTransportText,
  participantMatchesMentionQuery,
  replaceMentionLabelsWithIdentifiers,
  upsertMentionSelection,
  type MentionableParticipant,
  type MentionSelection,
} from '@/lib/inbox/mention-compose'
import type { MessageRow } from '@/types/inbox'

type Participant = MentionableParticipant
type AttachmentMediaType = 'image' | 'video' | 'document'

type PendingAttachment = {
  file: File
  previewUrl: string | null
  mediaType: AttachmentMediaType
}

type SendProgress = {
  current: number
  total: number
  label: string
}

type SlashCommandTemplate = {
  id: string
  title: string
  description: string
  command: string
  body: string
  keywords: string[]
}

const MAX_ATTACHMENT_COUNT = 10
const MAX_ATTACHMENT_SIZE_MB = 100
const MAX_ATTACHMENT_SIZE = MAX_ATTACHMENT_SIZE_MB * 1024 * 1024
const DIRECT_UPLOAD_THRESHOLD = 4 * 1024 * 1024
const SLASH_COMMAND_TEMPLATES: SlashCommandTemplate[] = [
  {
    id: 'monday',
    title: 'Monday - Criar tarefa',
    description: 'Preenche o comando para enviar uma demanda ao quadro certo.',
    command: '/monday',
    body: [
      '/monday',
      'Cliente: ',
      'Tarefa: ',
      'Descricao: ',
      'Prazo: ',
      'Pessoa: ',
      'Nivel: ',
    ].join('\n'),
    keywords: ['monday', 'tarefa', 'demanda', 'task'],
  },
]
const EmojiPicker = dynamic(() => import('emoji-picker-react'), {
  ssr: false,
  loading: () => <div className="composer-emoji-loading">Carregando emojis...</div>,
})

type PreparedDirectUpload = {
  mediaUrl: string
  mediaType: AttachmentMediaType
  fileName: string
  mimeType: string | null
}

type MediaUploadTicket = {
  bucket?: string
  path?: string
  token?: string
  publicUrl?: string
  error?: string
}

function formatFileSize(size: number): string {
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

function getFileExtensionLabel(fileName: string): string {
  const extension = fileName.includes('.')
    ? fileName.split('.').pop()?.trim()
    : ''

  return (extension || 'file').slice(0, 5).toUpperCase()
}

function getAttachmentFingerprint(file: File): string {
  return [
    file.name || 'clipboard-file',
    file.size,
    file.type || 'application/octet-stream',
    file.lastModified || 0,
  ].join(':')
}

function getUploadMimeType(file: File): string {
  return file.type || 'application/octet-stream'
}

function shouldUseDirectUpload(attachment: PendingAttachment): boolean {
  return attachment.mediaType === 'document' || attachment.file.size > DIRECT_UPLOAD_THRESHOLD
}

function getAttachmentSendLabel(attachment: PendingAttachment | null, current: number, total: number): string {
  if (!attachment) {
    return 'Enviando mensagem'
  }

  const typeLabel =
    attachment.mediaType === 'document'
      ? 'arquivo'
      : attachment.mediaType === 'video'
        ? 'video'
        : 'imagem'
  const action = shouldUseDirectUpload(attachment) ? 'Subindo' : 'Enviando'

  return total > 1
    ? `${action} ${typeLabel} ${current} de ${total}`
    : `${action} ${typeLabel}`
}

function getSlashCommandTriggerAtCursor(value: string, cursor: number): { triggerIndex: number; query: string } | null {
  const beforeCursor = value.slice(0, cursor)
  const slashIndex = beforeCursor.lastIndexOf('/')
  if (slashIndex === -1) {
    return null
  }

  const charBeforeSlash = slashIndex > 0 ? beforeCursor[slashIndex - 1] : ''
  if (charBeforeSlash && !/\s/.test(charBeforeSlash)) {
    return null
  }

  const query = beforeCursor.slice(slashIndex + 1)
  if (/\s/.test(query)) {
    return null
  }

  return {
    triggerIndex: slashIndex,
    query: query.toLowerCase(),
  }
}

function findTemplateFocusOffset(body: string): number {
  const marker = 'Cliente: '
  const markerIndex = body.indexOf(marker)
  return markerIndex === -1 ? body.length : markerIndex + marker.length
}

async function prepareDirectUpload(
  conversationId: string,
  attachment: PendingAttachment
): Promise<PreparedDirectUpload> {
  const ticketResponse = await fetch(`/api/conversations/${conversationId}/media-upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileName: attachment.file.name,
      mimeType: attachment.file.type || null,
      size: attachment.file.size,
    }),
  })

  let ticket: MediaUploadTicket | null = null
  try {
    ticket = await ticketResponse.json() as MediaUploadTicket
  } catch {
    ticket = null
  }

  if (!ticketResponse.ok) {
    throw new Error(ticket?.error || 'Falha ao preparar upload do arquivo.')
  }

  if (!ticket?.path || !ticket.token || !ticket.publicUrl) {
    throw new Error('Falha ao preparar upload do arquivo.')
  }

  const supabase = createBrowserSupabaseClient()
  const { error: uploadError } = await supabase.storage
    .from(ticket.bucket ?? 'media')
    .uploadToSignedUrl(ticket.path, ticket.token, attachment.file, {
      contentType: getUploadMimeType(attachment.file),
      cacheControl: '3600',
    })

  if (uploadError) {
    throw new Error('Falha ao subir o arquivo. Tente novamente.')
  }

  return {
    mediaUrl: ticket.publicUrl,
    mediaType: attachment.mediaType,
    fileName: attachment.file.name,
    mimeType: attachment.file.type || null,
  }
}

interface MessageComposerProps {
  conversationId: string
  addOptimistic: (msg: MessageRow) => void
  onMessageSent: (msg: MessageRow, optimisticId: string) => void
  onMessageFailed: (optimisticId: string, failedMessage?: MessageRow) => void
  replyTarget: ReplyTarget | null
  onCancelReply: () => void
  participants?: Participant[]
  enableCommandTemplates?: boolean
}

export const MessageComposer = memo(function MessageComposer({
  conversationId,
  addOptimistic,
  onMessageSent,
  onMessageFailed,
  replyTarget,
  onCancelReply,
  participants: providedParticipants,
  enableCommandTemplates = false,
}: MessageComposerProps) {
  const MAX_TEXTAREA_HEIGHT = 120
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const mediaInputRef = useRef<HTMLInputElement>(null)
  const documentInputRef = useRef<HTMLInputElement>(null)
  const emojiPickerRef = useRef<HTMLDivElement>(null)
  const attachmentMenuRef = useRef<HTMLDivElement>(null)
  const attachmentMenuPanelRef = useRef<HTMLDivElement>(null)
  const attachmentButtonRef = useRef<HTMLButtonElement>(null)
  const isSendingRef = useRef(false)
  const [isPending, startTransition] = useTransition()

  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([])
  const [isUploading, setIsUploading] = useState(false)
  const [sendProgress, setSendProgress] = useState<SendProgress | null>(null)
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [showAttachmentMenu, setShowAttachmentMenu] = useState(false)
  const [attachmentMenuStyle, setAttachmentMenuStyle] = useState<{
    left: number
    bottom: number
  } | null>(null)

  const [participants, setParticipants] = useState<Participant[]>(providedParticipants ?? [])
  const [mentionQuery, setMentionQuery] = useState('')
  const [showMentionList, setShowMentionList] = useState(false)
  const [mentionTriggerIndex, setMentionTriggerIndex] = useState(-1)
  const [mentionSelections, setMentionSelections] = useState<MentionSelection[]>([])
  const [slashCommandQuery, setSlashCommandQuery] = useState('')
  const [showSlashCommandMenu, setShowSlashCommandMenu] = useState(false)
  const [slashCommandTriggerIndex, setSlashCommandTriggerIndex] = useState(-1)
  const [activeSlashCommandIndex, setActiveSlashCommandIndex] = useState(0)

  const resizeTextarea = useCallback(() => {
    const textarea = inputRef.current
    if (!textarea) return

    textarea.style.height = 'auto'
    const nextHeight = Math.min(textarea.scrollHeight, MAX_TEXTAREA_HEIGHT)
    textarea.style.height = `${Math.max(nextHeight, 42)}px`
    textarea.style.overflowY = textarea.scrollHeight > MAX_TEXTAREA_HEIGHT ? 'auto' : 'hidden'
  }, [MAX_TEXTAREA_HEIGHT])

  useEffect(() => {
    if (providedParticipants) {
      setParticipants(providedParticipants)
      return
    }

    const controller = new AbortController()
    fetch(`/api/conversations/${conversationId}/participants`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : { participants: [] }))
      .then((data: { participants: Participant[] }) => setParticipants(data.participants ?? []))
      .catch((err) => { if (err.name !== 'AbortError') console.error(err) })
    return () => controller.abort()
  }, [conversationId, providedParticipants])

  // Reset state on conversation switch
  useEffect(() => {
    setShowMentionList(false)
    setMentionQuery('')
    setMentionTriggerIndex(-1)
    setMentionSelections([])
    setShowSlashCommandMenu(false)
    setSlashCommandQuery('')
    setSlashCommandTriggerIndex(-1)
    setActiveSlashCommandIndex(0)
    setShowEmojiPicker(false)
    setShowAttachmentMenu(false)
    pendingAttachments.forEach((attachment) => {
      if (attachment.previewUrl) {
        URL.revokeObjectURL(attachment.previewUrl)
      }
    })
    setPendingAttachments([])
    if (inputRef.current) {
      inputRef.current.value = ''
      resizeTextarea()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId])

  useEffect(() => {
    if (replyTarget) inputRef.current?.focus()
  }, [replyTarget])

  useEffect(() => {
    if (!enableCommandTemplates) {
      setShowSlashCommandMenu(false)
      setSlashCommandQuery('')
      setSlashCommandTriggerIndex(-1)
      setActiveSlashCommandIndex(0)
    }
  }, [enableCommandTemplates])

  useLayoutEffect(() => {
    resizeTextarea()
  }, [resizeTextarea, pendingAttachments, replyTarget])

  // Close emoji picker when clicking outside
  useEffect(() => {
    if (!showEmojiPicker) return
    const handler = (e: MouseEvent) => {
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(e.target as Node)) {
        setShowEmojiPicker(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showEmojiPicker])

  useEffect(() => {
    if (!showAttachmentMenu) return

    const handler = (e: MouseEvent) => {
      const target = e.target as Node
      const clickedTrigger = attachmentMenuRef.current?.contains(target)
      const clickedMenu = attachmentMenuPanelRef.current?.contains(target)
      if (clickedTrigger || clickedMenu) return
      setShowAttachmentMenu(false)
    }

    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showAttachmentMenu])

  const updateAttachmentMenuPosition = useCallback(() => {
    const trigger = attachmentButtonRef.current
    if (!trigger) {
      return
    }

    const triggerBounds = trigger.getBoundingClientRect()
    const panelWidth = Math.max(attachmentMenuPanelRef.current?.offsetWidth ?? 248, 248)
    const left = Math.max(
      12,
      Math.min(triggerBounds.left, window.innerWidth - panelWidth - 12)
    )

    setAttachmentMenuStyle({
      left,
      bottom: Math.max(12, window.innerHeight - triggerBounds.top + 10),
    })
  }, [])

  useLayoutEffect(() => {
    if (!showAttachmentMenu) {
      setAttachmentMenuStyle(null)
      return
    }

    const syncMenuPosition = () => {
      updateAttachmentMenuPosition()
    }

    syncMenuPosition()
    window.addEventListener('resize', syncMenuPosition)
    window.addEventListener('scroll', syncMenuPosition, true)

    return () => {
      window.removeEventListener('resize', syncMenuPosition)
      window.removeEventListener('scroll', syncMenuPosition, true)
    }
  }, [showAttachmentMenu, updateAttachmentMenuPosition])

  const buildPendingAttachment = useCallback((file: File): PendingAttachment => {
    if (file.type.startsWith('image/')) {
      return {
        file,
        previewUrl: URL.createObjectURL(file),
        mediaType: 'image',
      }
    }

    if (file.type.startsWith('video/')) {
      return {
        file,
        previewUrl: URL.createObjectURL(file),
        mediaType: 'video',
      }
    }

    return {
      file,
      previewUrl: null,
      mediaType: 'document',
    }
  }, [])

  const queuePendingAttachments = useCallback((files: File[]) => {
    if (files.length === 0) return

    const validFiles = files.filter((file) => file.size <= MAX_ATTACHMENT_SIZE)
    const oversizedFiles = files.length - validFiles.length

    if (oversizedFiles > 0) {
      import('sonner')
        .then(({ toast }) => toast.error(`${oversizedFiles} arquivo(s) acima de ${MAX_ATTACHMENT_SIZE_MB}MB foram ignorados.`))
        .catch(() => {})
    }

    if (validFiles.length === 0) {
      return
    }

    const seenIncomingFiles = new Set<string>()
    const uniqueValidFiles = validFiles.filter((file) => {
      const fingerprint = getAttachmentFingerprint(file)
      if (seenIncomingFiles.has(fingerprint)) {
        return false
      }
      seenIncomingFiles.add(fingerprint)
      return true
    })
    const duplicatedInSelection = validFiles.length - uniqueValidFiles.length

    setPendingAttachments((prev) => {
      const queuedFingerprints = new Set(
        prev.map((attachment) => getAttachmentFingerprint(attachment.file))
      )
      const dedupedFiles = uniqueValidFiles.filter(
        (file) => !queuedFingerprints.has(getAttachmentFingerprint(file))
      )
      const duplicatedQueuedFiles = uniqueValidFiles.length - dedupedFiles.length
      const duplicatedFiles = duplicatedInSelection + duplicatedQueuedFiles

      if (duplicatedFiles > 0) {
        import('sonner')
          .then(({ toast }) => toast.info(`${duplicatedFiles} anexo(s) duplicado(s) foram ignorados.`))
          .catch(() => {})
      }

      const availableSlots = Math.max(0, MAX_ATTACHMENT_COUNT - prev.length)
      const selectedFiles = dedupedFiles.slice(0, availableSlots)
      const ignoredByLimit = dedupedFiles.length - selectedFiles.length

      if (ignoredByLimit > 0) {
        import('sonner')
          .then(({ toast }) => toast.warning(`Limite de ${MAX_ATTACHMENT_COUNT} anexos por envio. ${ignoredByLimit} arquivo(s) ignorados.`))
          .catch(() => {})
      }

      return [...prev, ...selectedFiles.map(buildPendingAttachment)]
    })

    setShowAttachmentMenu(false)
  }, [buildPendingAttachment])

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    queuePendingAttachments(files)
    e.target.value = ''
  }, [queuePendingAttachments])

  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (isPending || isUploading) return

    const clipboardFiles = Array.from(e.clipboardData.items)
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))
      .filter((file) => file.type.startsWith('image/') || file.type.startsWith('video/'))

    if (clipboardFiles.length === 0) {
      return
    }

    e.preventDefault()
    queuePendingAttachments(clipboardFiles)
  }, [isPending, isUploading, queuePendingAttachments])

  const handleCancelMedia = useCallback((indexToRemove: number) => {
    setPendingAttachments((prev) => {
      const attachment = prev[indexToRemove]
      if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
      return prev.filter((_, index) => index !== indexToRemove)
    })
  }, [])

  const handleEmojiClick = useCallback((emojiData: EmojiClickData) => {
    const textarea = inputRef.current
    if (!textarea) return
    const start = textarea.selectionStart ?? textarea.value.length
    const end = textarea.selectionEnd ?? start
    textarea.value = `${textarea.value.slice(0, start)}${emojiData.emoji}${textarea.value.slice(end)}`
    const newCursor = start + emojiData.emoji.length
    textarea.setSelectionRange(newCursor, newCursor)
    setShowEmojiPicker(false)
    resizeTextarea()
    textarea.focus()
  }, [resizeTextarea])

  const handleTextChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    resizeTextarea()
    const value = e.target.value
    const cursor = e.target.selectionStart ?? value.length
    const mentionTrigger = getMentionTriggerAtCursor(value, cursor)

    if (mentionTrigger) {
      setMentionQuery(mentionTrigger.query)
      setMentionTriggerIndex(mentionTrigger.triggerIndex)
      setShowMentionList(true)
      setShowSlashCommandMenu(false)
      setSlashCommandTriggerIndex(-1)
    } else {
      setShowMentionList(false)
      setMentionTriggerIndex(-1)

      const slashCommandTrigger = enableCommandTemplates
        ? getSlashCommandTriggerAtCursor(value, cursor)
        : null
      if (slashCommandTrigger) {
        setSlashCommandQuery(slashCommandTrigger.query)
        setSlashCommandTriggerIndex(slashCommandTrigger.triggerIndex)
        setShowSlashCommandMenu(true)
        setActiveSlashCommandIndex(0)
      } else {
        setSlashCommandQuery('')
        setSlashCommandTriggerIndex(-1)
        setShowSlashCommandMenu(false)
        setActiveSlashCommandIndex(0)
      }
    }
  }, [enableCommandTemplates, resizeTextarea])

  const filteredParticipants = useMemo(
    () => participants.filter((participant) => participantMatchesMentionQuery(participant, mentionQuery)),
    [mentionQuery, participants]
  )
  const filteredSlashCommands = useMemo(() => {
    if (!enableCommandTemplates) {
      return []
    }

    const query = slashCommandQuery.trim().toLowerCase()
    if (!query) {
      return SLASH_COMMAND_TEMPLATES
    }

    return SLASH_COMMAND_TEMPLATES.filter((template) => (
      template.command.toLowerCase().includes(query) ||
      template.title.toLowerCase().includes(query) ||
      template.keywords.some((keyword) => keyword.includes(query))
    ))
  }, [enableCommandTemplates, slashCommandQuery])
  const previewWrapClassName = useMemo(
    () => [
      'composer-preview-wrap',
      pendingAttachments.some((attachment) => attachment.mediaType === 'document')
        ? 'composer-preview-wrap--document'
        : '',
    ].filter(Boolean).join(' '),
    [pendingAttachments]
  )

  const closeMentionList = useCallback(() => {
    setShowMentionList(false)
    setMentionQuery('')
    setMentionTriggerIndex(-1)
  }, [])

  const closeSlashCommandMenu = useCallback(() => {
    setShowSlashCommandMenu(false)
    setSlashCommandQuery('')
    setSlashCommandTriggerIndex(-1)
    setActiveSlashCommandIndex(0)
  }, [])

  const handleSelectMention = useCallback((participant: Participant) => {
    const textarea = inputRef.current
    if (!textarea) return
    const value = textarea.value
    const before = value.slice(0, mentionTriggerIndex)
    const after = value.slice(mentionTriggerIndex + mentionQuery.length + 1)
    const inserted = `@${participant.name} `
    textarea.value = `${before}${inserted}${after}`
    const newCursor = before.length + inserted.length
    textarea.setSelectionRange(newCursor, newCursor)
    setMentionSelections((prev) => upsertMentionSelection(prev, participant))
    closeMentionList()
    resizeTextarea()
    textarea.focus()
  }, [mentionTriggerIndex, mentionQuery, closeMentionList, resizeTextarea])

  const handleMentionAll = useCallback(() => {
    const textarea = inputRef.current
    if (!textarea || participants.length === 0) return
    const value = textarea.value
    const before = value.slice(0, mentionTriggerIndex)
    const after = value.slice(mentionTriggerIndex + mentionQuery.length + 1)
    // Keep a single @todos token; the send payload marks everyone via `mentioned`.
    const inserted = '@todos '
    textarea.value = `${before}${inserted}${after}`
    const newCursor = before.length + inserted.length
    textarea.setSelectionRange(newCursor, newCursor)
    closeMentionList()
    resizeTextarea()
    textarea.focus()
  }, [participants.length, mentionTriggerIndex, mentionQuery, closeMentionList, resizeTextarea])

  const handleSelectSlashCommand = useCallback((template: SlashCommandTemplate) => {
    const textarea = inputRef.current
    if (!textarea) return

    const value = textarea.value
    const cursor = textarea.selectionStart ?? value.length
    const triggerIndex = slashCommandTriggerIndex >= 0 ? slashCommandTriggerIndex : cursor
    const before = value.slice(0, triggerIndex)
    const after = value.slice(cursor)
    const normalizedBefore = before && !before.endsWith('\n') ? `${before}\n` : before
    const normalizedAfter = after && !after.startsWith('\n') ? `\n${after}` : after
    const nextValue = `${normalizedBefore}${template.body}${normalizedAfter}`
    const focusOffset = normalizedBefore.length + findTemplateFocusOffset(template.body)

    textarea.value = nextValue
    textarea.setSelectionRange(focusOffset, focusOffset)
    closeSlashCommandMenu()
    resizeTextarea()
    textarea.focus()
  }, [closeSlashCommandMenu, resizeTextarea, slashCommandTriggerIndex])

  const handleSend = useCallback(() => {
    const rawText = inputRef.current?.value ?? ''
    const displayText = rawText.trim()
    const hasAttachments = pendingAttachments.length > 0
    if ((!displayText && !hasAttachments) || isPending || isUploading || isSendingRef.current) return
    isSendingRef.current = true

    const transportText = normalizeMentionAllTransportText(
      replaceMentionLabelsWithIdentifiers(displayText, mentionSelections, participants)
    )
    const currentMentionedIdentifiers = collectMentionIdentifiersForText(
      displayText,
      participants,
      mentionSelections
    )
    const formattedDisplayText = formatReplyBody(displayText, replyTarget)
    if (inputRef.current) {
      inputRef.current.value = ''
      resizeTextarea()
    }
    setShowMentionList(false)
    closeSlashCommandMenu()
    setShowEmojiPicker(false)

    const currentAttachments = pendingAttachments
    const currentReply = replyTarget
    const currentMentionedIdentifiersSnapshot = currentMentionedIdentifiers
    const optimisticPayloads = (currentAttachments.length > 0 ? currentAttachments : [null]).map(
      (attachment, index) => {
        const isFirstPayload = index === 0
        const optimisticId = crypto.randomUUID()
        const body =
          (isFirstPayload ? formattedDisplayText : '') ||
          (attachment ? attachment.file.name : '')
        const optimisticMessage: MessageRow = {
          id: optimisticId,
          conversation_id: conversationId,
          external_id: null,
          direction: 'outbound',
          body,
          body_tsv: null,
          sender_name: null,
          status: 'pending',
          created_at: new Date().toISOString(),
          media_type: attachment?.mediaType ?? null,
          media_url:
            attachment?.mediaType === 'document'
              ? null
              : attachment?.previewUrl ?? null,
        }

        return {
          attachment,
          optimisticId,
          body,
          optimisticMessage,
        }
      }
    )

    setMentionSelections([])

    startTransition(async () => {
      setIsUploading(currentAttachments.length > 0)
      setSendProgress({
        current: 0,
        total: optimisticPayloads.length,
        label: currentAttachments.length > 0 ? 'Preparando anexos' : 'Enviando mensagem',
      })

      for (const optimisticPayload of optimisticPayloads) {
        addOptimistic(normalizeMessageRow(optimisticPayload.optimisticMessage))
      }

      try {
        let sentAny = false
        let failedAny = false
        let firstFailureMessage = ''

        for (const [index, optimisticPayload] of optimisticPayloads.entries()) {
          const isFirstPayload = index === 0
          const progressCurrent = index + 1
          setSendProgress({
            current: progressCurrent,
            total: optimisticPayloads.length,
            label: getAttachmentSendLabel(optimisticPayload.attachment, progressCurrent, optimisticPayloads.length),
          })

          try {
            let response: Response
            if (optimisticPayload.attachment) {
              if (shouldUseDirectUpload(optimisticPayload.attachment)) {
                const upload = await prepareDirectUpload(conversationId, optimisticPayload.attachment)
                setSendProgress({
                  current: progressCurrent,
                  total: optimisticPayloads.length,
                  label: optimisticPayloads.length > 1
                    ? `Finalizando envio ${progressCurrent} de ${optimisticPayloads.length}`
                    : 'Finalizando envio',
                })
                response = await fetch(`/api/conversations/${conversationId}/messages`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    text: isFirstPayload ? transportText : '',
                    replyMessageId: isFirstPayload ? currentReply?.externalMessageId ?? null : null,
                    displayText: isFirstPayload ? formattedDisplayText : '',
                    mediaUrl: upload.mediaUrl,
                    mediaType: upload.mediaType,
                    fileName: upload.fileName,
                    mimeType: upload.mimeType,
                    ...(isFirstPayload && currentMentionedIdentifiersSnapshot.length > 0 && {
                      mentioned: currentMentionedIdentifiersSnapshot,
                    }),
                  }),
                })
              } else {
                const formData = new FormData()
                formData.append('file', optimisticPayload.attachment.file)
                formData.append('text', isFirstPayload ? transportText : '')
                formData.append('displayText', isFirstPayload ? formattedDisplayText : '')
                if (isFirstPayload && currentReply?.externalMessageId) {
                  formData.append('replyMessageId', currentReply.externalMessageId)
                }
                if (isFirstPayload && currentMentionedIdentifiersSnapshot.length > 0) {
                  formData.append('mentioned', JSON.stringify(currentMentionedIdentifiersSnapshot))
                }
                response = await fetch(`/api/conversations/${conversationId}/messages`, {
                  method: 'POST',
                  body: formData,
                })
              }
            } else {
              response = await fetch(`/api/conversations/${conversationId}/messages`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  text: transportText,
                  displayText: formattedDisplayText,
                  replyMessageId: currentReply?.externalMessageId ?? null,
                  ...(currentMentionedIdentifiersSnapshot.length > 0 && { mentioned: currentMentionedIdentifiersSnapshot }),
                }),
              })
            }

            if (!response.ok) {
              let failurePayload: { message?: MessageRow; error?: string } | null = null
              try {
                failurePayload = await response.json() as { message?: MessageRow; error?: string }
              } catch {
                // ignore malformed error bodies; toast below uses status-based messaging
              }
              failedAny = true
              if (failurePayload?.message) {
                onMessageFailed(
                  optimisticPayload.optimisticId,
                  normalizeMessageRow(failurePayload.message)
                )
              } else {
                onMessageFailed(
                  optimisticPayload.optimisticId,
                  normalizeMessageRow({
                    ...optimisticPayload.optimisticMessage,
                    status: 'failed',
                    media_url: null,
                  })
                )
              }
              firstFailureMessage ||= response.status === 403
                ? 'Sem permissao para enviar mensagem nesta conversa.'
                : failurePayload?.error ||
                  (response.status === 502
                    ? 'Falha ao enviar mensagem. Tente novamente em instantes.'
                    : 'Erro interno. A mensagem nao foi salva. Tente novamente.')
              continue
            }

            const confirmed = normalizeMessageRow((await response.json()) as MessageRow)
            onMessageSent(confirmed, optimisticPayload.optimisticId)
            sentAny = true
          } catch (error) {
            failedAny = true
            onMessageFailed(
              optimisticPayload.optimisticId,
              normalizeMessageRow({
                ...optimisticPayload.optimisticMessage,
                status: 'failed',
                media_url: null,
              })
            )
            firstFailureMessage ||= error instanceof Error && error.message
              ? error.message
              : 'Erro de conexao. Verifique sua internet.'
          }
        }

        if (sentAny && currentReply) {
          onCancelReply()
        }

        if (failedAny) {
          const toastMsg = sentAny
            ? 'Alguns anexos nao foram enviados. Tente reenviar os arquivos que faltaram.'
            : firstFailureMessage || 'Erro ao enviar mensagem. Tente novamente.'
          import('sonner').then(({ toast }) => toast.error(toastMsg)).catch(() => {})
        }
      } finally {
        isSendingRef.current = false
        currentAttachments.forEach((attachment) => {
          if (attachment.previewUrl) {
            URL.revokeObjectURL(attachment.previewUrl)
          }
        })
        setPendingAttachments([])
        setIsUploading(false)
        setSendProgress(null)
      }
    })
  }, [
    addOptimistic,
    conversationId,
    isPending,
    isUploading,
    mentionSelections,
    onCancelReply,
    onMessageFailed,
    onMessageSent,
    participants,
    pendingAttachments,
    replyTarget,
    resizeTextarea,
    closeSlashCommandMenu,
  ])

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      if (showSlashCommandMenu) closeSlashCommandMenu()
      if (showMentionList) closeMentionList()
      if (showEmojiPicker) setShowEmojiPicker(false)
      return
    }

    if (showSlashCommandMenu && filteredSlashCommands.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveSlashCommandIndex((current) => (current + 1) % filteredSlashCommands.length)
        return
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveSlashCommandIndex((current) => (
          current === 0 ? filteredSlashCommands.length - 1 : current - 1
        ))
        return
      }

      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        handleSelectSlashCommand(filteredSlashCommands[activeSlashCommandIndex] ?? filteredSlashCommands[0])
        return
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }, [
    activeSlashCommandIndex,
    closeMentionList,
    closeSlashCommandMenu,
    filteredSlashCommands,
    handleSelectSlashCommand,
    handleSend,
    showEmojiPicker,
    showMentionList,
    showSlashCommandMenu,
  ])

  return (
    <div className="composer">
      {replyTarget && (
        <div className="composer-reply">
          <div className="composer-reply-copy">
            <span className="composer-reply-label">Respondendo a {replyTarget.senderName}</span>
            <p className="composer-reply-text">{replyTarget.excerpt}</p>
          </div>
          <button type="button" onClick={onCancelReply} className="composer-reply-dismiss" aria-label="Cancelar resposta">
            <X size={14} />
          </button>
        </div>
      )}

      <div className="composer-row">
        <input
          type="file"
          ref={mediaInputRef}
          accept="image/*,video/*"
          className="composer-file-input"
          onChange={handleFileSelect}
          multiple
        />
        <input
          type="file"
          ref={documentInputRef}
          accept="*/*"
          className="composer-file-input"
          onChange={handleFileSelect}
          multiple
        />

        <div className="composer-attach-wrap" ref={attachmentMenuRef}>
          {showAttachmentMenu && attachmentMenuStyle && typeof document !== 'undefined'
            ? createPortal(
                <div
                  ref={attachmentMenuPanelRef}
                  className="composer-attach-menu composer-attach-menu--floating"
                  role="menu"
                  aria-label="Tipos de arquivo"
                  style={{
                    position: 'fixed',
                    left: attachmentMenuStyle.left,
                    bottom: attachmentMenuStyle.bottom,
                    zIndex: 2000,
                  }}
                >
                  <button
                    type="button"
                    className="composer-attach-option"
                    onClick={() => documentInputRef.current?.click()}
                  >
                    <FileText size={18} />
                    <div className="composer-attach-option-copy">
                      <strong>Arquivo</strong>
                      <span>PDF, planilha, documento e outros formatos</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="composer-attach-option"
                    onClick={() => mediaInputRef.current?.click()}
                  >
                    <ImageIcon size={18} />
                    <div className="composer-attach-option-copy">
                      <strong>Fotos e videos</strong>
                      <span>Imagens e videos da galeria</span>
                    </div>
                  </button>
                </div>,
                document.body
              )
            : null}

          <button
            ref={attachmentButtonRef}
            type="button"
            onClick={() => setShowAttachmentMenu((current) => !current)}
            disabled={isPending || isUploading}
            className={`composer-send composer-send--utility ${showAttachmentMenu ? 'is-active' : ''}`}
            aria-label="Anexos"
          >
            <Paperclip style={{ width: 16, height: 16 }} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowEmojiPicker((v) => !v)}
          disabled={isPending || isUploading}
          className={`composer-send composer-send--utility ${showEmojiPicker ? 'is-active' : ''}`}
          aria-label="Emojis"
        >
          <Smile style={{ width: 16, height: 16 }} />
        </button>

        <div className="composer-field" style={{ position: 'relative' }}>
          {showSlashCommandMenu && filteredSlashCommands.length > 0 && !showMentionList && (
            <div className="composer-slash-menu" role="listbox" aria-label="Templates de comando">
              {filteredSlashCommands.map((template, index) => (
                <button
                  key={template.id}
                  type="button"
                  role="option"
                  aria-selected={index === activeSlashCommandIndex}
                  onMouseEnter={() => setActiveSlashCommandIndex(index)}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    handleSelectSlashCommand(template)
                  }}
                  className={`composer-slash-option ${index === activeSlashCommandIndex ? 'is-active' : ''}`}
                >
                  <span className="composer-slash-icon" aria-hidden="true">
                    <ClipboardList size={17} />
                  </span>
                  <span className="composer-slash-copy">
                    <strong>{template.title}</strong>
                    <span>{template.description}</span>
                  </span>
                  <span className="composer-slash-command">{template.command}</span>
                </button>
              ))}
            </div>
          )}

          {showMentionList && filteredParticipants.length > 0 && (
            <div className="composer-mentions" role="listbox" aria-label="Sugestoes de mencao">
              {participants.length > 1 && (
                <button
                  type="button"
                  onMouseDown={(e) => { e.preventDefault(); handleMentionAll() }}
                  className="composer-mention composer-mention--all"
                >
                  @ Todos ({participants.length} participantes)
                </button>
              )}
              {filteredParticipants.map((participant) => (
                <button
                  key={participant.phone}
                  type="button"
                  onMouseDown={(e) => { e.preventDefault(); handleSelectMention(participant) }}
                  className="composer-mention"
                >
                  @{participant.name}
                </button>
              ))}
            </div>
          )}

          {showEmojiPicker && (
            <div
              ref={emojiPickerRef}
              style={{ position: 'absolute', bottom: '100%', left: 0, zIndex: 50 }}
            >
              <EmojiPicker onEmojiClick={handleEmojiClick} lazyLoadEmojis />
            </div>
          )}

          <label htmlFor="composer-input" className="sr-only">Mensagem</label>
          <textarea
            ref={inputRef}
            id="composer-input"
            onChange={handleTextChange}
            onPaste={handlePaste}
            className="composer-input"
            placeholder={replyTarget ? 'Escreva sua resposta...' : 'Digite sua mensagem...'}
            rows={1}
            onKeyDown={handleKeyDown}
            disabled={isPending || isUploading}
          />
        </div>

        <button
          type="button"
          onClick={handleSend}
          disabled={isPending || isUploading}
          className="composer-send composer-send--primary"
          aria-label="Enviar mensagem"
        >
          {isPending || isUploading ? (
            <Loader2 style={{ width: 16, height: 16, animation: 'spin 1s linear infinite' }} />
          ) : (
            <Send style={{ width: 16, height: 16 }} />
          )}
        </button>
      </div>

      {pendingAttachments.length > 0 && (
        <div className={previewWrapClassName}>
          {pendingAttachments.map((attachment, index) => (
            <div
              key={`${attachment.file.name}-${attachment.file.lastModified}-${index}`}
              className={`composer-preview-card ${attachment.mediaType === 'document' ? 'composer-preview-card--document' : ''}`}
            >
              {attachment.mediaType === 'image' && attachment.previewUrl ? (
                <img src={attachment.previewUrl} className="composer-preview-image" alt="Previa da midia" />
              ) : attachment.mediaType === 'video' && attachment.previewUrl ? (
                <video
                  src={attachment.previewUrl}
                  className="composer-preview-video"
                  muted
                  playsInline
                  preload="metadata"
                  aria-label="Previa do video"
                />
              ) : (
                <div className="composer-preview-file">
                  <span className="composer-preview-file-icon" aria-hidden="true">
                    <FileText size={18} />
                    <span>{getFileExtensionLabel(attachment.file.name)}</span>
                  </span>
                  <div className="composer-preview-file-copy">
                    <strong>{attachment.file.name}</strong>
                    <span>{formatFileSize(attachment.file.size)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCancelMedia(index)}
                    className="composer-preview-remove composer-preview-remove--inline"
                    aria-label="Remover anexo"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
              {attachment.mediaType !== 'document' ? (
                <button type="button" onClick={() => handleCancelMedia(index)} className="composer-preview-remove" aria-label="Remover midia">
                  <X size={14} />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {sendProgress ? (
        <div className="composer-send-progress" role="status" aria-live="polite">
          <Loader2 size={14} aria-hidden="true" />
          <span>{sendProgress.label}</span>
          <strong>
            {sendProgress.total > 1 ? `${sendProgress.current}/${sendProgress.total}` : 'Enviando'}
          </strong>
        </div>
      ) : null}
    </div>
  )
})
