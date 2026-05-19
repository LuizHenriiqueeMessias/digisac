'use client'

import { useEffect, useState } from 'react'
import { Check, Moon, Sun } from 'lucide-react'

const THEME_STORAGE_KEY = 'elevax-theme'
type VisualTheme = 'dark' | 'light'

function getStoredTheme(): VisualTheme {
  if (typeof window === 'undefined') {
    return 'dark'
  }

  const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY)
  return savedTheme === 'light' ? 'light' : 'dark'
}

function applyVisualTheme(theme: VisualTheme) {
  if (typeof document === 'undefined') {
    return
  }

  document.documentElement.dataset.theme = theme

  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // The chosen theme still applies in-memory if storage is blocked.
  }
}

const VISUAL_OPTIONS = [
  {
    value: 'light',
    title: 'Tema claro',
    description: 'Visual branco estilo Digisac.',
    icon: Sun,
  },
  {
    value: 'dark',
    title: 'Tema atual',
    description: 'Visual escuro padrao Elevax.',
    icon: Moon,
  },
] satisfies Array<{
  value: VisualTheme
  title: string
  description: string
  icon: typeof Sun
}>

export function VisualSettingsCard() {
  const [visualTheme, setVisualTheme] = useState<VisualTheme>(() => getStoredTheme())

  useEffect(() => {
    applyVisualTheme(visualTheme)
  }, [visualTheme])

  return (
    <section className="settings-visual-card" aria-labelledby="settings-visual-title">
      <div className="settings-card-kicker">Visual</div>
      <h2 id="settings-visual-title" className="settings-card-title">Tema da interface</h2>
      <p className="settings-copy">
        Escolha entre o visual claro estilo Digisac ou o visual escuro atual da Elevax.
      </p>

      <div className="settings-theme-options" role="radiogroup" aria-label="Tema da interface">
        {VISUAL_OPTIONS.map((option) => {
          const Icon = option.icon
          const isActive = visualTheme === option.value

          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={isActive}
              className={`settings-theme-option ${isActive ? 'is-active' : ''}`}
              onClick={() => setVisualTheme(option.value)}
            >
              <span className="settings-theme-option__icon" aria-hidden="true">
                <Icon size={18} />
              </span>
              <span className="settings-theme-option__copy">
                <span className="settings-theme-option__title">{option.title}</span>
                <span className="settings-theme-option__description">{option.description}</span>
              </span>
              {isActive ? <Check className="settings-theme-option__check" size={18} aria-hidden="true" /> : null}
            </button>
          )
        })}
      </div>
    </section>
  )
}
