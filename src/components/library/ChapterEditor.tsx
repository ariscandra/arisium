'use client';

import { useState } from 'react';
import { TiptapMarkdownEditor } from '@/components/notes/TiptapMarkdownEditor';
import { countWords, formatWordCount } from '@/lib/import/sanitize';

export interface ChapterEditorProps {
  title: string;
  content: string;
  onChangeTitle: (next: string) => void;
  onChangeContent: (next: string) => void;
  measure: number;
}

/**
 * On-demand Tiptap v3 Markdown editor mounted strictly while `Edit chapter` is active.
 * Keeps `/library/[id]` fast read-only by default for large EPUBs.
 */
export function ChapterEditor({
  title,
  content,
  onChangeTitle,
  onChangeContent,
  measure,
}: ChapterEditorProps) {
  const [mode, setMode] = useState<'write' | 'source'>('write');

  return (
    <div
      style={{ maxWidth: `${measure + 96}px` }}
      className="mx-auto w-full overflow-hidden rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-desk)] px-4 py-2">
        <div
          role="tablist"
          aria-label="Chapter editor mode"
          className="inline-flex h-7 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5 text-[11.5px] font-medium"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'write'}
            onClick={() => setMode('write')}
            className={`rounded px-2.5 py-0.5 transition-colors duration-100 ${
              mode === 'write'
                ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
            }`}
          >
            Write
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'source'}
            onClick={() => setMode('source')}
            className={`rounded px-2.5 py-0.5 transition-colors duration-100 ${
              mode === 'source'
                ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
            }`}
          >
            Source
          </button>
        </div>

        <span className="tnum font-mono text-[11px] text-[var(--ink-muted)]">
          {formatWordCount(countWords(content))}
        </span>
      </div>

      <div
        style={{ maxWidth: `${measure}px` }}
        className="mx-auto border-b border-[var(--border-subtle)] px-5 py-3"
      >
        <input
          type="text"
          value={title}
          onChange={(e) => onChangeTitle(e.target.value)}
          placeholder="Chapter title"
          aria-label="Chapter title"
          className="w-full bg-transparent font-serif text-[22px] font-medium text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none"
        />
      </div>

      <TiptapMarkdownEditor
        value={content}
        onChange={onChangeContent}
        mode={mode}
        measurePx={measure}
        placeholder="Write or paste Markdown"
        showToolbar={mode === 'write'}
      />
    </div>
  );
}
