'use client'
/* eslint-disable @next/next/no-img-element */

import { useMemo, useState } from 'react'

interface AvatarProps {
  name: string
  src?: string | null
  alt?: string
  size?: 'sm' | 'md' | 'lg'
  shape?: 'circle' | 'square'
  fallbackType?: 'person' | 'group'
  className?: string
}

type AvatarMode = 'direct' | 'proxy' | 'fallback'
type AvatarState = {
  sourceKey: string | null
  mode: AvatarMode
  isLoaded: boolean
}

const FALLBACK_PALETTES = [
  { background: 'linear-gradient(135deg, #1f6feb, #23b6e6)', color: '#f8fbff' },
  { background: 'linear-gradient(135deg, #1b9c5a, #54d37a)', color: '#f6fff8' },
  { background: 'linear-gradient(135deg, #9a4dff, #d86cff)', color: '#fbf7ff' },
  { background: 'linear-gradient(135deg, #c56f18, #f5b44c)', color: '#fff8ec' },
  { background: 'linear-gradient(135deg, #d14572, #ff7aa8)', color: '#fff7fb' },
  { background: 'linear-gradient(135deg, #0f766e, #2dd4bf)', color: '#f0fdfa' },
]

function looksLikeOpaqueIdentifier(value: string): boolean {
  return /^\d{8,}(-group)?$/i.test(value) || /^\d{8,}@g\.us$/i.test(value)
}

function shouldLoadThroughProxyFirst(url: string | null): boolean {
  if (!url) return false

  try {
    const parsedUrl = new URL(url)
    return (
      parsedUrl.hostname === 'api.z-api.io' ||
      parsedUrl.hostname.endsWith('.z-api.io') ||
      parsedUrl.hostname === 'pps.whatsapp.net' ||
      parsedUrl.hostname === 'mmg.whatsapp.net' ||
      parsedUrl.hostname.endsWith('.whatsapp.net')
    )
  } catch {
    return false
  }
}

function getInitials(name: string): string {
  const safeName = name.trim()
  if (!safeName) return '??'
  if (looksLikeOpaqueIdentifier(safeName)) return 'GR'

  const parts = safeName.split(/\s+/).filter(Boolean)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()

  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
}

function getProxyUrl(url: string): string {
  return `/api/avatar?url=${encodeURIComponent(url)}`
}

function getFallbackStyle(name: string, fallbackType: 'person' | 'group') {
  const seed = `${fallbackType}:${name.trim().toLowerCase()}`
  let hash = 0

  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0
  }

  return FALLBACK_PALETTES[hash % FALLBACK_PALETTES.length]
}

function resolveAvatarUrl(src: string | null | undefined): string | null {
  if (!src) return null

  const trimmed = src.trim()
  if (!trimmed) return null
  const normalized = trimmed.toLowerCase()

  if (
    normalized === 'null' ||
    normalized === 'undefined' ||
    normalized === 'none' ||
    normalized === 'nan'
  ) {
    return null
  }

  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://')
  ) {
    return trimmed
  }

  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`
  }

  const apiBase = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '')
  if (!apiBase) return trimmed

  if (trimmed.startsWith('/')) {
    return `${apiBase}${trimmed}`
  }

  return `${apiBase}/${trimmed.replace(/^\/+/, '')}`
}

export function Avatar({
  name,
  src,
  alt,
  size = 'md',
  shape = 'circle',
  fallbackType = 'person',
  className = '',
}: AvatarProps) {
  const safeSrc = useMemo(() => resolveAvatarUrl(src), [src])
  const initialMode = shouldLoadThroughProxyFirst(safeSrc) ? 'proxy' : 'direct'
  const [avatarState, setAvatarState] = useState<AvatarState>(() => ({
    sourceKey: safeSrc,
    mode: initialMode,
    isLoaded: false,
  }))
  const initials = useMemo(() => getInitials(name), [name])
  const fallbackStyle = useMemo(() => getFallbackStyle(name, fallbackType), [fallbackType, name])
  const effectiveAvatarState: AvatarState =
    avatarState.sourceKey === safeSrc
      ? avatarState
      : {
          sourceKey: safeSrc,
          mode: initialMode,
          isLoaded: false,
        }
  const { isLoaded, mode } = effectiveAvatarState

  const resolvedSrc = useMemo(() => {
    if (!safeSrc || mode === 'fallback') return null
    if (mode === 'proxy' && /^https?:\/\//.test(safeSrc)) {
      return getProxyUrl(safeSrc)
    }
    return safeSrc
  }, [mode, safeSrc])

  const classes = [
    'ui-avatar',
    `ui-avatar--${size}`,
    `ui-avatar--${shape}`,
    isLoaded ? 'is-loaded' : 'is-loading',
    className,
  ].filter(Boolean).join(' ')

  return (
    <div className={classes} aria-label={alt ?? name} role="img">
      <div className="ui-avatar__skeleton" aria-hidden="true" />
      {resolvedSrc ? (
        <img
          src={resolvedSrc}
          alt={alt ?? name}
          className="ui-avatar__image"
          loading="lazy"
          decoding="async"
          fetchPriority="low"
          referrerPolicy="no-referrer"
          onLoad={(event) => {
            const image = event.currentTarget
            const isPlaceholderPixel = image.naturalWidth <= 2 || image.naturalHeight <= 2

            if (isPlaceholderPixel) {
              setAvatarState({
                sourceKey: safeSrc,
                mode: 'fallback',
                isLoaded: false,
              })
              return
            }

            setAvatarState({
              sourceKey: safeSrc,
              mode,
              isLoaded: true,
            })
          }}
          onError={() => {
            setAvatarState((current) => {
              const currentMode = current.sourceKey === safeSrc ? current.mode : initialMode
              return {
                sourceKey: safeSrc,
                mode: currentMode === 'direct' ? 'proxy' : 'fallback',
                isLoaded: false,
              }
            })
          }}
        />
      ) : null}
      <span
        className="ui-avatar__fallback"
        aria-hidden={Boolean(resolvedSrc)}
        style={fallbackStyle}
      >
        {initials}
      </span>
    </div>
  )
}
