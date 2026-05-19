import Image from 'next/image'
import { Download, ImageIcon } from 'lucide-react'

const BRAND_ASSETS = [
  {
    name: 'Simbolo Elevax',
    description: 'Use em avatar, sidebar compacta e icone.',
    src: '/brand/exports/elevax-simbolo-login.png',
    width: 275,
    height: 257,
  },
  {
    name: 'Nome Elevax',
    description: 'Use ao lado do simbolo quando houver espaco.',
    src: '/brand/exports/elevax-nome-login.png',
    width: 660,
    height: 134,
  },
  {
    name: 'Logo completa',
    description: 'Use em telas de login e materiais externos.',
    src: '/brand/elevax-wordmark-transparent-v2.png',
    width: 760,
    height: 220,
  },
]

export function BrandAssetsCard() {
  return (
    <section className="settings-card brand-assets-card" aria-labelledby="brand-assets-title">
      <div className="settings-card-kicker">Marca</div>
      <h2 id="brand-assets-title" className="settings-card-title">Branding Elevax</h2>
      <p className="settings-copy">
        Arquivos oficiais ja recortados para manter o simbolo e o nome sem perder qualidade.
      </p>

      <div className="brand-assets-list">
        {BRAND_ASSETS.map((asset) => (
          <a key={asset.src} className="brand-asset-row" href={asset.src} target="_blank" rel="noreferrer">
            <span className="brand-asset-preview">
              <Image
                src={asset.src}
                alt=""
                width={asset.width}
                height={asset.height}
                sizes="96px"
              />
            </span>
            <span className="brand-asset-copy">
              <strong>{asset.name}</strong>
              <span>{asset.description}</span>
            </span>
            <span className="brand-asset-action" aria-hidden="true">
              {asset.name === 'Logo completa' ? <Download size={15} /> : <ImageIcon size={15} />}
            </span>
          </a>
        ))}
      </div>
    </section>
  )
}
