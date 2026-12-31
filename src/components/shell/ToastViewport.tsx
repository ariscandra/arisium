'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { useSync, type ToastItem } from '@/components/shell/SyncProvider';
import { unregisterUndoToast } from '@/lib/hooks/use-toast';
import { getMochiSnapshot, workspaceBus } from '@/lib/mochi/events';

type ToastPlacement = 'bottom-right' | 'bottom-shifted' | 'top-right';

function subscribeToastPlacement(cb: () => void): () => void {
  const unsubRect = workspaceBus.on('mochi:chat-rect', cb);
  const unsubState = workspaceBus.on('mochi:chat-state', cb);
  window.addEventListener('resize', cb, { passive: true });
  return () => {
    unsubRect();
    unsubState();
    window.removeEventListener('resize', cb);
  };
}

function getToastPlacementSnapshot(): ToastPlacement {
  const snap = getMochiSnapshot();
  const chatOpen = snap.chatRect.open || snap.chatOpen;
  if (!chatOpen || typeof window === 'undefined') {
    return 'bottom-right';
  }
  const vw =
    snap.chatRect.open && snap.chatRect.viewportWidth > 0
      ? snap.chatRect.viewportWidth
      : window.innerWidth;
  return vw >= 860 ? 'bottom-shifted' : 'top-right';
}

function getServerToastPlacement(): ToastPlacement {
  return 'bottom-right';
}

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
  const resolvedActions = toast.actions ?? [];
  const hasMultiActions = resolvedActions.length >= 2;
  const singleAction = resolvedActions.length === 1 ? resolvedActions[0] : null;

  if (hasMultiActions) {
    return (
      <div
        role="status"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className={`toast pointer-events-auto relative flex min-w-[280px] max-w-[380px] flex-col overflow-hidden rounded-lg border ${borderClass} bg-[var(--bg-glass-elevated)] px-3.5 py-2.5 text-[13px] leading-[1.35] text-[var(--ink-primary)] shadow-[0_12px_32px_rgba(0,0,0,0.72)] backdrop-blur-md`}
      >
        <div className="flex items-start justify-between gap-2">
          <p className="m-0 min-w-0 flex-1">{toast.message}</p>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss notification"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
          >
            <X size={13} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        <div className="mt-2 flex items-center justify-end gap-2">
          {resolvedActions.map((action) => {
            const btnClass = action.primary
              ? 'inline-flex h-7 items-center rounded-[5px] bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold whitespace-nowrap text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]'
              : 'inline-flex h-7 items-center rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium whitespace-nowrap text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)] active:scale-[0.97]';

            if (action.href) {
              return (
                <Link
                  key={action.label}
                  href={action.href}
                  onClick={() => {
                    void action.onClick?.();
                    handleDismiss();
                  }}
                  className={btnClass}
                >
                  {action.label}
                </Link>
              );
            }

            return (
              <button
                key={action.label}
                type="button"
                onClick={() => {
                  void action.onClick?.();
                  handleDismiss();
                }}
                className={btnClass}
              >
                {action.label}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      className={`toast pointer-events-auto relative flex min-w-[260px] max-w-[380px] items-center justify-between gap-3 overflow-hidden rounded-lg border ${borderClass} bg-[var(--bg-glass-elevated)] px-3.5 py-2.5 text-[13px] leading-[1.35] text-[var(--ink-primary)] shadow-[0_12px_32px_rgba(0,0,0,0.72)] backdrop-blur-md`}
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

        {singleAction?.href ? (
          <Link
            href={singleAction.href}
            onClick={() => {
              void singleAction.onClick?.();
              handleDismiss();
            }}
            className="text-[13px] font-medium whitespace-nowrap text-[var(--accent-lamp)] hover:text-[var(--accent-lamp-hover)]"
          >
            {singleAction.label}
          </Link>
        ) : singleAction ? (
          <button
            type="button"
            onClick={() => {
              void singleAction.onClick?.();
              handleDismiss();
            }}
            className="text-[13px] font-medium whitespace-nowrap text-[var(--accent-lamp)] hover:text-[var(--accent-lamp-hover)]"
          >
            {singleAction.label}
          </button>
        ) : null}

        {toast.actionLabel && toast.actionHref ? (
          <Link
            href={toast.actionHref}
            onClick={handleDismiss}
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
  const placement = useSyncExternalStore(
    subscribeToastPlacement,
    getToastPlacementSnapshot,
    getServerToastPlacement,
  );

  if (toasts.length === 0) return null;

  const positionClass =
    placement === 'top-right'
      ? 'top-[56px] right-4'
      : placement === 'bottom-shifted'
        ? 'top-[56px] right-4 sm:top-auto sm:bottom-[132px] sm:right-[420px]'
        : 'top-[56px] right-4 sm:top-auto sm:bottom-[132px] sm:right-5';

  return (
    <div
      aria-live="polite"
      className={`pointer-events-none fixed z-[var(--z-toast)] flex flex-col items-end gap-2 transition-[right] duration-200 ${positionClass}`}
    >
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} onDismiss={dismissToast} />
      ))}
    </div>
  );
}
