'use client'
/* eslint-disable @next/next/no-img-element */

import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { getStickerRestartDelayMs, parseAnimatedWebpMetadata } from '@/lib/inbox/sticker-media'

interface StickerMessageMediaProps {
  src: string
  alt: string
}

const playbackDelayCache = new Map<string, number | null>()

function buildStickerMetadataUrl(src: string): string {
  return /^https?:\/\//i.test(src) ? `/api/avatar?url=${encodeURIComponent(src)}` : src
}

export function StickerMessageMedia({ src, alt }: StickerMessageMediaProps) {
  const metadataUrl = useMemo(() => buildStickerMetadataUrl(src), [src])
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const [restartDelayMs, setRestartDelayMs] = useState<number | null>(playbackDelayCache.get(src) ?? null)
  const [restartKey, setRestartKey] = useState(0)
  const restartSticker = useEffectEvent(() => setRestartKey((current) => current + 1))
  const renderSrc = objectUrl ?? src

  useEffect(() => {
    let isCancelled = false
    let nextObjectUrl: string | null = null

    async function loadStickerPlaybackMetadata() {
      try {
        const response = await fetch(metadataUrl, { cache: 'no-store' })
        if (!response.ok) {
          return
        }

        const blob = await response.blob()
        const buffer = await blob.arrayBuffer()
        const nextDelay = getStickerRestartDelayMs(parseAnimatedWebpMetadata(buffer))

        playbackDelayCache.set(src, nextDelay)
        nextObjectUrl = URL.createObjectURL(blob)

        if (isCancelled) {
          URL.revokeObjectURL(nextObjectUrl)
          nextObjectUrl = null
          return
        }

        setObjectUrl(nextObjectUrl)
        setRestartDelayMs(nextDelay)
      } catch {
        playbackDelayCache.set(src, null)
        if (!isCancelled) {
          setRestartDelayMs(null)
        }
      }
    }

    void loadStickerPlaybackMetadata()

    return () => {
      isCancelled = true
      if (nextObjectUrl) {
        URL.revokeObjectURL(nextObjectUrl)
      }
    }
  }, [metadataUrl, src])

  useEffect(() => {
    if (!restartDelayMs) {
      return
    }

    const timer = window.setInterval(() => {
      restartSticker()
    }, restartDelayMs + 40)

    return () => {
      window.clearInterval(timer)
    }
  }, [restartDelayMs])

  return (
    <img
      key={`${renderSrc}:${restartKey}`}
      src={renderSrc}
      alt={alt}
      className="msg-sticker"
      loading="lazy"
      decoding="async"
    />
  )
}
