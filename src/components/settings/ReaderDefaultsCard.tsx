'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useSyncExternalStore } from 'react';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import {
  DEFAULT_READER_PREFS,
  type MochiState,
  type ReaderPrefs,
} from '@/lib/types';

const FONT_SIZES = [16, 18, 20, 22] as const;
const LINE_HEIGHTS = [1.55, 1.68, 1.85] as const;
const MEASURES = [600, 660, 740] as const;

function subscribeReducedMotion(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
  mql.addEventListener('change', callback);
  return () => mql.removeEventListener('change', callback);
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function buildBaseMochiState(now: number): MochiState {
  return {
    id: 'singleton',
    energy: 88,
    boredom: 18,
    affection: 76,
    lastTickAt: now,
    lastFedAt: null,
    posXRatio: 0.55,
    activityLevel: 'normal',
    stayHere: false,
    sfxEnabled: false,
    proactiveNudgesEnabled: true,
    showAmbientGreetings: true,
    readerPrefs: { ...DEFAULT_READER_PREFS },
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

function SegmentedRow<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-2.5">
      <span className="text-[13.5px] font-medium text-[var(--ink-primary)]">
        {label}
      </span>

      <div className="flex items-center gap-1 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5">
        {options.map((option) => {
          const active = value === option.id;
          return (
            <button
              key={String(option.id)}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(option.id)}
              className={`tnum h-6 cursor-pointer rounded-[5px] px-2.5 text-[12px] font-medium transition-colors duration-150 active:scale-[0.97] ${
                active
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ReaderDefaultsCard() {
  const mochi = useLiveQuery(() => db.mochiState.get('singleton'), [], undefined);
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    () => false,
  );

  const prefs: ReaderPrefs = {
    ...DEFAULT_READER_PREFS,
    ...(mochi?.readerPrefs ?? {}),
  };

  const updatePrefs = (patch: Partial<ReaderPrefs>) => {
    void mutateLocal('mochiState', 'singleton', (prev, now) => {
      const base = prev ?? buildBaseMochiState(now);
      return {
        ...base,
        readerPrefs: {
          ...DEFAULT_READER_PREFS,
          ...base.readerPrefs,
          ...patch,
        },
        updatedAt: now,
      };
    });
  };

  return (
    <section
      id="reading"
      className="space-y-3 rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-6 py-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
          READER &amp; EDITOR DEFAULTS
        </h2>

        <span
          className={`rounded-[4px] px-2 py-0.5 font-mono text-[11px] ${
            reducedMotion
              ? 'bg-[var(--state-warn-bg)] text-[var(--state-warn)]'
              : 'bg-[var(--bg-inset)] text-[var(--ink-muted)]'
          }`}
        >
          {reducedMotion ? 'Reduced motion: Active' : 'Reduced motion: Off'}
        </span>
      </div>

      <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
        <SegmentedRow
          label="Reader surface"
          value={prefs.surface}
          options={[
            { id: 'night', label: 'Night' },
            { id: 'sepia', label: 'Sepia' },
          ]}
          onChange={(surface) => updatePrefs({ surface })}
        />

        <SegmentedRow
          label="Reader font"
          value={prefs.fontFamily}
          options={[
            { id: 'literata', label: 'Literata' },
            { id: 'sans', label: 'Source Sans 3' },
          ]}
          onChange={(fontFamily) => updatePrefs({ fontFamily })}
        />

        <SegmentedRow
          label="Font size"
          value={prefs.fontSize}
          options={FONT_SIZES.map((size) => ({ id: size, label: `${size}px` }))}
          onChange={(fontSize) => updatePrefs({ fontSize })}
        />

        <SegmentedRow
          label="Line height"
          value={prefs.lineHeight}
          options={LINE_HEIGHTS.map((lh) => ({ id: lh, label: String(lh) }))}
          onChange={(lineHeight) => updatePrefs({ lineHeight })}
        />

        <SegmentedRow
          label="Column measure"
          value={prefs.measure}
          options={MEASURES.map((m) => ({ id: m, label: `${m}px` }))}
          onChange={(measure) => updatePrefs({ measure })}
        />

        <SegmentedRow
          label="Notes default mode"
          value={prefs.notesDefaultMode}
          options={[
            { id: 'write', label: 'Write' },
            { id: 'source', label: 'Source' },
          ]}
          onChange={(notesDefaultMode) => updatePrefs({ notesDefaultMode })}
        />
      </div>
    </section>
  );
}
