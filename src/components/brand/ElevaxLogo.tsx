import Image from 'next/image'

type ElevaxLogoVariant = 'mark' | 'wordmark'

interface ElevaxLogoProps {
  variant?: ElevaxLogoVariant
  showByline?: boolean
  className?: string
  wordmarkCrop?: 'full' | 'name'
}

export function ElevaxLogo({
  variant = 'wordmark',
  showByline = false,
  className = '',
  wordmarkCrop = 'full',
}: ElevaxLogoProps) {
  const isMark = variant === 'mark'
  const wordmarkSrc =
    wordmarkCrop === 'name'
      ? '/brand/exports/elevax-nome-login.png'
      : '/brand/elevax-wordmark-transparent-v2.png'

  if (isMark) {
    return (
      <span
        className={`elevax-logo elevax-logo--mark ${className}`.trim()}
        aria-label="Elevax by Avant IA"
      >
        <Image
          className="elevax-logo-mark-image"
          src="/brand/exports/elevax-simbolo-login.png"
          alt=""
          width={38}
          height={36}
          priority
          sizes="42px"
          aria-hidden="true"
        />
      </span>
    )
  }

  return (
    <span
      className={`elevax-logo elevax-logo--${variant} ${showByline ? 'elevax-logo--with-byline' : ''} ${className}`.trim()}
      aria-label="Elevax by Avant IA"
    >
      {!isMark ? (
        <>
          <span className="elevax-logo-copy">
            <span className="elevax-logo-wordmark-image" aria-hidden="true">
              <Image
                src={wordmarkSrc}
                alt=""
                fill
                priority
                sizes="220px"
              />
            </span>
            {showByline ? <span className="elevax-logo-byline">BY AVANT IA</span> : null}
          </span>
        </>
      ) : null}
    </span>
  )
}
