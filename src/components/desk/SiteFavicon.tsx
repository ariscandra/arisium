'use client';

import { useState } from 'react';
import {
  getHost,
  getMonogram,
  resolvePinShellValue,
} from '@/components/desk/pin-utils';

export interface SiteFaviconProps {
  url: string;
  title: string;
  iconUrl?: string | null;
  accentColor: string;
  size: 16 | 18;
  tone?: 'paper' | 'dark';
}

function isValidHostname(host: string): boolean {
  return Boolean(host) && host.includes('.') && !/\s/.test(host);
}

export function SiteFavicon({
  url,
  title,
  iconUrl,
  accentColor,
  size,
  tone = 'dark',
}: SiteFaviconProps) {
  const host = getHost(url);
  const src =
    iconUrl ??
    (isValidHostname(host)
      ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`
      : null);

  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [erroredSrc, setErroredSrc] = useState<string | null>(null);

  const showImage = Boolean(src) && erroredSrc !== src;
  const imageVisible = showImage && loadedSrc === src;
  const monogram = getMonogram(title, host);
  const resolvedShell = resolvePinShellValue(accentColor, accentColor);

  return (
    <span
      style={{
        width: `${size}px`,
        height: `${size}px`,
        backgroundColor: tone === 'paper' ? resolvedShell.fill : 'var(--bg-elevated)',
        color: tone === 'paper' ? resolvedShell.inkOnShell : undefined,
      }}
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[4px] border font-mono font-medium select-none ${
        tone === 'paper'
          ? 'border-[rgba(27,24,21,0.16)]'
          : 'border-[var(--border-subtle)] text-[var(--ink-secondary)]'
      }`}
      aria-hidden="true"
    >
      <span
        className={`leading-none tracking-[-0.02em] ${size === 18 ? 'text-[9px]' : 'text-[8.5px]'}`}
      >
        {monogram}
      </span>

      {showImage && src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setLoadedSrc(src)}
          onError={() => setErroredSrc(src)}
          className={`absolute inset-0 h-full w-full rounded-[3px] object-cover transition-opacity duration-150 ${
            imageVisible ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : null}
    </span>
  );
}
