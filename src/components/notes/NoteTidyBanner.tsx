'use client';

import { useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';

export interface NoteTidyBannerProps {
  originalMarkdown: string;
  streamedText: string;
  streaming: boolean;
  error: string | null;
  hasBackup: boolean;
  onStop: () => void;
  onAccept: () => void;
  onKeepOriginal: () => void;
  onRestoreBackup: () => void;
}

interface DiffLine {
  kind: 'same' | 'add' | 'remove';
  text: string;
}

function computeLineDiff(original: string, next: string): DiffLine[] {
  const a = original.split('\n');
  const b = next.split('\n');

  // Guard LCS table memory on very large notes.
  if (a.length * b.length > 40_000) {
    const out: DiffLine[] = [];
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i += 1) {
      const left = a[i];
      const right = b[i];
      if (left === right && left !== undefined) {
        out.push({ kind: 'same', text: left });
      } else {
        if (left !== undefined) out.push({ kind: 'remove', text: left });
        if (right !== undefined) out.push({ kind: 'add', text: right });
      }
    }
    return out;
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from(
    { length: m + 1 },
    () => new Uint16Array(n + 1),
  );

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push({ kind: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ kind: 'remove', text: a[i] });
      i += 1;
    } else {
      result.push({ kind: 'add', text: b[j] });
      j += 1;
    }
  }
  while (i < m) {
    result.push({ kind: 'remove', text: a[i] });
    i += 1;
  }
  while (j < n) {
    result.push({ kind: 'add', text: b[j] });
    j += 1;
  }
  return result;
}

export function NoteTidyBanner({
  originalMarkdown,
  streamedText,
  streaming,
  error,
  hasBackup,
  onStop,
  onAccept,
  onKeepOriginal,
  onRestoreBackup,
}: NoteTidyBannerProps) {
  const [view, setView] = useState<'split' | 'inline'>('split');

  const diffLines = useMemo(
    () =>
      view === 'inline' && streamedText
        ? computeLineDiff(originalMarkdown, streamedText)
        : [],
    [view, originalMarkdown, streamedText],
  );

  const stats = useMemo(() => {
    if (!streamedText || error) return null;
    const lines = computeLineDiff(originalMarkdown, streamedText);
    let added = 0;
    let removed = 0;
    for (const line of lines) {
      if (line.kind === 'add') added += 1;
      if (line.kind === 'remove') removed += 1;
    }
    return { added, removed };
  }, [originalMarkdown, streamedText, error]);

  return (
    <section
      aria-label="Markdown tidy preview"
      className="w-full border-b border-[var(--border-warm)] bg-[var(--bg-elevated)]"
    >
      <div className="mx-auto max-w-[1120px] px-4 py-2.5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className={`text-[14px] text-[var(--accent-lamp)] ${
                streaming ? 'animate-pulse' : ''
              }`}
            >
              ✦
            </span>
            <span className="text-[13px] font-medium text-[var(--ink-primary)]">
              {error
                ? 'Could not tidy Markdown'
                : streaming
                  ? 'Tidying Markdown'
                  : 'Tidied preview ready'}
            </span>
            {stats && !streaming ? (
              <span className="tnum font-mono text-[11px] text-[var(--ink-muted)]">
                +{stats.added} · -{stats.removed} lines
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!error ? (
              <div className="inline-flex h-7 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-[2px]">
                <button
                  type="button"
                  onClick={() => setView('split')}
                  className={`rounded-[4px] px-2 text-[11.5px] font-medium transition-colors duration-[100ms] ${
                    view === 'split'
                      ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
                  }`}
                >
                  Split
                </button>
                <button
                  type="button"
                  onClick={() => setView('inline')}
                  className={`rounded-[4px] px-2 text-[11.5px] font-medium transition-colors duration-[100ms] ${
                    view === 'inline'
                      ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
                  }`}
                >
                  Inline
                </button>
              </div>
            ) : null}

            {hasBackup && !streaming ? (
              <button
                type="button"
                onClick={onRestoreBackup}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]"
              >
                <RotateCcw size={12} strokeWidth={1.75} aria-hidden="true" />
                <span>Restore pre-tidy backup</span>
              </button>
            ) : null}

            {streaming ? (
              <button
                type="button"
                onClick={onStop}
                className="h-7 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-desk)]"
              >
                Stop
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onKeepOriginal}
                  className="h-7 rounded-[6px] border border-[var(--border-default)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                >
                  Keep original
                </button>
                {!error && streamedText.trim() ? (
                  <button
                    type="button"
                    onClick={onAccept}
                    className="h-7 rounded-[6px] bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)]"
                  >
                    Accept tidied
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>

        {error ? (
          <p className="mt-2 rounded-[6px] bg-[var(--state-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--state-danger)]">
            {error}
          </p>
        ) : view === 'split' ? (
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="overflow-hidden rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)]">
              <div className="border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px] font-semibold tracking-[0.06em] text-[var(--ink-muted)] uppercase">
                Original
              </div>
              <pre
                data-lenis-prevent
                className="max-h-[260px] overflow-auto p-3 font-mono text-[12.5px] leading-[1.55] whitespace-pre-wrap text-[var(--ink-secondary)]"
              >
                {originalMarkdown || '(Empty note)'}
              </pre>
            </div>
            <div className="overflow-hidden rounded-[7px] border border-[var(--border-warm)] bg-[var(--bg-inset)]">
              <div className="border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px] font-semibold tracking-[0.06em] text-[var(--accent-lamp)] uppercase">
                Tidied
              </div>
              <pre
                data-lenis-prevent
                className="max-h-[260px] overflow-auto p-3 font-mono text-[12.5px] leading-[1.55] whitespace-pre-wrap text-[var(--ink-primary)]"
              >
                {streamedText || (streaming ? 'Waiting for tokens.' : '(Empty)')}
              </pre>
            </div>
          </div>
        ) : (
          <div
            data-lenis-prevent
            className="mt-3 max-h-[280px] overflow-auto rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] font-mono text-[12.5px] leading-[1.55]"
          >
            {streamedText ? (
              diffLines.map((line, idx) => (
                <div
                  key={`${idx}-${line.kind}`}
                  className={`flex gap-2 px-3 py-0.5 whitespace-pre-wrap ${
                    line.kind === 'add'
                      ? 'bg-[var(--state-success-bg)] text-[var(--state-success)]'
                      : line.kind === 'remove'
                        ? 'bg-[var(--state-danger-bg)] text-[var(--state-danger)]'
                        : 'text-[var(--ink-secondary)]'
                  }`}
                >
                  <span className="w-3 shrink-0 select-none opacity-75">
                    {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                  </span>
                  <span className="min-w-0 flex-1">{line.text || ' '}</span>
                </div>
              ))
            ) : (
              <p className="px-3 py-2 text-[var(--ink-muted)]">
                Waiting for tokens.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
