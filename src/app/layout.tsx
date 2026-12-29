import type { Metadata, Viewport } from 'next';
import { JetBrains_Mono, Literata, Source_Sans_3 } from 'next/font/google';
import type { ReactNode } from 'react';
import { MotionProvider } from '@/components/shell/MotionProvider';
import './globals.css';

const literata = Literata({
  subsets: ['latin'],
  weight: 'variable',
  style: ['normal', 'italic'],
  axes: ['opsz'],
  variable: '--font-literata',
  display: 'swap',
});

const sourceSans = Source_Sans_3({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-source-sans',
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
  themeColor: '#10141D',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${literata.variable} ${sourceSans.variable} ${jetbrainsMono.variable}`}
    >
      <body>
        <div className="room-ambient-backdrop" aria-hidden="true" />
        <div className="room-ambient-grain" aria-hidden="true" />
        <MotionProvider>{children}</MotionProvider>
      </body>
    </html>
  );
}
