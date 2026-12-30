import type { Metadata, Viewport } from 'next';
import { Geist, JetBrains_Mono, Literata, Silkscreen } from 'next/font/google';
import type { ReactNode } from 'react';
import { MotionProvider } from '@/components/shell/MotionProvider';
import { PixelSceneryHost } from '@/components/shell/PixelSceneryHost';
import './globals.css';

const silkscreen = Silkscreen({
  subsets: ['latin'],
  weight: ['400', '700'],
  variable: '--font-silkscreen',
  display: 'swap',
});

const geist = Geist({
  subsets: ['latin'],
  weight: 'variable',
  variable: '--font-geist',
  display: 'swap',
});

const literata = Literata({
  subsets: ['latin'],
  weight: 'variable',
  style: ['normal', 'italic'],
  axes: ['opsz'],
  variable: '--font-literata',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.BETTER_AUTH_URL || 'http://localhost:3000'),
  title: {
    default: 'arisium',
    template: '%s · arisium',
  },
  description:
    'Private late-night study desk, reading library, notes studio, and board.',
  icons: {
    icon: '/favicon.ico',
    apple: '/apple-touch-icon.png',
  },
  openGraph: {
    title: 'arisium',
    description:
      'Private late-night study desk, reading library, notes studio, and board.',
    images: [{ url: '/brand/og-image.png', width: 1200, height: 630 }],
  },
};

export const viewport: Viewport = {
  themeColor: '#000000',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${silkscreen.variable} ${geist.variable} ${literata.variable} ${jetbrainsMono.variable}`}
    >
      <body>
        <PixelSceneryHost />
        <MotionProvider>{children}</MotionProvider>
      </body>
    </html>
  );
}
