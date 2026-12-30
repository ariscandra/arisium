'use client';

import { useEffect, useRef } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { ReaderPrefs } from '@/lib/types';

export interface TypographyPopoverProps {
  prefs: ReaderPrefs;
  onChange: (patch: Partial<ReaderPrefs>) => void;
  onClose: () => void;
}

const FONT_SIZES = [16, 18, 20, 22] as const;
const LINE_HEIGHTS = [1.55, 1.68, 1.85] as const;
const MEASURES = [600, 660, 740] as const;

export function TypographyPopover({
  prefs,
  onChange,
  onClose,
}: TypographyPopoverProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const stepSize = (delta: number) => {
    const next = Math.max(14, Math.min(26, prefs.fontSize + delta));
    onChange({ fontSize: next });
  };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Reading typography"
      className="popover absolute top-[44px] right-0 z-[var(--z-popover)] w-[276px] origin-top-right rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-3.5 text-[var(--ink-primary)] shadow-[0_14px_34px_rgba(0,0,0,0.72)] backdrop-blur-xl"
    >
      {/* Font Family */}
      <div className="mb-3">
        <span className="font-pixel mb-1.5 block text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
          Font
        </span>
        <div className="grid grid-cols-2 gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5">
          {(
            [
              { id: 'literata', label: 'Literata', className: 'font-serif' },
              { id: 'sans', label: 'Geist', className: 'font-sans' },
            ] as const
          ).map((opt) => {
            const active = prefs.fontFamily === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChange({ fontFamily: opt.id })}
                className={`h-7 rounded px-2 text-[12px] font-medium transition-colors duration-100 ${opt.className} ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[var(--accent-lamp)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Font Size */}
      <div className="mb-3">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
            Size
          </span>
          <span className="tnum font-mono text-[11px] text-[var(--ink-secondary)]">
            {prefs.fontSize}px
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => stepSize(-1)}
            aria-label="Decrease font size"
            className="inline-flex h-7 w-8 shrink-0 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]"
          >
            <Minus size={13} />
          </button>
          <div className="grid flex-1 grid-cols-4 gap-1">
            {FONT_SIZES.map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => onChange({ fontSize: sz })}
                className={`tnum h-7 rounded font-mono text-[11.5px] transition-colors duration-100 ${
                  prefs.fontSize === sz
                    ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)] ring-1 ring-[var(--border-warm)]'
                    : 'bg-[var(--bg-inset)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {sz}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => stepSize(1)}
            aria-label="Increase font size"
            className="inline-flex h-7 w-8 shrink-0 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]"
          >
            <Plus size={13} />
          </button>
        </div>
      </div>

      {/* Line Height */}
      <div className="mb-3">
        <span className="mb-1.5 block text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
          Line height
        </span>
        <div className="grid grid-cols-3 gap-1">
          {LINE_HEIGHTS.map((lh) => (
            <button
              key={lh}
              type="button"
              onClick={() => onChange({ lineHeight: lh })}
              className={`tnum h-7 rounded font-mono text-[11.5px] transition-colors duration-100 ${
                Math.abs(prefs.lineHeight - lh) < 0.01
                  ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)] ring-1 ring-[var(--border-warm)]'
                  : 'bg-[var(--bg-inset)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {lh.toFixed(2)}
            </button>
          ))}
        </div>
      </div>

      {/* Measure */}
      <div>
        <span className="mb-1.5 block text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
          Measure
        </span>
        <div className="grid grid-cols-3 gap-1">
          {MEASURES.map((mw) => (
            <button
              key={mw}
              type="button"
              onClick={() => onChange({ measure: mw })}
              className={`tnum h-7 rounded font-mono text-[11.5px] transition-colors duration-100 ${
                prefs.measure === mw
                  ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)] ring-1 ring-[var(--border-warm)]'
                  : 'bg-[var(--bg-inset)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {mw}px
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
