import type { Metadata, Viewport } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import './globals.css'

const _geist = Geist({ subsets: ["latin"] });
const _geistMono = Geist_Mono({ subsets: ["latin"] });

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
    'fc:frame': 'vNext',
    'fc:frame:image': 'https://v0-toad-build-guild.vercel.app/image.jpg',
    'fc:frame:button:1': 'Open mini app',
    'fc:frame:post_url': 'https://v0-toad-build-guild.vercel.app/api/webhook',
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
