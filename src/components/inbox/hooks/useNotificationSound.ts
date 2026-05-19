'use client'

import { useCallback, useEffect } from 'react'
import { DEFAULT_SUPPORT_ACCOUNT_ID } from '@/lib/zapi/accounts'

type AudioContextConstructor = typeof AudioContext

type IncomingSoundMessage = {
  id?: string | null
  message_id?: string | null
  external_id?: string | null
  conversation_id?: string | null
  support_account_id?: string | null
  direction?: string | null
  created_at?: string | null
}

const SOUND_DEDUPE_MS = 5000
const recentSoundKeys = new Map<string, number>()
let sharedAudioContext: AudioContext | null = null
let audioUnlocked = false

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null
  }

  if (sharedAudioContext) {
    return sharedAudioContext
  }

  const AudioContextClass =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext

  if (!AudioContextClass) {
    return null
  }

  sharedAudioContext = new AudioContextClass()
  return sharedAudioContext
}

function playTone(
  audioContext: AudioContext,
  startsAt: number,
  frequency: number,
  duration: number,
  volume: number
) {
  const oscillator = audioContext.createOscillator()
  const gain = audioContext.createGain()

  oscillator.type = 'sine'
  oscillator.frequency.setValueAtTime(frequency, startsAt)
  gain.gain.setValueAtTime(0.0001, startsAt)
  gain.gain.exponentialRampToValueAtTime(volume, startsAt + 0.018)
  gain.gain.exponentialRampToValueAtTime(0.0001, startsAt + duration)

  oscillator.connect(gain)
  gain.connect(audioContext.destination)
  oscillator.start(startsAt)
  oscillator.stop(startsAt + duration + 0.035)
}

function playIncomingChime(audioContext: AudioContext) {
  const now = audioContext.currentTime
  playTone(audioContext, now, 880, 0.1, 0.055)
  playTone(audioContext, now + 0.105, 1174.66, 0.14, 0.05)
}

export function unlockIncomingMessageSound() {
  if (audioUnlocked) {
    return
  }

  const audioContext = getAudioContext()
  if (!audioContext) {
    return
  }

  void audioContext.resume().then(() => {
    audioUnlocked = true
  }).catch(() => undefined)
}

function pruneRecentSoundKeys(now: number) {
  for (const [key, playedAt] of recentSoundKeys) {
    if (now - playedAt > SOUND_DEDUPE_MS) {
      recentSoundKeys.delete(key)
    }
  }
}

export function getIncomingMessageSoundKey(message: IncomingSoundMessage): string {
  return (
    message.external_id ||
    message.message_id ||
    message.id ||
    `${message.conversation_id ?? 'conversation'}:${message.created_at ?? 'now'}`
  )
}

export function shouldPlayIncomingMessageSound(
  message: IncomingSoundMessage,
  selectedSupportAccountId = DEFAULT_SUPPORT_ACCOUNT_ID
): boolean {
  if (message.direction !== 'inbound') {
    return false
  }

  const messageSupportAccountId = message.support_account_id ?? DEFAULT_SUPPORT_ACCOUNT_ID
  return messageSupportAccountId === selectedSupportAccountId
}

export function useIncomingMessageSound() {
  const unlockAudio = useCallback(() => {
    unlockIncomingMessageSound()
  }, [])

  useEffect(() => {
    window.addEventListener('pointerdown', unlockAudio, { passive: true })
    window.addEventListener('keydown', unlockAudio)

    return () => {
      window.removeEventListener('pointerdown', unlockAudio)
      window.removeEventListener('keydown', unlockAudio)
    }
  }, [unlockAudio])

  return useCallback((messageKey: string) => {
    const now = Date.now()
    pruneRecentSoundKeys(now)

    const lastPlayedAt = recentSoundKeys.get(messageKey)
    if (lastPlayedAt && now - lastPlayedAt < SOUND_DEDUPE_MS) {
      return
    }

    recentSoundKeys.set(messageKey, now)

    const audioContext = getAudioContext()
    if (!audioContext) {
      return
    }

    const play = () => playIncomingChime(audioContext)

    if (audioContext.state === 'suspended') {
      void audioContext.resume().then(play).catch(() => undefined)
      return
    }

    play()
  }, [])
}
