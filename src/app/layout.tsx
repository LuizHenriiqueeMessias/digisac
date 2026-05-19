import type { Metadata } from 'next'
import { Barlow_Condensed, IBM_Plex_Mono, Instrument_Sans, Roboto_Slab } from 'next/font/google'
import { Providers } from '@/components/providers'
import {
  SUPPORT_ACCOUNT_COOKIE_KEY,
  SUPPORT_ACCOUNT_STORAGE_KEY,
} from '@/lib/support-accounts'
import {
  ADSCALE_SUPPORT_ACCOUNT_ID,
  TIKTOK_SUPPORT_ACCOUNT_ID,
} from '@/lib/zapi/accounts'
import './globals.css'

const barlowCondensed = Barlow_Condensed({
  subsets: ['latin'],
  weight: ['300', '400', '600', '700', '800'],
  style: ['normal', 'italic'],
  variable: '--font-barlow-condensed',
  display: 'swap',
  preload: false,
})

const instrumentSans = Instrument_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  style: ['normal', 'italic'],
  variable: '--font-instrument-sans',
  display: 'swap',
})

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-ibm-plex-mono',
  display: 'swap',
  preload: false,
})

const robotoSlab = Roboto_Slab({
  subsets: ['latin'],
  weight: ['700', '800'],
  variable: '--font-roboto-slab',
  display: 'swap',
  preload: false,
})

export const metadata: Metadata = {
  title: 'Elevax',
  description: 'Plataforma multicanal Elevax',
  applicationName: 'Elevax',
  icons: {
    icon: [
      {
        url: '/icon.png',
        type: 'image/png',
        sizes: '512x512',
      },
    ],
    apple: [
      {
        url: '/apple-icon.png',
        sizes: '180x180',
      },
    ],
  },
}

const themeBootScript = `
try {
  function readCookie(name) {
    var parts = document.cookie ? document.cookie.split('; ') : [];
    for (var i = 0; i < parts.length; i += 1) {
      if (parts[i].indexOf(name + '=') === 0) {
        return decodeURIComponent(parts[i].slice(name.length + 1));
      }
    }
    return null;
  }
  var elevaxTheme = window.localStorage.getItem('elevax-theme');
  document.documentElement.dataset.theme = elevaxTheme === 'light' ? 'light' : 'dark';
  var supportAccountId = readCookie('${SUPPORT_ACCOUNT_COOKIE_KEY}') || window.localStorage.getItem('${SUPPORT_ACCOUNT_STORAGE_KEY}');
  if (supportAccountId === '${ADSCALE_SUPPORT_ACCOUNT_ID}') {
    document.documentElement.dataset.supportAccount = 'adscale';
  } else if (supportAccountId === '${TIKTOK_SUPPORT_ACCOUNT_ID}') {
    document.documentElement.dataset.supportAccount = 'tiktok';
  } else {
    document.documentElement.dataset.supportAccount = 'elevax';
  }
} catch (_) {
  document.documentElement.dataset.theme = 'dark';
  document.documentElement.dataset.supportAccount = 'elevax';
}
`

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="pt-BR"
      className={`dark ${barlowCondensed.variable} ${instrumentSans.variable} ${ibmPlexMono.variable} ${robotoSlab.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
