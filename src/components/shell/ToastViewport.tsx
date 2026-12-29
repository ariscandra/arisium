'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useSync, type ToastItem } from '@/components/shell/SyncProvider';
import { unregisterUndoToast } from '@/lib/hooks/use-toast';
import { getMochiSnapshot, workspaceBus } from '@/lib/mochi/events';

function ToastCard({
  toast,
  onDismiss,
}: {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}) {
  const duration = toast.durationMs ?? 5000;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [tabHidden, setTabHidden] = useState(
    () => typeof document !== 'undefined' && document.hidden,
  );
  const [copied, setCopied] = useState(false);
  const remainingRef = useRef(duration);
  const startedAtRef = useRef<number | null>(null);
  const isPaused = hovered || focused || tabHidden;

  useEffect(() => {
    const handleVisibility = () => {
      setTabHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  useEffect(() => {
    if (duration <= 0) return;

    if (isPaused) {
      if (startedAtRef.current !== null) {
        remainingRef.current = Math.max(
          0,
          remainingRef.current - (Date.now() - startedAtRef.current),
        );
        startedAtRef.current = null;
      }
      return;
    }

    startedAtRef.current = Date.now();
    const timer = setTimeout(() => {
      unregisterUndoToast(toast.id);
      onDismiss(toast.id);
    }, remainingRef.current);

    return () => {
      clearTimeout(timer);
      if (startedAtRef.current !== null) {
        remainingRef.current = Math.max(
          0,
          remainingRef.current - (Date.now() - startedAtRef.current),
        );
        startedAtRef.current = null;
      }
    };
  }, [duration, isPaused, onDismiss, toast.id]);

  const borderClass =
    toast.tone === 'danger'
      ? 'border-[var(--state-danger)]'
      : toast.tone === 'warn'
        ? 'border-[var(--border-warm)]'
        : 'border-[var(--border-default)]';

  const handleCopyDraft = async () => {
    if (!toast.draftText) return;
    try {
      await navigator.clipboard.writeText(toast.draftText);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const handleDismiss = () => {
    unregisterUndoToast(toast.id);
    onDismiss(toast.id);
  };

  const isUndoToast = duration > 0 && Boolean(toast.actionLabel && toast.onAction);

  return (
    <div
      role="status"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      className={`toast pointer-events-auto relative flex min-w-[260px] max-w-[380px] items-center justify-between gap-3 overflow-hidden rounded-lg border ${borderClass} bg-[rgba(36,43,59,0.95)] px-3.5 py-2.5 text-[13px] leading-[1.35] text-[var(--ink-primary)] shadow-[0_12px_32px_rgba(4,7,13,0.55)] backdrop-blur-md`}
    >
      <p className="m-0">{toast.message}</p>

      <div className="flex shrink-0 items-center gap-2">
        {toast.draftText ? (
          <button
            type="button"
            onClick={() => void handleCopyDraft()}
            className="text-[13px] font-medium whitespace-nowrap text-[var(--accent-lamp)] hover:text-[var(--accent-lamp-hover)]"
          >
            {copied ? 'Copied' : 'Copy draft'}
          </button>
        ) : null}

        {toast.actionLabel && toast.actionHref ? (
          <Link
            href={toast.actionHref}
            className="text-[13px] font-medium whitespace-nowrap text-[var(--accent-lamp)] hover:text-[var(--accent-lamp-hover)]"
          >
            {toast.actionLabel}
          </Link>
        ) : null}

        {toast.actionLabel && toast.onAction ? (
          <button
            type="button"
            onClick={() => {
              void toast.onAction?.();
              handleDismiss();
            }}
            className="text-[13px] font-medium whitespace-nowrap text-[var(--accent-lamp)] hover:text-[var(--accent-lamp-hover)]"
          >
            {toast.actionLabel}
          </button>
        ) : null}

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss notification"
          className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
        >
          <X size={13} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>

      {isUndoToast ? (
        <span
          aria-hidden="true"
          style={{
            transformOrigin: 'left center',
            animation: `toast-progress ${duration}ms linear forwards`,
            animationPlayState: isPaused ? 'paused' : 'running',
          }}
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[1px] bg-[var(--accent-lamp)]"
        />
      ) : null}
    </div>
  );
}

export function ToastViewport() {
  const { toasts, dismissToast } = useSync();
  const [shiftLeft, setShiftLeft] = useState(false);

  useEffect(() => {
    const syncOffset = () => {
      const snap = getMochiSnapshot();
      if (!snap.chatOpen || typeof window === 'undefined') {
        setShiftLeft(false);
        return;
      }
      const drawerWidth = Math.min(384, window.innerWidth - 32);
      const clampedLeft = Math.max(
        16,
        Math.min(window.innerWidth - drawerWidth - 16, snap.x - drawerWidth / 2),
      );
      const drawerRightEdge = clampedLeft + drawerWidth;
      // Shift toast left when drawer sits near the right edge so it never overlaps the composer
      setShiftLeft(
        window.innerWidth >= 860 && drawerRightEdge > window.innerWidth - 410,
      );
    };

    syncOffset();
    const unsubChat = workspaceBus.on('mochi:chat-state', syncOffset);
    const unsubPos = workspaceBus.on('mochi:position', syncOffset);
    window.addEventListener('resize', syncOffset, { passive: true });
    return () => {
      unsubChat();
      unsubPos();
      window.removeEventListener('resize', syncOffset);
    };
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className={`pointer-events-none fixed bottom-[68px] z-[var(--z-toast)] flex flex-col items-end gap-2 transition-[right] duration-200 ${
        shiftLeft ? 'right-[420px]' : 'right-5'
      }`}
    >
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} onDismiss={dismissToast} />
      ))}
    </div>
  );
}
