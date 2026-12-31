'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Check, Copy, Sparkles, X } from 'lucide-react';
import { copyTextToClipboard } from '@/components/desk/pin-utils';
import {
  BRAINSTORM_GOALS,
  CLAUDE_NEW_URL,
  buildBrainstormPrompt,
  formatAntigravityPrompt,
  type BrainstormGoal,
  type BrainstormScope,
} from '@/lib/mochi/brainstorm';
import { useToast } from '@/lib/hooks/use-toast';
import { cleanAiMarkdownOutput } from '@/lib/text/clean-markdown';
import type { NoteKind } from '@/lib/types';

export interface BrainstormPopoverProps {
  open: boolean;
  onClose: () => void;
  title: string;
  kind: NoteKind;
  tags: string[];
  content: string;
  selection: string;
  onSavePrompt: (prompt: string) => Promise<void> | void;
}

export function BrainstormPopover(props: BrainstormPopoverProps) {
  if (!props.open) return null;
  const sessionKey = props.selection.trim().length > 0 ? 'selection' : 'full';
  return <BrainstormPopoverInner key={sessionKey} {...props} />;
}

function BrainstormPopoverInner({
  onClose,
  title,
  kind,
  tags,
  content,
  selection,
  onSavePrompt,
}: BrainstormPopoverProps) {
  const { toast } = useToast();
  const panelRef = useRef<HTMLDivElement>(null);
  const refineAbortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hasSelection = selection.trim().length > 0;
  const [goal, setGoal] = useState<BrainstormGoal>('deep_dive');
  const [customGoal, setCustomGoal] = useState('');
  const [scope, setScope] = useState<BrainstormScope>(
    hasSelection ? 'selection' : 'full',
  );
  const [isOnline, setIsOnline] = useState(
    () => (typeof navigator === 'undefined' ? true : navigator.onLine),
  );
  const [refining, setRefining] = useState(false);
  const [manualDraft, setManualDraft] = useState<string | null>(null);
  const [refineNote, setRefineNote] = useState<string | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<'prompt' | 'antigravity' | null>(
    null,
  );

  useEffect(() => {
    const syncOnline = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);
    return () => {
      window.removeEventListener('online', syncOnline);
      window.removeEventListener('offline', syncOnline);
      refineAbortRef.current?.abort();
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (
        panelRef.current &&
        event.target instanceof Node &&
        !panelRef.current.contains(event.target)
      ) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  const generatedPrompt = useMemo(
    () =>
      buildBrainstormPrompt({
        title,
        kind,
        tags,
        content,
        selection,
        scope: scope === 'selection' && hasSelection ? 'selection' : 'full',
        goal,
        customGoal,
      }),
    [title, kind, tags, content, selection, scope, hasSelection, goal, customGoal],
  );

  const activePrompt = manualDraft ?? generatedPrompt;

  const handleGoalChange = (nextGoal: BrainstormGoal) => {
    setGoal(nextGoal);
    setManualDraft(null);
    setRefineNote(null);
  };

  const handleScopeChange = (nextScope: BrainstormScope) => {
    setScope(nextScope);
    setManualDraft(null);
    setRefineNote(null);
  };

  const handleRefine = async () => {
    if (!isOnline || refining) return;
    refineAbortRef.current?.abort();
    const controller = new AbortController();
    refineAbortRef.current = controller;
    setRefining(true);
    setRefineNote(null);

    const sourcePrompt = activePrompt;

    try {
      const res = await fetch('/api/ai/tidy-markdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markdown: sourcePrompt, mode: 'default' }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        setRefineNote('Refine unavailable. Local prompt kept.');
        setRefining(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let accumulated = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        accumulated += decoder.decode(value, { stream: true });
        if (accumulated.trim()) {
          setManualDraft(cleanAiMarkdownOutput(accumulated));
        }
      }
      accumulated += decoder.decode();
      const cleaned = cleanAiMarkdownOutput(accumulated).trim();
      if (cleaned) {
        setManualDraft(cleaned);
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setRefineNote('Refine unavailable. Local prompt kept.');
      }
    } finally {
      setRefining(false);
    }
  };

  const triggerCopied = (target: 'prompt' | 'antigravity') => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    setCopiedTarget(target);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedTarget(null);
    }, 1500);
  };

  const handleCopyPrompt = async () => {
    const ok = await copyTextToClipboard(activePrompt);
    if (ok) triggerCopied('prompt');
    await onSavePrompt(activePrompt);
    toast({
      message: ok
        ? 'Prompt copied with note context.'
        : 'Could not access clipboard. Select and copy manually.',
      tone: ok ? 'default' : 'warn',
    });
  };

  const handleOpenClaude = async () => {
    // Always copy full prompt FIRST so nothing is lost to URL-length truncation.
    const ok = await copyTextToClipboard(activePrompt);
    await onSavePrompt(activePrompt);
    window.open(CLAUDE_NEW_URL, '_blank', 'noopener,noreferrer');
    toast({
      message: ok
        ? 'Prompt copied. Press Ctrl+V in Claude.'
        : 'Opened Claude. Copy the prompt manually if clipboard was blocked.',
      tone: ok ? 'default' : 'warn',
    });
  };

  const handleCopyAntigravity = async () => {
    const wrapped = formatAntigravityPrompt(activePrompt, {
      title,
      kind,
      tags,
    });
    const ok = await copyTextToClipboard(wrapped);
    if (ok) triggerCopied('antigravity');
    await onSavePrompt(activePrompt);
    toast({
      message: ok
        ? 'Prompt copied for Antigravity.'
        : 'Could not access clipboard. Select and copy manually.',
      tone: ok ? 'default' : 'warn',
    });
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Brainstorm prompt builder"
      style={{
        width: 'min(544px, calc(100vw - 32px))',
        transformOrigin: 'top right',
      }}
      className="popover fixed top-[48px] right-4 z-[var(--z-popover)] rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-4 shadow-[0_16px_40px_rgba(4,7,13,0.62)]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
            Brainstorm prompt
          </h2>
          <p className="truncate text-[12px] text-[var(--ink-muted)]">
            {title.trim() || 'Untitled note'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close brainstorm prompt"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
        >
          <X size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      <div className="mt-3 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
          {BRAINSTORM_GOALS.map((option) => {
            const active = goal === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => handleGoalChange(option.id)}
                className={`rounded-[5px] border px-2.5 py-1 text-[12px] font-medium whitespace-nowrap transition-colors duration-[100ms] ${
                  active
                    ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        {goal === 'custom' ? (
          <input
            type="text"
            value={customGoal}
            onChange={(e) => {
              setCustomGoal(e.target.value);
              setManualDraft(null);
            }}
            placeholder="Describe what you want to explore"
            className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none"
          />
        ) : null}
      </div>

      <div className="mt-3 flex items-center justify-between gap-2">
        <div className="inline-flex h-[28px] rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-[2px]">
          <button
            type="button"
            onClick={() => handleScopeChange('full')}
            className={`rounded-[4px] px-2.5 text-[11.5px] font-medium transition-colors duration-[100ms] ${
              scope === 'full' || !hasSelection
                ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
            }`}
          >
            Full note
          </button>
          <button
            type="button"
            disabled={!hasSelection}
            onClick={() => handleScopeChange('selection')}
            title={hasSelection ? 'Use highlighted text' : 'Select text in note first'}
            className={`rounded-[4px] px-2.5 text-[11.5px] font-medium whitespace-nowrap transition-colors duration-[100ms] disabled:cursor-default disabled:text-[var(--ink-muted)]/60 ${
              scope === 'selection' && hasSelection
                ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
            }`}
          >
            Current selection
          </button>
        </div>

        <button
          type="button"
          disabled={!isOnline || refining}
          onClick={() => void handleRefine()}
          title={isOnline ? 'Refine prompt formatting with Mochi' : 'Offline · local prompt ready'}
          className="inline-flex h-[28px] items-center gap-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium whitespace-nowrap text-[var(--ink-secondary)] transition-colors duration-[100ms] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] disabled:cursor-default disabled:border-[var(--border-subtle)] disabled:text-[var(--ink-muted)]"
        >
          <Sparkles
            size={12}
            strokeWidth={1.75}
            className={refining ? 'animate-pulse text-[var(--accent-lamp)]' : 'text-[var(--accent-lamp)]'}
            aria-hidden="true"
          />
          <span>{refining ? 'Refining' : 'Refine with Mochi'}</span>
        </button>
      </div>

      <div className="mt-2.5">
        <textarea
          data-lenis-prevent
          aria-label="Editable brainstorm prompt"
          value={activePrompt}
          onChange={(e) => setManualDraft(e.target.value)}
          className="h-[clamp(208px,32dvh,280px)] w-full resize-none rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] p-3 font-mono text-[12.5px] leading-[1.55] text-[var(--ink-primary)] [tab-size:2] focus:border-[var(--border-focus)] focus:outline-none"
        />
        {refineNote ? (
          <p className="mt-1 text-[11.5px] text-[var(--state-warn)]">{refineNote}</p>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => void handleCopyPrompt()}
          className={`inline-flex h-8 cursor-pointer items-center rounded-[6px] border px-3 text-[12.5px] font-semibold whitespace-nowrap transition-[background-color,border-color,color,transform] duration-[110ms] active:scale-[0.97] ${
            copiedTarget === 'prompt'
              ? 'border-[var(--state-success)]/40 bg-[var(--bg-surface)] text-[var(--ink-primary)]'
              : 'border-transparent bg-[var(--accent-lamp)] text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)]'
          }`}
        >
          <span className="inline-grid items-center">
            <span
              className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
                copiedTarget === 'prompt' ? 'invisible' : ''
              }`}
            >
              <Copy size={13} strokeWidth={2} aria-hidden="true" />
              <span>Copy prompt</span>
            </span>
            <span
              className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
                copiedTarget === 'prompt' ? '' : 'invisible'
              }`}
            >
              <Check
                size={13}
                strokeWidth={2.2}
                className="text-[var(--state-success)]"
                aria-hidden="true"
              />
              <span>Copied</span>
            </span>
          </span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenClaude()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium whitespace-nowrap text-[var(--ink-primary)] transition-colors duration-[110ms] hover:border-[var(--border-warm)] hover:bg-[var(--bg-desk)] active:scale-[0.97]"
          >
            <span>Open in Claude</span>
            <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => void handleCopyAntigravity()}
            className={`inline-flex h-8 cursor-pointer items-center rounded-[6px] border bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium whitespace-nowrap transition-colors duration-[110ms] active:scale-[0.97] ${
              copiedTarget === 'antigravity'
                ? 'border-[var(--state-success)]/40 text-[var(--ink-primary)]'
                : 'border-[var(--border-default)] text-[var(--ink-secondary)] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <span className="inline-grid items-center">
              <span
                className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
                  copiedTarget === 'antigravity' ? 'invisible' : ''
                }`}
              >
                <Copy size={13} strokeWidth={1.75} aria-hidden="true" />
                <span>Copy for Antigravity</span>
              </span>
              <span
                className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
                  copiedTarget === 'antigravity' ? '' : 'invisible'
                }`}
              >
                <Check
                  size={13}
                  strokeWidth={2.2}
                  className="text-[var(--state-success)]"
                  aria-hidden="true"
                />
                <span>Copied</span>
              </span>
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
