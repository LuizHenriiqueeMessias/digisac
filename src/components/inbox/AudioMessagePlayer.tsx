'use client'

import type { ChangeEvent, CSSProperties } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { Pause, Play, Volume2 } from 'lucide-react'

interface AudioMessagePlayerProps {
  src: string
  isOutbound?: boolean
}

function formatAudioTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return '0:00'
  }

  const roundedSeconds = Math.floor(totalSeconds)
  const minutes = Math.floor(roundedSeconds / 60)
  const seconds = roundedSeconds % 60

  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function AudioMessagePlayer({
  src,
  isOutbound = false,
}: AudioMessagePlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const progressId = useId()
  const [isPlaying, setIsPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [isPendingPlay, setIsPendingPlay] = useState(false)

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    const handleLoadedMetadata = () => {
      setDuration(audio.duration || 0)
    }

    const handleTimeUpdate = () => {
      setCurrentTime(audio.currentTime || 0)
    }

    const handlePlay = () => {
      setIsPlaying(true)
      setIsPendingPlay(false)
    }

    const handlePause = () => {
      setIsPlaying(false)
      setIsPendingPlay(false)
    }

    const handleEnded = () => {
      setIsPlaying(false)
      setIsPendingPlay(false)
      setCurrentTime(audio.duration || 0)
    }

    audio.addEventListener('loadedmetadata', handleLoadedMetadata)
    audio.addEventListener('timeupdate', handleTimeUpdate)
    audio.addEventListener('play', handlePlay)
    audio.addEventListener('pause', handlePause)
    audio.addEventListener('ended', handleEnded)

    handleLoadedMetadata()
    handleTimeUpdate()

    return () => {
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata)
      audio.removeEventListener('timeupdate', handleTimeUpdate)
      audio.removeEventListener('play', handlePlay)
      audio.removeEventListener('pause', handlePause)
      audio.removeEventListener('ended', handleEnded)
    }
  }, [src])

  const handleTogglePlayback = async () => {
    const audio = audioRef.current
    if (!audio) return

    if (audio.paused) {
      try {
        setIsPendingPlay(true)
        await audio.play()
      } catch {
        setIsPendingPlay(false)
      }
      return
    }

    audio.pause()
  }

  const handleSeek = (event: ChangeEvent<HTMLInputElement>) => {
    const audio = audioRef.current
    if (!audio) return

    const nextTime = Number(event.target.value)
    audio.currentTime = nextTime
    setCurrentTime(nextTime)
  }

  const progressMax = duration > 0 ? duration : 0
  const progressValue = duration > 0 ? Math.min(currentTime, duration) : 0
  const progressPercent = duration > 0 ? Math.min((progressValue / duration) * 100, 100) : 0
  const remainingTime = duration > 0 ? Math.max(duration - currentTime, 0) : 0
  const buttonLabel = isPlaying || isPendingPlay ? 'Pausar audio' : 'Reproduzir audio'
  const progressStyle = {
    '--audio-progress': `${progressPercent}%`,
  } as CSSProperties

  return (
    <div className={`audio-player ${isOutbound ? 'is-outbound' : 'is-inbound'}`}>
      <audio ref={audioRef} preload="metadata">
        <source src={src} type="audio/ogg; codecs=opus" />
        <source src={src} type="audio/mpeg" />
        <a href={src} target="_blank" rel="noopener noreferrer">Abrir audio</a>
      </audio>

      <button
        type="button"
        className="audio-player__toggle"
        onClick={() => void handleTogglePlayback()}
        aria-label={buttonLabel}
        title={buttonLabel}
      >
        {isPlaying || isPendingPlay ? <Pause size={16} /> : <Play size={16} />}
      </button>

      <div className="audio-player__body">
        <div className="audio-player__topline">
          <span className="audio-player__label">
            <Volume2 size={14} />
            <span className="audio-player__label-text">Mensagem de voz</span>
          </span>

          <span className="audio-player__duration">
            {duration > 0 ? `-${formatAudioTime(remainingTime)}` : '0:00'}
          </span>
        </div>

        <div className="audio-player__progress-wrap">
          <label className="sr-only" htmlFor={progressId}>Progresso do audio</label>
          <input
            id={progressId}
            className="audio-player__progress"
            type="range"
            min={0}
            max={progressMax}
            step={0.1}
            value={progressValue}
            onChange={handleSeek}
            style={progressStyle}
            aria-valuemin={0}
            aria-valuemax={progressMax}
            aria-valuenow={progressValue}
          />
        </div>

        <div className="audio-player__times">
          <span className="audio-player__current-time">{formatAudioTime(currentTime)}</span>
          <a
            className="audio-player__link"
            href={src}
            target="_blank"
            rel="noopener noreferrer"
          >
            Abrir
          </a>
        </div>
      </div>
    </div>
  )
}
