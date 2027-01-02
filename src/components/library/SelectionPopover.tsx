'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Check, Copy, FilePlus2, Sparkles } from 'lucide-react';
import {
  buildDefineCacheKey,
  canManualDefineSelection,
  extractSelectionContext,
  normalizeLookupTerm,
  shouldAutoDefineSelection,
  type DefineLookupMode,
  type DefineLookupResult,
} from '@/lib/library/define';

export interface SelectionPopoverProps {
  containerRef: React.RefObject<HTMLElement | null>;
  bookTitle?: string;
  onAskMochi: (quote: string) => void;
  onCopyQuote: (quote: string) => void;
  onAddToNotes: (quote: string) => void;
}

interface PopoverState {
  quote: string;
  lookupTerm: string;
  context: string;
  autoDefine: boolean;
  canDefine: boolean;
  anchorLeft: number;
  rectTop: number;
  rectBottom: number;
}

interface LookupState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  result: DefineLookupResult | null;
  error: string | null;
  mode: DefineLookupMode;
}

const DEFINE_DEBOUNCE_MS = 220;
const DEFINE_CACHE_LIMIT = 80;
const defineResultCache = new Map<string, DefineLookupResult>();

function getCachedDefinition(key: string): DefineLookupResult | null {
  const hit = defineResultCache.get(key);
  if (!hit) return null;
  // Refresh LRU order
  defineResultCache.delete(key);
  defineResultCache.set(key, hit);
  return hit;
}

function setCachedDefinition(key: string, value: DefineLookupResult): void {
  if (defineResultCache.has(key)) {
    defineResultCache.delete(key);
  } else if (defineResultCache.size >= DEFINE_CACHE_LIMIT) {
    const oldestKey = defineResultCache.keys().next().value;
    if (oldestKey) defineResultCache.delete(oldestKey);
  }
  defineResultCache.set(key, value);
}

function findBlockContextText(node: Node, container: HTMLElement): string {
  let current: Node | null =
    node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;

  while (current && current !== container) {
    if (current instanceof HTMLElement) {
      const tag = current.tagName;
      if (
        tag === 'P' ||
        tag === 'BLOCKQUOTE' ||
        tag === 'LI' ||
        tag === 'H1' ||
        tag === 'H2' ||
        tag === 'H3' ||
        tag === 'TD' ||
        tag === 'TH'
      ) {
        return current.textContent ?? '';
      }
    }
    current = current.parentNode;
  }

  return node.parentElement?.textContent ?? '';
}

const IDLE_LOOKUP: LookupState = {
  status: 'idle',
  result: null,
  error: null,
  mode: 'auto',
};

export function SelectionPopover({
  containerRef,
  bookTitle,
  onAskMochi,
  onCopyQuote,
  onAddToNotes,
}: SelectionPopoverProps) {
  const [state, setState] = useState<PopoverState | null>(null);
  const [lookup, setLookup] = useState<LookupState>(IDLE_LOOKUP);
  const [copied, setCopied] = useState(false);

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeKeyRef = useRef<string | null>(null);

  const cancelPendingLookup = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    cancelPendingLookup();
  }, [cancelPendingLookup]);

  const dismissPopover = useCallback(() => {
    clearTimers();
    activeKeyRef.current = null;
    setCopied(false);
    setLookup(IDLE_LOOKUP);
    setState(null);
  }, [clearTimers]);

  const runLookup = useCallback(
    (
      term: string,
      context: string,
      mode: DefineLookupMode,
      immediate: boolean,
    ) => {
      cancelPendingLookup();

      const cacheKey = buildDefineCacheKey(term, mode, context);
      activeKeyRef.current = cacheKey;

      const cached = getCachedDefinition(cacheKey);
      if (cached) {
        setLookup({
          status: 'ready',
          result: cached,
          error: null,
          mode,
        });
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setLookup({
          status: 'error',
          result: null,
          error: 'Offline. Connect to look up definitions.',
          mode,
        });
        return;
      }

      setLookup((prev) => ({
        status: 'loading',
        result: mode === 'context' ? prev.result : null,
        error: null,
        mode,
      }));

      const execute = async () => {
        const controller = new AbortController();
        abortRef.current = controller;

        try {
          const response = await fetch('/api/library/define', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              term,
              context,
              bookTitle: bookTitle ?? '',
              mode,
            }),
            signal: controller.signal,
          });

          if (controller.signal.aborted || activeKeyRef.current !== cacheKey) {
            return;
          }

          const payload = (await response.json().catch(() => null)) as
            | DefineLookupResult
            | { error?: string }
            | null;

          if (
            !response.ok ||
            !payload ||
            !('definition' in payload) ||
            typeof payload.definition !== 'string'
          ) {
            const errorMsg =
              payload && 'error' in payload && typeof payload.error === 'string'
                ? payload.error
                : 'No definition found for that selection.';
            setLookup({
              status: 'error',
              result: null,
              error: errorMsg,
              mode,
            });
            return;
          }

          setCachedDefinition(cacheKey, payload);
          setLookup({
            status: 'ready',
            result: payload,
            error: null,
            mode,
          });
        } catch (err) {
          if (
            controller.signal.aborted ||
            (err instanceof Error && err.name === 'AbortError')
          ) {
            return;
          }
          setLookup({
            status: 'error',
            result: null,
            error: 'Could not reach the dictionary service.',
            mode,
          });
        } finally {
          if (abortRef.current === controller) {
            abortRef.current = null;
          }
        }
      };

      if (immediate) {
        void execute();
      } else {
        debounceTimerRef.current = setTimeout(() => {
          debounceTimerRef.current = null;
          void execute();
        }, DEFINE_DEBOUNCE_MS);
      }
    },
    [bookTitle, cancelPendingLookup],
  );

  useEffect(() => {
    const updateSelection = (event?: Event) => {
      if (
        event?.target instanceof Node &&
        popoverRef.current?.contains(event.target)
      ) {
        return;
      }

      const container = containerRef.current;
      const sel = window.getSelection();
      if (!container || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        dismissPopover();
        return;
      }

      const text = sel.toString().trim();
      if (text.length < 2 || !/[\p{L}\p{N}]/u.test(text)) {
        dismissPopover();
        return;
      }

      const range = sel.getRangeAt(0);
      if (!container.contains(range.commonAncestorContainer)) {
        dismissPopover();
        return;
      }

      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        dismissPopover();
        return;
      }

      const lookupTerm = normalizeLookupTerm(text);
      const autoDefine = shouldAutoDefineSelection(text);
      const canDefine = canManualDefineSelection(text);
      const blockText = findBlockContextText(
        range.commonAncestorContainer,
        container,
      );
      const context = extractSelectionContext(blockText, text, 280);

      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setCopied(false);

      const nextState: PopoverState = {
        quote: text,
        lookupTerm,
        context,
        autoDefine,
        canDefine,
        anchorLeft: rect.left + rect.width / 2,
        rectTop: rect.top,
        rectBottom: rect.bottom,
      };
      setState(nextState);

      if (autoDefine && lookupTerm.length >= 2) {
        runLookup(lookupTerm, context, 'auto', false);
      } else {
        cancelPendingLookup();
        activeKeyRef.current = null;
        setLookup(IDLE_LOOKUP);
      }
    };

    const onMouseUp = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        popoverRef.current?.contains(event.target)
      ) {
        return;
      }
      setTimeout(() => updateSelection(event), 10);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dismissPopover();
        return;
      }
      if (
        event.target instanceof Node &&
        popoverRef.current?.contains(event.target)
      ) {
        return;
      }
      setTimeout(() => updateSelection(event), 10);
    };
    const onScroll = () => {
      dismissPopover();
    };

    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimers();
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('scroll', onScroll);
    };
  }, [cancelPendingLookup, clearTimers, containerRef, dismissPopover, runLookup]);

  if (!state) return null;

  const clearSelection = () => {
    window.getSelection()?.removeAllRanges();
    dismissPopover();
  };

  const showDefinitionCard = lookup.status !== 'idle';
  const halfWidth = showDefinitionCard ? 176 : 180;
  const clampedLeft = Math.max(
    halfWidth,
    Math.min(window.innerWidth - halfWidth, state.anchorLeft),
  );
  const flipBelow = state.rectTop < (showDefinitionCard ? 196 : 64);
  const anchoredTop = flipBelow
    ? Math.min(window.innerHeight - 24, state.rectBottom + 10)
    : Math.max(52, state.rectTop - 10);

  const handleCopy = () => {
    if (copied) return;
    onCopyQuote(state.quote);
    setCopied(true);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      clearSelection();
    }, 400);
  };

  const handleManualDefine = () => {
    if (!state.canDefine || !state.lookupTerm) return;
    runLookup(state.lookupTerm, state.context, 'context', true);
  };

  const handleRefineInContext = () => {
    if (!state.lookupTerm) return;
    runLookup(state.lookupTerm, state.context, 'context', true);
  };

  const handleRetry = () => {
    if (!state.lookupTerm) return;
    runLookup(state.lookupTerm, state.context, lookup.mode, true);
  };

  if (showDefinitionCard) {
    return (
      <div
        ref={popoverRef}
        role="dialog"
        aria-label="Word definition and quote actions"
        data-lenis-prevent
        onMouseDown={(e) => e.preventDefault()}
        style={{
          top: `${anchoredTop}px`,
          left: `${clampedLeft}px`,
          transform: flipBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
        }}
        className="popover fixed z-[var(--z-popover)] w-[min(328px,calc(100vw-24px))] overflow-hidden rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] shadow-[0_14px_34px_rgba(0,0,0,0.78)] backdrop-blur-md"
      >
        <div className="px-3 py-2.5">
          {lookup.status === 'loading' && !lookup.result ? (
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-lamp)] animate-pulse"
                  aria-hidden="true"
                />
                <span className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                  {state.lookupTerm}
                </span>
              </div>
              <p className="text-[12px] text-[var(--ink-muted)]">
                Looking up meaning...
              </p>
            </div>
          ) : lookup.status === 'error' ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                  {state.lookupTerm}
                </span>
                <button
                  type="button"
                  onClick={handleRetry}
                  className="shrink-0 cursor-pointer text-[11.5px] font-medium text-[var(--accent-lamp)] transition-opacity duration-100 hover:opacity-80"
                >
                  Retry
                </button>
              </div>
              <p className="text-[12px] leading-[1.45] text-[var(--ink-muted)]">
                {lookup.error ?? 'No definition found.'}
              </p>
            </div>
          ) : lookup.result ? (
            <div className="space-y-1">
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <span className="text-[13px] font-semibold text-[var(--ink-primary)]">
                    {lookup.result.term}
                  </span>
                  {lookup.result.phonetic ? (
                    <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                      {lookup.result.phonetic}
                    </span>
                  ) : null}
                  {lookup.result.partOfSpeech ? (
                    <span className="text-[11px] italic text-[var(--accent-lamp)]">
                      {lookup.result.partOfSpeech}
                    </span>
                  ) : null}
                </div>

                {lookup.status === 'loading' ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] text-[var(--ink-muted)]">
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-[var(--accent-lamp)] animate-pulse"
                      aria-hidden="true"
                    />
                    <span>Context...</span>
                  </span>
                ) : lookup.result.source === 'dictionary' && state.context ? (
                  <button
                    type="button"
                    onClick={handleRefineInContext}
                    className="shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-muted)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--accent-lamp)]"
                  >
                    In context
                  </button>
                ) : lookup.result.source === 'context' ? (
                  <span className="shrink-0 text-[10.5px] text-[var(--ink-muted)]">
                    In passage
                  </span>
                ) : null}
              </div>

              <p className="text-[12.5px] leading-[1.48] text-[var(--ink-secondary)]">
                {lookup.result.definition}
              </p>

              {lookup.result.secondaryDefinition ? (
                <p className="text-[11.5px] leading-[1.45] text-[var(--ink-muted)]">
                  {lookup.result.secondaryDefinition}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        <div
          role="toolbar"
          aria-label="Quote actions"
          className="flex items-center justify-between gap-0.5 border-t border-[var(--border-subtle)] bg-[var(--bg-inset)]/60 px-1.5 py-1"
        >
          <button
            type="button"
            onClick={() => {
              onAskMochi(state.quote);
              clearSelection();
            }}
            className="inline-flex h-6 cursor-pointer items-center gap-1.5 rounded px-2 text-[11.5px] font-medium text-[var(--accent-lamp)] transition-colors duration-100 hover:bg-[var(--accent-lamp-soft)]"
          >
            <Sparkles size={11.5} strokeWidth={1.75} aria-hidden="true" />
            <span>Ask Mochi</span>
          </button>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex h-6 cursor-pointer items-center rounded px-2 text-[11.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
            >
              <span className="inline-grid items-center">
                <span
                  className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1 ${
                    copied ? 'invisible' : ''
                  }`}
                >
                  <Copy size={11.5} strokeWidth={1.75} aria-hidden="true" />
                  <span>Copy</span>
                </span>
                <span
                  className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1 text-[var(--ink-primary)] ${
                    copied ? '' : 'invisible'
                  }`}
                >
                  <Check
                    size={11.5}
                    strokeWidth={2.2}
                    className="text-[var(--state-success)]"
                    aria-hidden="true"
                  />
                  <span>Copied</span>
                </span>
              </span>
            </button>
            <span className="h-3 w-px bg-[var(--border-subtle)]" aria-hidden="true" />
            <button
              type="button"
              onClick={() => {
                onAddToNotes(state.quote);
                clearSelection();
              }}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
            >
              <FilePlus2 size={11.5} strokeWidth={1.75} aria-hidden="true" />
              <span>Add to notes</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={popoverRef}
      role="toolbar"
      aria-label="Quote actions"
      data-lenis-prevent
      onMouseDown={(e) => e.preventDefault()}
      style={{
        top: `${anchoredTop}px`,
        left: `${clampedLeft}px`,
        transform: flipBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
      }}
      className="popover fixed z-[var(--z-popover)] inline-flex h-[32px] items-center gap-0.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] px-1 shadow-[0_10px_28px_rgba(0,0,0,0.72)] backdrop-blur-md"
    >
      {state.canDefine ? (
        <>
          <button
            type="button"
            onClick={handleManualDefine}
            className="inline-flex h-6 cursor-pointer items-center gap-1.5 rounded px-2 text-[12px] font-medium text-[var(--ink-primary)] transition-colors duration-100 hover:bg-[var(--bg-surface)]"
          >
            <BookOpen size={12} strokeWidth={1.75} aria-hidden="true" />
            <span>Define</span>
          </button>
          <span className="h-3.5 w-px bg-[var(--border-subtle)]" aria-hidden="true" />
        </>
      ) : null}
      <button
        type="button"
        onClick={() => {
          onAskMochi(state.quote);
          clearSelection();
        }}
        className="inline-flex h-6 cursor-pointer items-center gap-1.5 rounded px-2 text-[12px] font-medium text-[var(--accent-lamp)] transition-colors duration-100 hover:bg-[var(--accent-lamp-soft)]"
      >
        <Sparkles size={12} strokeWidth={1.75} aria-hidden="true" />
        <span>Ask Mochi</span>
      </button>
      <span className="h-3.5 w-px bg-[var(--border-subtle)]" aria-hidden="true" />
      <button
        type="button"
        onClick={handleCopy}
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
        onClick={() => {
          onAddToNotes(state.quote);
          clearSelection();
        }}
        className="inline-flex h-6 cursor-pointer items-center gap-1.5 rounded px-2 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
      >
        <FilePlus2 size={12} strokeWidth={1.75} aria-hidden="true" />
        <span>Add to notes</span>
      </button>
    </div>
  );
}
