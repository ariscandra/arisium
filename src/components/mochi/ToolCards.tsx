'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { DeepPartial } from 'ai';
import {
  ArrowRight,
  ArrowUpRight,
  Calendar,
  Check,
  Copy,
  FileDiff,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  buildDueTimestamp,
  syncTaskWithCalendar,
  toLocalDateInputValue,
  toLocalTimeInputValue,
} from '@/components/board/board-utils';
import {
  SORT_ORDER_GAP,
  copyTextToClipboard,
} from '@/components/desk/pin-utils';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { useToast } from '@/lib/hooks/use-toast';
import { MOCHI_UI_COPY } from '@/lib/mochi/app-manifest';
import {
  CLAUDE_NEW_URL,
  formatAntigravityPrompt,
} from '@/lib/mochi/brainstorm';
import { workspaceBus } from '@/lib/mochi/events';
import { cleanAiMarkdownOutput, cleanPlainText } from '@/lib/text/clean-markdown';
import {
  deskHelperRouteSchema,
  type CraftBrainstormPromptInput,
  type CraftBrainstormPromptOutput,
  type DeskHelperInput,
  type DeskHelperOutput,
  type OfferCalendarTaskInput,
  type OfferCalendarTaskOutput,
  type TidyNoteInput,
  type TidyNoteOutput,
} from '@/lib/mochi/tools';
import type { Task, TaskColumnId } from '@/lib/types';

type ToolPartState =
  | 'input-streaming'
  | 'input-available'
  | 'approval-requested'
  | 'approval-responded'
  | 'output-available'
  | 'output-error'
  | 'output-denied';

export interface ActiveNoteMeta {
  id: string;
  title: string;
  kind: string;
  tags: string[];
}

const GOAL_BADGE_LABELS: Record<CraftBrainstormPromptInput['goal'], string> = {
  deep_dive: 'Deep dive',
  socratic_quiz: 'Socratic quiz',
  architecture_critique: 'Critique',
  connect_concepts: 'Connect concepts',
  custom: 'Custom',
};

export interface TidyNoteToolCardProps {
  state: ToolPartState;
  input?: DeepPartial<TidyNoteInput>;
  output?: TidyNoteOutput;
  onResult: (output: TidyNoteOutput) => void;
}

export function TidyNoteToolCard({
  state,
  input,
  output,
  onResult,
}: TidyNoteToolCardProps) {
  const { toast } = useToast();
  const isStreaming = state === 'input-streaming';
  const isSettled = state === 'output-available' || Boolean(output);

  const summary = Array.isArray(input?.changeSummary)
    ? input.changeSummary
        .filter((item): item is string => typeof item === 'string')
        .map((item) => cleanPlainText(item))
        .filter(Boolean)
    : [];

  const handlePreview = () => {
    if (
      !input?.targetType ||
      !input?.targetId ||
      !input?.proposedMarkdown ||
      summary.length === 0
    ) {
      return;
    }

    workspaceBus.emit('mochi:tidy-preview', {
      targetType: input.targetType,
      targetId: input.targetId,
      proposedMarkdown: cleanAiMarkdownOutput(input.proposedMarkdown),
      changeSummary: summary,
      mode: input.mode,
    });
    onResult({ status: 'preview_opened' });
    toast({
      message: 'Diff preview opened in editor.',
      tone: 'default',
    });
  };

  const handleDismiss = () => {
    onResult({ status: 'dismissed' });
  };

  return (
    <div className="mt-2 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-inset)] p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--ink-primary)]">
          <FileDiff
            size={14}
            strokeWidth={1.75}
            className="text-[var(--accent-lamp)]"
            aria-hidden="true"
          />
          <span>Markdown tidy preview</span>
        </div>
        {isSettled && output ? (
          <span className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
            {output.status === 'preview_opened' ? (
              <>
                <Check
                  size={11}
                  strokeWidth={2}
                  className="text-[var(--state-success)]"
                  aria-hidden="true"
                />
                <span>{MOCHI_UI_COPY.toolLabels.previewSent}</span>
              </>
            ) : (
              <span>{MOCHI_UI_COPY.toolLabels.dismissed}</span>
            )}
          </span>
        ) : null}
      </div>

      {isStreaming ? (
        <p className="mt-2 text-[12px] text-[var(--ink-muted)]">
          Preparing Markdown tidy preview.
        </p>
      ) : summary.length > 0 ? (
        <ul className="mt-2 space-y-1 text-[12.5px] leading-[1.4] text-[var(--ink-secondary)]">
          {summary.map((line, index) => (
            <li key={`${index}-${line.slice(0, 24)}`} className="flex gap-1.5">
              <span
                className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-[var(--accent-lamp)]"
                aria-hidden="true"
              />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {!isStreaming && !isSettled ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handlePreview}
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold text-[var(--ink-on-lamp)] transition-[background-color,transform] duration-[120ms] hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
          >
            <span>{MOCHI_UI_COPY.toolLabels.previewDiff}</span>
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            className="inline-flex h-7 items-center rounded-[6px] border border-[var(--border-subtle)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-[120ms] hover:border-[var(--border-default)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
          >
            <span>{MOCHI_UI_COPY.toolLabels.dismiss}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export interface OfferCalendarTaskCardProps {
  toolCallId: string;
  state: ToolPartState;
  input?: DeepPartial<OfferCalendarTaskInput>;
  output?: OfferCalendarTaskOutput;
  onResult: (output: OfferCalendarTaskOutput) => void;
}

export function OfferCalendarTaskCard(props: OfferCalendarTaskCardProps) {
  if (props.state === 'input-streaming') {
    return (
      <div className="mt-2 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-inset)] p-3">
        <p className="text-[12px] text-[var(--ink-muted)]">
          Drafting task card.
        </p>
      </div>
    );
  }
  return <OfferCalendarTaskCardReady key={props.toolCallId} {...props} />;
}

function OfferCalendarTaskCardReady({
  state,
  input,
  output,
  onResult,
}: OfferCalendarTaskCardProps) {
  const router = useRouter();
  const { toast } = useToast();
  const isSettled = state === 'output-available' || Boolean(output);

  const initialDueMs = input?.dueAtIso ? Date.parse(input.dueAtIso) : Number.NaN;
  const hasValidInitialDue = !Number.isNaN(initialDueMs);

  const [title, setTitle] = useState(() => cleanPlainText(input?.title ?? ''));
  const [dueDate, setDueDate] = useState(() =>
    hasValidInitialDue ? toLocalDateInputValue(initialDueMs) : '',
  );
  const [dueTime, setDueTime] = useState(() =>
    hasValidInitialDue ? toLocalTimeInputValue(initialDueMs) : '09:00',
  );
  const [isAllDay, setIsAllDay] = useState(() => input?.isAllDay ?? true);
  const [columnId, setColumnId] = useState<'todo' | 'in_progress'>(
    () => input?.columnId ?? 'todo',
  );
  const [syncToCalendar, setSyncToCalendar] = useState(
    () => input?.syncToCalendar ?? true,
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleConfirm = async () => {
    const cleanTitle = cleanPlainText(title);
    if (!cleanTitle) {
      setValidationError('Enter a task title.');
      return;
    }

    setSubmitting(true);
    setValidationError(null);

    try {
      const colTasks = await db.tasks
        .where('[columnId+sortOrder]')
        .between([columnId, -Infinity], [columnId, Infinity])
        .filter((task) => task.deletedAt === null)
        .toArray();
      const maxSort = colTasks.reduce(
        (acc, task) => Math.max(acc, task.sortOrder),
        0,
      );

      const dueAt = dueDate
        ? buildDueTimestamp(dueDate, isAllDay, dueTime)
        : null;
      const willSync = Boolean(syncToCalendar && dueAt !== null);
      const taskId = crypto.randomUUID();
      const cleanTags = Array.isArray(input?.tags)
        ? input.tags
            .filter((tag): tag is string => typeof tag === 'string')
            .map((tag) => cleanPlainText(tag).slice(0, 32))
            .filter(Boolean)
            .slice(0, 5)
        : [];
      const cleanDescription = input?.description
        ? cleanPlainText(input.description).slice(0, 5000) || null
        : null;

      const savedTask = await mutateLocal(
        'tasks',
        taskId,
        (_prev, now): Task => ({
          id: taskId,
          title: cleanTitle.slice(0, 300),
          description: cleanDescription,
          columnId: columnId as TaskColumnId,
          sortOrder: maxSort + SORT_ORDER_GAP,
          priority: input?.priority ?? 'medium',
          tags: cleanTags,
          dueAt,
          isAllDay,
          syncToCalendar: willSync,
          gcalEventId: null,
          gcalSyncStatus: willSync ? 'pending' : 'none',
          gcalLastError: null,
          completedAt: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }),
      );

      workspaceBus.emit('task:created', {
        taskId: savedTask.id,
        title: savedTask.title,
      });

      onResult({
        status: 'created',
        taskId: savedTask.id,
        syncedToCalendar: willSync,
      });

      toast({
        message: `Added "${savedTask.title}".`,
        tone: 'default',
        actionLabel: 'Open board',
        actionHref: `/board?focus=${encodeURIComponent(savedTask.id)}`,
      });

      if (willSync) {
        void syncTaskWithCalendar(savedTask, 'upsert').then((result) => {
          if (!result.ok && result.status === 'reconnect_needed') {
            workspaceBus.emit('calendar:reconnect_needed', {
              needsReconnect: true,
            });
            toast({
              message:
                'Google Calendar session expired. Task saved locally.',
              tone: 'warn',
              actionLabel: 'Open board',
              actionHref: '/board',
            });
          } else if (!result.ok) {
            toast({
              message:
                'Could not reach Google Calendar. Saved locally; retry when online.',
              tone: 'warn',
            });
          }
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (isSettled && output) {
    const created = output.status === 'created';
    return (
      <div className="mt-2 flex items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-[var(--ink-secondary)]">
          {created ? (
            <Check
              size={14}
              strokeWidth={2}
              className="shrink-0 text-[var(--state-success)]"
              aria-hidden="true"
            />
          ) : (
            <Calendar
              size={13}
              strokeWidth={1.75}
              className="shrink-0 text-[var(--ink-muted)]"
              aria-hidden="true"
            />
          )}
          <span className="truncate">
            {created
              ? output.syncedToCalendar
                ? MOCHI_UI_COPY.toolLabels.addedToBoardAndCalendar
                : MOCHI_UI_COPY.toolLabels.addedToBoard
              : MOCHI_UI_COPY.toolLabels.dismissed}
          </span>
        </div>
        {created && output.taskId ? (
          <button
            type="button"
            onClick={() =>
              router.push(`/board?focus=${encodeURIComponent(output.taskId!)}`)
            }
            className="shrink-0 text-[12px] font-medium text-[var(--accent-lamp)] transition-colors duration-[120ms] hover:text-[var(--accent-lamp-hover)]"
          >
            Open board
          </button>
        ) : null}
      </div>
    );
  }

  const willSyncCalendar = Boolean(syncToCalendar && dueDate);

  return (
    <div className="mt-2 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-inset)] p-3">
      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink-primary)]">
        <Calendar
          size={13}
          strokeWidth={1.75}
          className="text-[var(--accent-lamp)]"
          aria-hidden="true"
        />
        <span>Task proposal</span>
      </div>

      <div className="mt-2.5 space-y-2">
        <div>
          <label className="sr-only" htmlFor="mochi-task-title">
            Task title
          </label>
          <input
            id="mochi-task-title"
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (validationError) setValidationError(null);
            }}
            placeholder="Task title"
            className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none"
          />
          {validationError ? (
            <p className="mt-1 text-[11.5px] text-[var(--state-danger)]">
              {validationError}
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--ink-muted)]">
              Due date
            </label>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="tnum h-7 w-full rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-mono text-[11.5px] text-[var(--ink-primary)] focus:border-[var(--border-focus)] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--ink-muted)]">
              Column
            </label>
            <select
              value={columnId}
              onChange={(e) =>
                setColumnId(e.target.value as 'todo' | 'in_progress')
              }
              className="h-7 w-full rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[12px] text-[var(--ink-primary)] focus:border-[var(--border-focus)] focus:outline-none"
            >
              <option value="todo" className="bg-[var(--bg-elevated)]">
                To do
              </option>
              <option value="in_progress" className="bg-[var(--bg-elevated)]">
                In progress
              </option>
            </select>
          </div>
        </div>

        {dueDate ? (
          <div className="flex flex-wrap items-center gap-3 pt-0.5">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-[var(--ink-secondary)]">
              <input
                type="checkbox"
                checked={isAllDay}
                onChange={(e) => setIsAllDay(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-[var(--border-default)] accent-[var(--accent-lamp)]"
              />
              <span>All day</span>
            </label>

            {!isAllDay ? (
              <input
                type="time"
                aria-label="Due time"
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="tnum h-7 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-mono text-[11.5px] text-[var(--ink-primary)] focus:border-[var(--border-focus)] focus:outline-none"
              />
            ) : null}
          </div>
        ) : null}

        <label className="inline-flex cursor-pointer items-center gap-1.5 pt-0.5 text-[12px] text-[var(--ink-secondary)]">
          <input
            type="checkbox"
            checked={syncToCalendar}
            onChange={(e) => setSyncToCalendar(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-[var(--border-default)] accent-[var(--accent-lamp)]"
          />
          <span>{MOCHI_UI_COPY.toolLabels.pushToCalendar}</span>
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleConfirm()}
          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold text-[var(--ink-on-lamp)] transition-[background-color,transform] duration-[120ms] hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97] disabled:opacity-60"
        >
          <span>
            {willSyncCalendar
              ? MOCHI_UI_COPY.toolLabels.addToBoardAndCalendar
              : MOCHI_UI_COPY.toolLabels.addToBoard}
          </span>
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => onResult({ status: 'dismissed' })}
          className="inline-flex h-7 items-center rounded-[6px] border border-[var(--border-subtle)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-[120ms] hover:border-[var(--border-default)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
        >
          <span>{MOCHI_UI_COPY.toolLabels.dismiss}</span>
        </button>
      </div>
    </div>
  );
}

export interface BrainstormPromptToolCardProps {
  state: ToolPartState;
  input?: DeepPartial<CraftBrainstormPromptInput>;
  output?: CraftBrainstormPromptOutput;
  activeNoteMeta?: ActiveNoteMeta | null;
  onResult?: (output: CraftBrainstormPromptOutput) => void;
}

export function BrainstormPromptToolCard({
  state,
  input,
  output,
  activeNoteMeta,
  onResult,
}: BrainstormPromptToolCardProps) {
  const { toast } = useToast();
  const isStreaming = state === 'input-streaming';
  const [editedPrompt, setEditedPrompt] = useState<string | null>(null);

  const cleanedInitialPrompt = input?.readyToPastePrompt
    ? cleanAiMarkdownOutput(input.readyToPastePrompt)
    : '';
  const promptText = editedPrompt ?? cleanedInitialPrompt;
  const cleanedPromptTitle = input?.promptTitle
    ? cleanPlainText(input.promptTitle)
    : '';
  const cleanedTopic = input?.topic ? cleanPlainText(input.topic) : '';
  const followUps = Array.isArray(input?.suggestedFollowUps)
    ? input.suggestedFollowUps
        .filter((item): item is string => typeof item === 'string')
        .map((item) => cleanPlainText(item))
        .filter((item) => item.length > 0)
    : [];
  const goalLabel = input?.goal ? GOAL_BADGE_LABELS[input.goal] : 'Deep dive';

  const savePromptToOpenNote = async (text: string) => {
    if (!activeNoteMeta?.id) return;
    await mutateLocal('notes', activeNoteMeta.id, (prev, now) => {
      if (!prev) {
        throw new Error('Note missing');
      }
      return {
        ...prev,
        lastBrainstormPrompt: text.slice(0, 50_000),
        lastBrainstormAt: now,
        updatedAt: now,
      };
    }).catch(() => {
      // Non-fatal if user navigated away before clicking copy
    });
  };

  const reportOnce = (nextOutput: CraftBrainstormPromptOutput) => {
    if (state !== 'output-available' && !output && onResult) {
      onResult(nextOutput);
    }
  };

  const handleCopyPrompt = async () => {
    if (!promptText.trim()) return;
    const ok = await copyTextToClipboard(promptText);
    await savePromptToOpenNote(promptText);
    reportOnce({ status: 'copied' });
    toast({
      message: ok
        ? 'Prompt copied with note context.'
        : 'Could not access clipboard. Select and copy manually.',
      tone: ok ? 'default' : 'warn',
    });
  };

  const handleOpenClaude = async () => {
    if (!promptText.trim()) return;
    const ok = await copyTextToClipboard(promptText);
    await savePromptToOpenNote(promptText);
    window.open(CLAUDE_NEW_URL, '_blank', 'noopener,noreferrer');
    reportOnce({ status: 'opened_claude' });
    toast({
      message: ok
        ? 'Prompt copied. Press Ctrl+V in Claude.'
        : 'Opened Claude. Copy the prompt manually if clipboard was blocked.',
      tone: ok ? 'default' : 'warn',
    });
  };

  const handleCopyAntigravity = async () => {
    if (!promptText.trim()) return;
    const wrapped = formatAntigravityPrompt(promptText, {
      title: activeNoteMeta?.title ?? (cleanedTopic || undefined),
      kind: activeNoteMeta?.kind,
      tags: activeNoteMeta?.tags,
    });
    const ok = await copyTextToClipboard(wrapped);
    await savePromptToOpenNote(promptText);
    reportOnce({ status: 'copied_antigravity' });
    toast({
      message: ok
        ? 'Prompt copied for Antigravity.'
        : 'Could not access clipboard. Select and copy manually.',
      tone: ok ? 'default' : 'warn',
    });
  };

  const appendFollowUp = (question: string) => {
    const next = `${promptText.trimEnd()}\n- ${question}`;
    setEditedPrompt(next);
  };

  return (
    <div className="mt-2 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-inset)] p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--ink-primary)]">
            <Sparkles
              size={13}
              strokeWidth={1.75}
              className="shrink-0 text-[var(--accent-lamp)]"
              aria-hidden="true"
            />
            <span className="truncate">
              {cleanedPromptTitle || 'Brainstorm prompt'}
            </span>
          </div>
          {cleanedTopic ? (
            <p className="mt-0.5 truncate text-[11.5px] text-[var(--ink-muted)]">
              {cleanedTopic}
            </p>
          ) : null}
        </div>
        <span className="shrink-0 rounded-[4px] bg-[var(--accent-collar)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-primary)]">
          {goalLabel}
        </span>
      </div>

      {isStreaming ? (
        <p className="mt-2 text-[12px] text-[var(--ink-muted)]">
          Drafting brainstorm prompt.
        </p>
      ) : (
        <>
          <textarea
            data-lenis-prevent
            aria-label="Editable brainstorm prompt"
            value={promptText}
            onChange={(e) => setEditedPrompt(e.target.value)}
            className="mt-2.5 h-[132px] max-h-[200px] w-full resize-y rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 font-mono text-[12px] leading-[1.5] text-[var(--ink-primary)] [tab-size:2] focus:border-[var(--border-focus)] focus:outline-none"
          />

          {followUps.length > 0 ? (
            <div className="mt-2 space-y-1">
              <p className="text-[11px] font-medium text-[var(--ink-muted)]">
                Follow-up questions
              </p>
              <div className="flex flex-wrap gap-1">
                {followUps.map((question, idx) => (
                  <button
                    key={`${idx}-${question.slice(0, 20)}`}
                    type="button"
                    onClick={() => appendFollowUp(question)}
                    title="Append question to prompt"
                    className="rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-left text-[11.5px] text-[var(--ink-secondary)] transition-colors duration-[120ms] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)]"
                  >
                    + {question}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyPrompt()}
              className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold text-[var(--ink-on-lamp)] transition-[background-color,transform] duration-[120ms] hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
            >
              <Copy size={12} strokeWidth={2} aria-hidden="true" />
              <span>{MOCHI_UI_COPY.toolLabels.copyPrompt}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleOpenClaude()}
              className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] transition-colors duration-[120ms] hover:border-[var(--border-warm)] active:scale-[0.97]"
            >
              <span>{MOCHI_UI_COPY.toolLabels.openInClaude}</span>
              <ArrowUpRight size={12} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void handleCopyAntigravity()}
              className="inline-flex h-7 items-center rounded-[6px] border border-[var(--border-subtle)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-[120ms] hover:border-[var(--border-default)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
            >
              <span>{MOCHI_UI_COPY.toolLabels.copyForAntigravity}</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export interface DeskHelperChipProps {
  state: ToolPartState;
  input?: DeepPartial<DeskHelperInput>;
  output?: DeskHelperOutput;
  onResult?: (output: DeskHelperOutput) => void;
}

export function DeskHelperChip({
  state,
  input,
  output,
  onResult,
}: DeskHelperChipProps) {
  const router = useRouter();
  const { openCommandPalette, openImporter } = useWorkspaceOverlays();

  if (state === 'input-streaming' || !input?.action || !input?.label) {
    return null;
  }

  const handleClick = () => {
    if (input.action === 'navigate') {
      const parsedRoute = deskHelperRouteSchema.safeParse(input.route);
      if (!parsedRoute.success) return;
      router.push(parsedRoute.data);
    } else if (input.action === 'open_importer') {
      openImporter({ tab: 'file' });
    } else if (input.action === 'open_command_palette') {
      openCommandPalette();
    }

    if (state !== 'output-available' && !output && onResult) {
      onResult({ status: 'executed' });
    }
  };

  const Icon =
    input.action === 'open_importer'
      ? Upload
      : input.action === 'open_command_palette'
        ? Search
        : ArrowRight;

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] transition-[background-color,border-color,transform] duration-[120ms] hover:border-[var(--border-warm)] hover:bg-[var(--bg-surface)] active:scale-[0.97]"
      >
        <span>{cleanPlainText(input.label)}</span>
        <Icon
          size={13}
          strokeWidth={1.75}
          className="text-[var(--accent-lamp)]"
          aria-hidden="true"
        />
      </button>
    </div>
  );
}
