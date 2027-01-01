'use client';

import {
  CheckSquare,
  ChevronLeft,
  FileText,
  PenLine,
  Plus,
  Upload,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { SORT_ORDER_GAP } from '@/components/desk/pin-utils';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import { GlideHighlightList } from '@/components/ui/GlideHighlightList';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { useToast } from '@/lib/hooks/use-toast';

export interface QuickCapturePopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type CaptureMode = 'menu' | 'note' | 'task';

export function QuickCapturePopover({
  open,
  onOpenChange,
}: QuickCapturePopoverProps) {
  if (!open) return null;
  return <QuickCaptureMenu onOpenChange={onOpenChange} />;
}

function QuickCaptureMenu({
  onOpenChange,
}: {
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { openImporter } = useWorkspaceOverlays();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<CaptureMode>('menu');
  const [title, setTitle] = useState('');

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onOpenChange(false);
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        onOpenChange(false);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [onOpenChange]);

  useEffect(() => {
    if (mode === 'note' || mode === 'task') {
      const frame = requestAnimationFrame(() => inputRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
  }, [mode]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;

    if (mode === 'note') {
      const id = crypto.randomUUID();
      await mutateLocal('notes', id, (_prev, now) => ({
        id,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        title: trimmed,
        kind: 'scratch',
        contentMarkdown: '',
        previousTidyBackup: null,
        tags: [],
        isPinned: false,
        wordCount: 0,
        lastBrainstormPrompt: null,
        lastBrainstormAt: null,
      }));
      toast({
        message: `Created note "${trimmed}".`,
        actionLabel: 'Open note',
        actionHref: `/notes/${id}`,
        durationMs: 4500,
      });
      onOpenChange(false);
      return;
    }

    if (mode === 'task') {
      const existingTodo = await db.tasks
        .filter((task) => task.deletedAt === null && task.columnId === 'todo')
        .toArray();
      const maxSort = existingTodo.reduce(
        (max, item) => Math.max(max, item.sortOrder),
        0,
      );
      const id = crypto.randomUUID();
      await mutateLocal('tasks', id, (_prev, now) => ({
        id,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        title: trimmed,
        description: null,
        columnId: 'todo',
        sortOrder: maxSort + SORT_ORDER_GAP,
        priority: 'medium',
        tags: [],
        dueAt: null,
        isAllDay: true,
        syncToCalendar: false,
        gcalEventId: null,
        gcalSyncStatus: 'none',
        gcalLastError: null,
        completedAt: null,
      }));
      toast({
        message: `Added task "${trimmed}".`,
        actionLabel: 'Open board',
        actionHref: `/board?focus=${id}`,
        durationMs: 4500,
      });
      onOpenChange(false);
    }
  };

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Quick capture"
      className="popover fixed right-[88px] bottom-[58px] z-[var(--z-popover)] w-[240px] origin-bottom-right rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-1.5 shadow-[0_14px_34px_rgba(0,0,0,0.72)] backdrop-blur-[16px] sm:right-[96px]"
    >
      {mode === 'menu' ? (
        <GlideHighlightList glideRadius="6px" className="flex flex-col gap-0.5">
          <button
            type="button"
            data-glide-item
            onClick={() => {
              onOpenChange(false);
              router.push('/?pin=1');
            }}
            className="relative z-[1] flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-[6px] px-2.5 text-left text-[13px] font-medium text-[var(--ink-primary)] transition-colors duration-150 active:scale-[0.98]"
          >
            <Plus size={14} strokeWidth={1.75} className="text-[var(--ink-secondary)]" aria-hidden="true" />
            <span>Pin website</span>
          </button>

          <button
            type="button"
            data-glide-item
            onClick={() => {
              setTitle('');
              setMode('note');
            }}
            className="relative z-[1] flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-[6px] px-2.5 text-left text-[13px] font-medium text-[var(--ink-primary)] transition-colors duration-150 active:scale-[0.98]"
          >
            <FileText size={14} strokeWidth={1.75} className="text-[var(--ink-secondary)]" aria-hidden="true" />
            <span>New note</span>
          </button>

          <button
            type="button"
            data-glide-item
            onClick={() => {
              setTitle('');
              setMode('task');
            }}
            className="relative z-[1] flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-[6px] px-2.5 text-left text-[13px] font-medium text-[var(--ink-primary)] transition-colors duration-150 active:scale-[0.98]"
          >
            <CheckSquare size={14} strokeWidth={1.75} className="text-[var(--ink-secondary)]" aria-hidden="true" />
            <span>New task</span>
          </button>

          <button
            type="button"
            data-glide-item
            onClick={() => {
              onOpenChange(false);
              openImporter({ tab: 'file' });
            }}
            className="relative z-[1] flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-[6px] px-2.5 text-left text-[13px] font-medium text-[var(--ink-primary)] transition-colors duration-150 active:scale-[0.98]"
          >
            <Upload size={14} strokeWidth={1.75} className="text-[var(--ink-secondary)]" aria-hidden="true" />
            <span>Import file</span>
          </button>

          <button
            type="button"
            data-glide-item
            onClick={() => {
              onOpenChange(false);
              router.push('/library/studio');
            }}
            className="relative z-[1] flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-[6px] px-2.5 text-left text-[13px] font-medium text-[var(--ink-primary)] transition-colors duration-150 active:scale-[0.98]"
          >
            <PenLine size={14} strokeWidth={1.75} className="text-[var(--ink-secondary)]" aria-hidden="true" />
            <span>Fic idea studio</span>
          </button>
        </GlideHighlightList>
      ) : (
        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-2 p-1">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMode('menu')}
              aria-label="Back to capture options"
              className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--ink-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
            >
              <ChevronLeft size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <span className="text-[12px] font-semibold text-[var(--ink-primary)]">
              {mode === 'note' ? 'New note' : 'New task'}
            </span>
          </div>

          <input
            ref={inputRef}
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={mode === 'note' ? 'Note title' : 'Task title'}
            className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none"
          />

          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="h-7 cursor-pointer rounded-[6px] px-2 text-[12px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!title.trim()}
              className="h-7 cursor-pointer rounded-[6px] bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] disabled:cursor-default disabled:opacity-45"
            >
              {mode === 'note' ? 'Create' : 'Add'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
