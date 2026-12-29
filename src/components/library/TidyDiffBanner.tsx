'use client';

import { useMemo } from 'react';
import { renderMarkdownToSafeHtml } from '@/lib/import/sanitize';

export interface TidyDiffBannerProps {
  streaming: boolean;
  streamedText: string;
  error: string | null;
  hasRawBackup: boolean;
  onStop: () => void;
  onAccept: () => void;
  onKeepOriginal: () => void;
  onRestoreRaw: () => void;
}

export function TidyDiffBanner({
  streaming,
  streamedText,
  error,
  hasRawBackup,
  onStop,
  onAccept,
  onKeepOriginal,
  onRestoreRaw,
}: TidyDiffBannerProps) {
  const previewHtml = useMemo(
    () => renderMarkdownToSafeHtml(streamedText),
    [streamedText],
  );

  return (
    <section
      aria-label="Markdown tidy preview"
      className="mx-auto mb-6 w-full max-w-[820px] rounded-[10px] border border-[var(--border-warm)] bg-[var(--bg-elevated)] shadow-[0_12px_30px_rgba(4,7,13,0.45)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-2.5">
        <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--ink-primary)]">
          <span
            className={`text-[var(--accent-lamp)] ${
              streaming ? 'animate-pulse' : ''
            }`}
            aria-hidden="true"
          >
            ✦
          </span>
          <span>
            {error
              ? 'Could not tidy Markdown'
              : streaming
                ? 'Tidying Markdown'
                : 'Tidied preview ready'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {hasRawBackup && !streaming ? (
            <button
              type="button"
              onClick={onRestoreRaw}
              className="h-7 rounded border border-[var(--border-subtle)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-100 hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]"
            >
              Restore raw import
            </button>
          ) : null}

          {streaming ? (
            <button
              type="button"
              onClick={onStop}
              className="h-7 rounded border border-[var(--border-default)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-surface)]"
            >
              Stop
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onKeepOriginal}
                className="h-7 rounded border border-[var(--border-default)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              >
                Keep original
              </button>
              {!error && streamedText.trim() ? (
                <button
                  type="button"
                  onClick={onAccept}
                  className="h-7 rounded bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)]"
                >
                  Accept tidied
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>

      {error ? (
        <p className="px-4 py-3 text-[13px] text-[var(--state-danger)]">{error}</p>
      ) : (
        <div
          data-lenis-prevent
          className="max-h-[320px] overflow-y-auto px-5 py-4"
        >
          {streamedText ? (
            <div
              className="font-serif text-[15px] leading-[1.65] text-[var(--ink-primary)] [&_h1]:mb-2 [&_h1]:text-[20px] [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-[17px] [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1.5 [&_h3]:text-[15.5px] [&_h3]:font-medium [&_p]:mb-3 [&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--border-warm)] [&_blockquote]:pl-3 [&_blockquote]:text-[var(--ink-secondary)] [&_hr]:my-4 [&_hr]:border-[var(--border-subtle)] [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:mb-3 [&_ol]:list-decimal [&_ol]:pl-5"
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
          ) : (
            <p className="font-mono text-[12px] text-[var(--ink-muted)]">
              Waiting for first token...
            </p>
          )}
        </div>
      )}
    </section>
  );
}
