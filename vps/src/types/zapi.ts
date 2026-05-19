export interface ZApiStatusPayload {
  type: 'MessageStatusCallback'
  instanceId: string
  status:
    | 'SENT'
    | 'RECEIVED'
    | 'READ'
    | 'READ_BY_ME'
    | 'PLAYED'
    | 'FAILED'
    | 'FAILURE'
    | 'ERROR'
    | 'CANCELED'
    | 'CANCELLED'
    | 'REJECTED'
  ids: string[]
  momment: number
  phone: string
  isGroup?: boolean
}

export interface ZApiMessagePayload {
  instanceId: string
  messageId: string
  referenceMessageId?: string | null
  phone: string
  connectedPhone: string
  senderName: string
  senderPhoto?: string
  profilePic?: string
  groupPic?: string
  groupName?: string
  chatPhoto?: string
  chatImage?: string
  senderLid?: string
  fromMe: boolean
  isGroup: boolean
  type: string
  text?: { message: string; description?: string; title?: string; url?: string; thumbnailUrl?: string }
  image?: { imageUrl: string; caption?: string; thumbnailUrl?: string; mimeType?: string; viewOnce?: boolean }
  audio?: { audioUrl: string; ptt?: boolean }
  document?: { documentUrl: string; fileName: string; mimeType?: string; caption?: string }
  video?: { videoUrl: string; caption?: string; mimeType?: string; seconds?: number; viewOnce?: boolean }
  sticker?: { stickerUrl?: string; mimeType?: string; isAnimated?: boolean }
  contact?: { vCard?: string; phones?: string[]; displayName?: string }
  contacts?: Array<{ vCard?: string; phones?: string[]; displayName?: string }>
  message?: string
  body?: string
  caption?: string
  emoji?: string
  reaction?: { emoji?: string; text?: string }
  extendedTextMessage?: {
    text?: string
    caption?: string
    description?: string
    title?: string
    contextInfo?: {
      participant?: string
      participantName?: string
      quotedParticipant?: string
      quotedParticipantName?: string
      quotedMessage?: {
        conversation?: string
        extendedTextMessage?: {
          text?: string
          caption?: string
          description?: string
          title?: string
        }
        imageMessage?: {
          caption?: string
        }
        videoMessage?: {
          caption?: string
        }
        documentMessage?: {
          caption?: string
          fileName?: string
        }
        reactionMessage?: {
          text?: string
          emoji?: string
        }
        viewOnceMessage?: {
          message?: {
            imageMessage?: {
              caption?: string
            }
            videoMessage?: {
              caption?: string
            }
          }
        }
        viewOnceMessageV2?: {
          message?: {
            imageMessage?: {
              caption?: string
            }
            videoMessage?: {
              caption?: string
            }
          }
        }
        viewOnceMessageV2Extension?: {
          message?: {
            imageMessage?: {
              caption?: string
            }
            videoMessage?: {
              caption?: string
            }
          }
        }
        stickerMessage?: Record<string, unknown>
        audioMessage?: Record<string, unknown>
      }
    }
  }
  viewOnceMessage?: {
    message?: {
      imageMessage?: {
        imageUrl?: string
        url?: string
        mediaUrl?: string
        caption?: string
        mimeType?: string
      }
      videoMessage?: {
        videoUrl?: string
        url?: string
        mediaUrl?: string
        caption?: string
        mimeType?: string
      }
    }
  }
  viewOnceMessageV2?: {
    message?: {
      imageMessage?: {
        imageUrl?: string
        url?: string
        mediaUrl?: string
        caption?: string
        mimeType?: string
      }
      videoMessage?: {
        videoUrl?: string
        url?: string
        mediaUrl?: string
        caption?: string
        mimeType?: string
      }
    }
  }
  viewOnceMessageV2Extension?: {
    message?: {
      imageMessage?: {
        imageUrl?: string
        url?: string
        mediaUrl?: string
        caption?: string
        mimeType?: string
      }
      videoMessage?: {
        videoUrl?: string
        url?: string
        mediaUrl?: string
        caption?: string
        mimeType?: string
      }
    }
  }
  momment: number
  status: 'PENDING' | 'SENT' | 'RECEIVED' | 'READ' | 'PLAYED'
  chatName?: string
  broadcast: boolean
  isEdit: boolean
  notification?: string | null
  notificationParameters?: string[] | null
  messageType?: string | null
  isStatusReply: boolean
  waitingMessage: boolean
}
