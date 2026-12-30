'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ArrowRight } from 'lucide-react';
import { authClient } from '@/lib/auth-client';
import { renderPalFrameToDataUrl } from '@/lib/mochi/pal-baker';
import { PERSIAN_CLIPS, PERSIAN_PALETTE } from '@/lib/mochi/persian-pal-data';

function formatAuthError(code: string | null): string | null {
  if (!code) return null;
  const normalized = code.toLowerCase();
  if (normalized.includes('forbidden') || normalized.includes('owner')) {
    return 'This workspace is private to its owner account. Sign in with the allowed Google account.';
  }
  return 'Google sign-in did not complete. Try again.';
}

const emptySubscribe = () => () => {};
function getUrlAuthError(): string | null {
  if (typeof window === 'undefined') return null;
  return formatAuthError(new URLSearchParams(window.location.search).get('error'));
}

function getMochiPortraitUrl(): string {
  return renderPalFrameToDataUrl(
    PERSIAN_CLIPS.IDLE_SIT.frames[0],
    PERSIAN_PALETTE,
    2,
  );
}

export default function LoginPage() {
  const [pending, setPending] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const mochiUrl = useSyncExternalStore(emptySubscribe, getMochiPortraitUrl, () => null);
  const urlError = useSyncExternalStore(emptySubscribe, getUrlAuthError, () => null);
  const errorMessage = submitError ?? urlError;

  useEffect(() => {
    const resetPending = () => setPending(false);
    window.addEventListener('pageshow', resetPending);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setPending(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pageshow', resetPending);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  async function handleGoogleSignIn() {
    setPending(true);
    setSubmitError(null);
    try {
      const result = await authClient.signIn.social({
        provider: 'google',
        callbackURL: '/',
        errorCallbackURL: '/login',
      });
      if (result?.error) {
        setSubmitError(
          result.error.message ||
            'Google sign-in did not complete. Try again.',
        );
        setPending(false);
      }
    } catch {
      setSubmitError(
        'Could not reach authentication server. Check your connection and try again.',
      );
      setPending(false);
    }
  }

  return (
    <main className="relative z-[var(--z-content)] flex min-h-dvh items-center justify-center px-6 py-12">
      <section className="w-full max-w-[388px] rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-8 shadow-[0_24px_64px_rgba(0,0,0,0.82)] backdrop-blur-xl">
        <div className="flex flex-col items-center text-center">
          <div className="mb-4 h-[64px] w-[64px] shrink-0">
            {mochiUrl ? (
              <Image
                src={mochiUrl}
                alt="Mochi, the white Persian cat"
                width={64}
                height={64}
                unoptimized
                priority
                className="pixel-art h-[64px] w-[64px] select-none"
              />
            ) : null}
          </div>

          <picture className="mb-1.5">
            <source srcSet="/brand/logo-full.webp" type="image/webp" />
            <img
              src="/brand/logo-full.png"
              alt="arisium"
              width={96}
              height={39}
              className="pixel-art h-[28px] w-auto select-none"
              fetchPriority="high"
            />
          </picture>

          <span className="font-pixel mb-5 text-[10px] leading-[1.2] tracking-[0.06em] text-[var(--accent-lamp)]">
            MIDNIGHT DESK
          </span>

          <p className="mb-6 text-[14.5px] leading-[1.48] text-[var(--ink-secondary)]">
            Sign in with Google to open arisium.
          </p>

          <button
            type="button"
            disabled={pending}
            onClick={() => void handleGoogleSignIn()}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent-lamp)] px-4 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.98] disabled:opacity-70"
          >
            <span>{pending ? 'Opening Google...' : 'Sign in with Google'}</span>
            <ArrowRight size={15} strokeWidth={2} aria-hidden="true" />
          </button>

          {errorMessage ? (
            <p
              role="alert"
              className="mt-4 w-full rounded-md border border-[var(--state-danger)] bg-[var(--state-danger-bg)] px-3 py-2 text-left text-[12.5px] leading-[1.4] text-[var(--state-danger)]"
            >
              {errorMessage}
            </p>
          ) : null}

          <p className="mt-6 font-mono text-[11.5px] text-[var(--ink-muted)]">
            Owner access only · local-first desk
          </p>

          <nav
            aria-label="Legal"
            className="mt-3 flex items-center gap-3 font-mono text-[11px] text-[var(--ink-muted)]"
          >
            <Link
              href="/privacy"
              className="transition-colors duration-[120ms] hover:text-[var(--ink-secondary)]"
            >
              Privacy
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              href="/terms"
              className="transition-colors duration-[120ms] hover:text-[var(--ink-secondary)]"
            >
              Terms
            </Link>
          </nav>
        </div>
      </section>
    </main>
  );
}
