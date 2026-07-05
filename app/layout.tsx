import type { Metadata, Viewport } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import './globals.css'

const _geist = Geist({ subsets: ["latin"] });
const _geistMono = Geist_Mono({ subsets: ["latin"] });

const APP_URL = 'https://v0-toad-build-guild.vercel.app'

// Mini App embed payload. imageUrl MUST be a 3:2 image (embed-blue.png is
// 1200x800). Versioned filename busts preview-tool caches of the old art.
const miniappEmbed = JSON.stringify({
  version: '1',
  imageUrl: `${APP_URL}/embed-blue.png`,
  button: {
    title: 'Start Building... ribbit.',
    action: {
      type: 'launch_miniapp',
      name: 'Toad-Build-Guild',
      url: APP_URL,
      splashImageUrl: `${APP_URL}/splash.jpg`,
      splashBackgroundColor: '#0D1117',
    },
  },
})

export const metadata: Metadata = {
  title: 'Toad Build Guild',
  description: 'Grow, Raid & Rise in Stoke Fire - A collaborative app for bushid0 collabs',
  generator: 'v0.app',
  keywords: ['social', 'messaging', 'community', 'farcaster', 'base', 'web3'],
  authors: [{ name: 'Toad Builders' }],
  openGraph: {
    title: 'Toad Build Guild - A guild for builders',
    description: 'A social guild for onchain builders. Share what you ship, climb the ranks, and join voice and video rooms with a vetted crew of toads.',
    url: 'https://v0-toad-build-guild.vercel.app',
    siteName: 'Toad Build Guild',
    images: [
      {
        url: 'https://v0-toad-build-guild.vercel.app/image.jpg',
        width: 1200,
        height: 630,
        alt: 'Toad Build Guild Preview',
      },
    ],
    locale: 'en_US',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Toad Build Guild',
    description: 'A social guild for onchain builders. Ship together, get vetted.',
    images: ['https://v0-toad-build-guild.vercel.app/image.jpg'],
  },
  icons: {
    icon: '/icon.jpg',
    apple: '/icon.jpg',
  },
  other: {
    // Mini App embed (new format). This is what makes the home URL render
    // as a launchable Mini App card when shared in Farcaster / Base.
    // Both keys carry the same JSON for forward + backward compatibility.
    'fc:miniapp': miniappEmbed,
    'fc:frame': miniappEmbed,
    // Base app association — identifies this Mini App to the Base app.
    'base:app_id': '6a375c4a20c7e0e0fac58442',
    // Talent Rewards — domain ownership verification.
    'talentapp:project_verification': '5dbe836c6ca5ee0d1eefe9b7116740fce767c8935165d7f43a9a2099247502c8962b52396c0142f8a4799eda1d0fe0542cc961e957ba52784ee78c7a447ac0a4',
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: '#0D1117',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className="bg-background">
      <body className="font-sans antialiased">
        {children}
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
