'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, FilePlus2, Sparkles } from 'lucide-react';

export interface SelectionPopoverProps {
  containerRef: React.RefObject<HTMLElement | null>;
  onAskMochi: (quote: string) => void;
  onCopyQuote: (quote: string) => void;
  onAddToNotes: (quote: string) => void;
}

interface PopoverState {
  quote: string;
  top: number;
  left: number;
}

export function SelectionPopover({
  containerRef,
  onAskMochi,
  onCopyQuote,
  onAddToNotes,
}: SelectionPopoverProps) {
  const [state, setState] = useState<PopoverState | null>(null);
  const [copied, setCopied] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clearCloseTimer = () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };

    const updateSelection = () => {
      const container = containerRef.current;
      const sel = window.getSelection();
      if (!container || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        clearCloseTimer();
        setCopied(false);
        setState(null);
        return;
      }

      const text = sel.toString().trim();
      if (text.length < 10) {
        clearCloseTimer();
        setCopied(false);
        setState(null);
        return;
      }

      const range = sel.getRangeAt(0);
      if (!container.contains(range.commonAncestorContainer)) {
        clearCloseTimer();
        setCopied(false);
        setState(null);
        return;
      }

      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        clearCloseTimer();
        setCopied(false);
        setState(null);
        return;
      }

      const left = Math.max(
        140,
        Math.min(window.innerWidth - 140, rect.left + rect.width / 2),
      );
      const top = Math.max(52, rect.top - 10);
      clearCloseTimer();
      setCopied(false);
      setState({ quote: text, top, left });
    };

    const onMouseUp = () => setTimeout(updateSelection, 10);
    const onKeyUp = () => setTimeout(updateSelection, 10);
    const onScroll = () => {
      clearCloseTimer();
      setCopied(false);
      setState(null);
    };

    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearCloseTimer();
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('scroll', onScroll);
    };
  }, [containerRef]);

  if (!state) return null;

  const clearSelection = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setCopied(false);
    window.getSelection()?.removeAllRanges();
    setState(null);
  };

  return (
    <div
      role="toolbar"
      aria-label="Quote actions"
      style={{
        top: `${state.top}px`,
        left: `${state.left}px`,
        transform: 'translate(-50%, -100%)',
      }}
      className="popover fixed z-[var(--z-popover)] inline-flex h-[32px] items-center gap-0.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] px-1 shadow-[0_10px_28px_rgba(0,0,0,0.72)] backdrop-blur-md"
    >
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          onAskMochi(state.quote);
          clearSelection();
        }}
        className="inline-flex h-6 items-center gap-1.5 rounded px-2 text-[12px] font-medium text-[var(--accent-lamp)] transition-colors duration-100 hover:bg-[var(--accent-lamp-soft)]"
      >
        <Sparkles size={12} strokeWidth={1.75} aria-hidden="true" />
        <span>Ask Mochi</span>
      </button>
      <span className="h-3.5 w-px bg-[var(--border-subtle)]" aria-hidden="true" />
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (copied) return;
          onCopyQuote(state.quote);
          setCopied(true);
          if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
          closeTimerRef.current = setTimeout(() => {
            closeTimerRef.current = null;
            clearSelection();
          }, 400);
        }}
        className="inline-flex h-6 cursor-pointer items-center rounded px-2 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
      >
        <span className="inline-grid items-center">
          <span
            className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
              copied ? 'invisible' : ''
            }`}
          >
            <Copy size={12} strokeWidth={1.75} aria-hidden="true" />
            <span>Copy quote</span>
          </span>
          <span
            className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 text-[var(--ink-primary)] ${
              copied ? '' : 'invisible'
            }`}
          >
            <Check
              size={12}
              strokeWidth={2.2}
              className="text-[var(--state-success)]"
              aria-hidden="true"
            />
            <span>Copied</span>
          </span>
        </span>
      </button>
      <span className="h-3.5 w-px bg-[var(--border-subtle)]" aria-hidden="true" />
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          onAddToNotes(state.quote);
          clearSelection();
        }}
        className="inline-flex h-6 items-center gap-1.5 rounded px-2 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
      >
        <FilePlus2 size={12} strokeWidth={1.75} aria-hidden="true" />
        <span>Add to notes</span>
      </button>
    </div>
  );
}
