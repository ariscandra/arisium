'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai/ui';
import { useLiveQuery } from 'dexie-react-hooks';
import { AnimatePresence, m } from 'motion/react';
import {
  ArrowUp,
  Check,
  Copy,
  Quote,
  RotateCcw,
  Square,
  SquarePen,
  X,
} from 'lucide-react';
import { copyTextToClipboard } from '@/components/desk/pin-utils';
import {
  BrainstormPromptToolCard,
  DeskHelperChip,
  OfferCalendarTaskCard,
  TidyNoteToolCard,
  type ActiveNoteMeta,
} from '@/components/mochi/ToolCards';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { formatShortcut, useHotkey, useIsMac } from '@/lib/hooks/use-hotkey';
import { useToast } from '@/lib/hooks/use-toast';
import {
  collectMochiLiveContext,
  extractRouteEntityId,
  inferPageKind,
  type MochiPageKind,
} from '@/lib/mochi/ai-context';
import { MOCHI_UI_COPY } from '@/lib/mochi/app-manifest';
import { buildBrainstormPrompt } from '@/lib/mochi/brainstorm';
import {
  MOCHI_QUOTE_STORAGE_KEY,
  workspaceBus,
  type MochiChatRect,
} from '@/lib/mochi/events';
import { renderPalFrameToDataUrl } from '@/lib/mochi/pal-baker';
import { MOCHI_HEAD_16, PERSIAN_PALETTE } from '@/lib/mochi/persian-pal-data';
import {
  petReactionInput,
  type MochiUIMessage,
} from '@/lib/mochi/tools';
import { decodeTextEntities } from '@/lib/text/clean-markdown';
import type { MochiThread } from '@/lib/types';

const MAX_STORED_THREAD_MESSAGES = 80;
const MAX_SENT_HISTORY_MESSAGES = 20;
const LEDGE_HEIGHT_PX = 48;
const CHAT_BOTTOM_CLEARANCE_PX = 84; // 48px ledge + 84px = 132px total clearance above bottom

interface AttachedQuote {
  quote: string;
  title?: string;
}

// Singleton live context mirror read by DefaultChatTransport at request-send time
// without accessing React refs during render.
const liveTransportMirror: {
  pathname: string;
  pausePageContext: boolean;
  attachedQuote: AttachedQuote | null;
} = {
  pathname: '/',
  pausePageContext: false,
  attachedQuote: null,
};

const mochiChatTransport = new DefaultChatTransport<MochiUIMessage>({
  api: '/api/mochi/chat',
  prepareSendMessagesRequest: async ({ messages, id, body }) => {
    const paused = liveTransportMirror.pausePageContext;
    const liveContext = paused
      ? null
      : await collectMochiLiveContext({
          activeRoute: liveTransportMirror.pathname,
          selectedText: liveTransportMirror.attachedQuote?.quote ?? null,
        });

    return {
      body: {
        ...(body ?? {}),
        id,
        messages: messages.slice(-MAX_SENT_HISTORY_MESSAGES),
        liveContext,
        pausePageContext: paused,
      },
    };
  },
});

const emptySubscribe = () => () => {};

function getMochiHeadUrl(): string {
  return renderPalFrameToDataUrl(MOCHI_HEAD_16, PERSIAN_PALETTE, 2);
}

function getServerMochiHeadUrl(): null {
  return null;
}

function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

function getOnlineSnapshot() {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

function getServerOnlineSnapshot() {
  return true;
}

interface StoredQuotePayload {
  quote?: unknown;
  title?: unknown;
}

function readStoredQuote(): AttachedQuote | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(MOCHI_QUOTE_STORAGE_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(MOCHI_QUOTE_STORAGE_KEY);
    const parsed = JSON.parse(raw) as StoredQuotePayload;
    if (typeof parsed.quote === 'string' && parsed.quote.trim().length > 0) {
      return {
        quote: parsed.quote.trim().slice(0, 1500),
        title: typeof parsed.title === 'string' ? parsed.title.trim() : undefined,
      };
    }
  } catch {
    // Ignore sessionStorage parse failures
  }
  return null;
}

function computeChatRect(open: boolean, el: HTMLElement | null): MochiChatRect {
  const vw = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight;
  if (!open) {
    return {
      open: false,
      left: 0,
      top: 0,
      width: 0,
      height: 0,
      viewportWidth: vw,
    };
  }
  if (el) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      return {
        open: true,
        left: Math.round(r.left),
        top: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
        viewportWidth: vw,
      };
    }
  }
  const width = Math.min(384, Math.max(240, vw - 32));
  const left =
    vw < 640
      ? Math.max(16, Math.round((vw - width) / 2))
      : Math.max(16, vw - 20 - width);
  const height = Math.min(520, Math.max(240, vh - LEDGE_HEIGHT_PX - 148));
  const top = Math.max(16, vh - (LEDGE_HEIGHT_PX + CHAT_BOTTOM_CLEARANCE_PX) - height);
  return {
    open: true,
    left,
    top,
    width,
    height,
    viewportWidth: vw,
  };
}

function isSafeExternalLink(href: string): boolean {
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function cleanChatInlineProse(slice: string): string {
  return decodeTextEntities(slice, { mode: 'plain' }).replace(
    /\\([&*_[\]'"!~])/g,
    '$1',
  );
}

/**
 * Pure-React inline Markdown renderer (bold, italic, inline code, safe http/https links).
 * Never uses dangerouslySetInnerHTML or react-markdown.
 */
function renderInlineNodes(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe =
    /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[([^\]\n]+)\]\(([^)\s]+)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(cleanChatInlineProse(text.slice(lastIndex, match.index)));
    }

    const token = match[0];
    const key = `${keyPrefix}-${idx}`;
    idx += 1;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-[var(--bg-inset)] px-1 py-0.5 font-mono text-[12px] text-[var(--ink-primary)] [overflow-wrap:anywhere]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-[var(--ink-primary)]">
          {cleanChatInlineProse(token.slice(2, -2))}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic">
          {cleanChatInlineProse(token.slice(1, -1))}
        </em>,
      );
    } else if (match[2] && match[3]) {
      const decodedHref = decodeTextEntities(match[3], { mode: 'plain' });
      if (isSafeExternalLink(decodedHref)) {
        nodes.push(
          <a
            key={key}
            href={decodedHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--accent-lamp)] underline underline-offset-2 transition-colors duration-[120ms] hover:text-[var(--accent-lamp-hover)] [overflow-wrap:anywhere]"
          >
            {cleanChatInlineProse(match[2])}
          </a>,
        );
      } else {
        nodes.push(cleanChatInlineProse(token));
      }
    } else {
      nodes.push(cleanChatInlineProse(token));
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(cleanChatInlineProse(text.slice(lastIndex)));
  }

  return nodes;
}

function MochiCodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(code);
    if (!ok) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    setCopied(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setCopied(false);
    }, 1500);
  };

  return (
    <div className="my-2 overflow-hidden rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-inset)]">
      <div className="flex h-7 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2.5">
        <span className="truncate font-mono text-[10.5px] text-[var(--ink-muted)]">
          {lang || 'code'}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={copied ? 'Copied code' : 'Copy code'}
          title={copied ? 'Copied' : 'Copy code'}
          className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--ink-muted)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
        >
          {copied ? (
            <Check
              size={12}
              strokeWidth={2.2}
              className="text-[var(--state-success)]"
              aria-hidden="true"
            />
          ) : (
            <Copy size={12} strokeWidth={1.75} aria-hidden="true" />
          )}
        </button>
      </div>
      <pre
        data-lenis-prevent
        className="overflow-x-auto p-2.5 font-mono text-[12px] leading-[1.55] text-[var(--ink-primary)] [overflow-wrap:normal] [tab-size:2]"
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

/**
 * Pure-React block Markdown renderer supporting headings, fenced code blocks,
 * bullet/ordered lists, blockquotes, and paragraphs.
 */
function MochiMarkdownText({ text }: { text: string }) {
  const blocks = useMemo(() => {
    const out: ReactNode[] = [];
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    let i = 0;
    let blockKey = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) {
        i += 1;
        continue;
      }

      // Fenced code block
      if (line.trimStart().startsWith('```')) {
        const lang = line.trimStart().slice(3).trim();
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
          codeLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;

        out.push(
          <MochiCodeBlock
            key={`code-${blockKey++}`}
            lang={lang}
            code={codeLines.join('\n')}
          />,
        );
        continue;
      }

      // Heading (#, ##, ###)
      const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line.trim());
      if (headingMatch) {
        const level = headingMatch[1].length;
        const content = headingMatch[2];
        const cls =
          level === 1
            ? 'mt-2.5 mb-1 font-serif text-[16px] font-semibold text-[var(--ink-primary)]'
            : level === 2
              ? 'mt-2 mb-1 font-serif text-[15px] font-semibold text-[var(--ink-primary)]'
              : 'mt-1.5 mb-0.5 text-[14px] font-semibold text-[var(--ink-primary)]';
        out.push(
          <p key={`h-${blockKey++}`} className={cls}>
            {renderInlineNodes(content, `h-${blockKey}`)}
          </p>,
        );
        i += 1;
        continue;
      }

      // Blockquote
      if (line.trimStart().startsWith('> ')) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trimStart().startsWith('> ')) {
          quoteLines.push(lines[i].trimStart().slice(2));
          i += 1;
        }
        out.push(
          <blockquote
            key={`bq-${blockKey++}`}
            className="my-1.5 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 text-[13px] italic text-[var(--ink-secondary)]"
          >
            {renderInlineNodes(quoteLines.join(' '), `bq-${blockKey}`)}
          </blockquote>,
        );
        continue;
      }

      // Unordered list
      if (/^\s*[-*]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
          i += 1;
        }
        out.push(
          <ul
            key={`ul-${blockKey++}`}
            className="my-1.5 list-disc space-y-1 pl-4 text-[14px] leading-[1.48]"
          >
            {items.map((item, idx) => (
              <li key={idx}>{renderInlineNodes(item, `ul-${blockKey}-${idx}`)}</li>
            ))}
          </ul>,
        );
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
          i += 1;
        }
        out.push(
          <ol
            key={`ol-${blockKey++}`}
            className="my-1.5 list-decimal space-y-1 pl-4 text-[14px] leading-[1.48]"
          >
            {items.map((item, idx) => (
              <li key={idx}>{renderInlineNodes(item, `ol-${blockKey}-${idx}`)}</li>
            ))}
          </ol>,
        );
        continue;
      }

      // Paragraph (accumulate consecutive plain lines)
      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trimStart().startsWith('```') &&
        !/^(#{1,3})\s+/.test(lines[i].trim()) &&
        !lines[i].trimStart().startsWith('> ') &&
        !/^\s*[-*]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        paraLines.push(lines[i]);
        i += 1;
      }

      out.push(
        <p
          key={`p-${blockKey++}`}
          className="my-1.5 text-[14.5px] leading-[1.48] first:mt-0 last:mb-0"
        >
          {renderInlineNodes(paraLines.join(' '), `p-${blockKey}`)}
        </p>,
      );
    }

    return out;
  }, [text]);

  return <div>{blocks}</div>;
}

function getQuickChips(pageKind: MochiPageKind): Array<{ label: string; prompt: string }> {
  if (pageKind === 'note_editor') {
    return [
      {
        label: MOCHI_UI_COPY.quickChips.tidyNote,
        prompt: 'Tidy the Markdown formatting of this note without changing my wording.',
      },
      {
        label: MOCHI_UI_COPY.quickChips.draftBrainstorm,
        prompt: 'Draft a brainstorm prompt from this note for Claude.',
      },
      {
        label: MOCHI_UI_COPY.quickChips.reviewDueTasks,
        prompt: 'Review my upcoming tasks and tell me what needs attention first.',
      },
    ];
  }

  if (pageKind === 'reader') {
    return [
      {
        label: MOCHI_UI_COPY.quickChips.summarizeChapter,
        prompt: 'Summarize the key points from this chapter excerpt.',
      },
      {
        label: MOCHI_UI_COPY.quickChips.draftBrainstorm,
        prompt: 'Draft a brainstorm prompt based on what I am reading right now.',
      },
      {
        label: MOCHI_UI_COPY.quickChips.reviewDueTasks,
        prompt: 'Review my upcoming tasks and tell me what needs attention first.',
      },
    ];
  }

  if (pageKind === 'board') {
    return [
      {
        label: MOCHI_UI_COPY.quickChips.reviewDueTasks,
        prompt: 'Review my due tasks and help me prioritize what to tackle tonight.',
      },
      {
        label: MOCHI_UI_COPY.quickChips.planStudySession,
        prompt: 'Help me sketch a realistic 90-minute study plan for tonight.',
      },
      {
        label: MOCHI_UI_COPY.quickChips.draftBrainstorm,
        prompt: 'Help me craft a brainstorm prompt for a topic I want to study.',
      },
    ];
  }

  return [
    {
      label: MOCHI_UI_COPY.quickChips.tidyNote,
      prompt: 'How can I tidy a messy note or imported chapter in arisium?',
    },
    {
      label: MOCHI_UI_COPY.quickChips.draftBrainstorm,
      prompt: 'Help me draft a focused brainstorm prompt for Claude.',
    },
    {
      label: MOCHI_UI_COPY.quickChips.reviewDueTasks,
      prompt: 'Review my upcoming tasks and tell me what is due soon.',
    },
  ];
}

function extractFirstUserTitle(messages: MochiUIMessage[]): string {
  for (const msg of messages) {
    if (msg.role !== 'user') continue;
    for (const part of msg.parts) {
      if (part.type === 'text' && part.text.trim()) {
        return part.text.trim().replace(/\s+/g, ' ').slice(0, 80);
      }
    }
  }
  return 'Mochi chat';
}

export function MochiChatDrawer() {
  const pathname = usePathname() || '/';
  const isMac = useIsMac();
  const { toast } = useToast();

  const mochiHeadUrl = useSyncExternalStore(
    emptySubscribe,
    getMochiHeadUrl,
    getServerMochiHeadUrl,
  );
  const isOnline = useSyncExternalStore(
    subscribeOnline,
    getOnlineSnapshot,
    getServerOnlineSnapshot,
  );

  const [isOpen, setIsOpen] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [pausePageContext, setPausePageContext] = useState(false);
  const [contextPopoverOpen, setContextPopoverOpen] = useState(false);
  const [attachedQuote, setAttachedQuote] = useState<AttachedQuote | null>(null);
  const [threadId, setThreadId] = useState<string>(() => crypto.randomUUID());

  const openRef = useRef(isOpen);
  const pathnameRef = useRef(pathname);
  const pauseContextRef = useRef(pausePageContext);
  const attachedQuoteRef = useRef<AttachedQuote | null>(attachedQuote);
  const threadIdRef = useRef(threadId);
  const drawerRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const logEndRef = useRef<HTMLDivElement>(null);
  const contextPopoverRef = useRef<HTMLDivElement>(null);
  const threadLoadedRef = useRef(false);
  const skipNextPersistRef = useRef(false);
  const addToolOutputRef = useRef<
    ((args: { tool: 'petReaction'; toolCallId: string; output: { ok: boolean } }) => void) | null
  >(null);

  useEffect(() => {
    openRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    pathnameRef.current = pathname;
    liveTransportMirror.pathname = pathname;
  }, [pathname]);

  useEffect(() => {
    pauseContextRef.current = pausePageContext;
    liveTransportMirror.pausePageContext = pausePageContext;
  }, [pausePageContext]);

  useEffect(() => {
    attachedQuoteRef.current = attachedQuote;
    liveTransportMirror.attachedQuote = attachedQuote;
  }, [attachedQuote]);

  useEffect(() => {
    threadIdRef.current = threadId;
  }, [threadId]);

  const pageKind = inferPageKind(pathname);

  // Live header context metadata (pill label, char count, and active note for offline brainstorm copy)
  const headerContext = useLiveQuery(
    async () => {
      const ctx = await collectMochiLiveContext({
        activeRoute: pathname,
        selectedText: attachedQuote?.quote ?? null,
      });

      let fullActiveNote: {
        id: string;
        title: string;
        kind: string;
        tags: string[];
        contentMarkdown: string;
      } | null = null;

      if (pageKind === 'note_editor') {
        const noteId = extractRouteEntityId(pathname, '/notes/');
        if (noteId) {
          const found = await db.notes.get(noteId);
          if (found && found.deletedAt === null) {
            fullActiveNote = {
              id: found.id,
              title: found.title,
              kind: found.kind,
              tags: found.tags,
              contentMarkdown: found.contentMarkdown,
            };
          }
        }
      }

      const serializedChars = JSON.stringify(ctx).length;
      const dueCount = ctx.boardSnapshot.upcomingTasks.filter(
        (t) => Boolean(t.dueAtIso),
      ).length;

      let pillLabel = 'Desk';
      if (ctx.pageKind === 'note_editor' && ctx.activeItem) {
        pillLabel = `Note: ${ctx.activeItem.title}`;
      } else if (ctx.pageKind === 'reader' && ctx.activeItem) {
        const chapIdx = ctx.activeItem.chapterMeta
          ? ` · Ch. ${ctx.activeItem.chapterMeta.index + 1}`
          : '';
        pillLabel = `Reading: ${ctx.activeItem.title}${chapIdx}`;
      } else if (ctx.pageKind === 'board') {
        pillLabel = dueCount > 0 ? `Board · ${dueCount} due` : 'Board';
      } else if (ctx.pageKind === 'library') {
        pillLabel = 'Library';
      } else if (ctx.pageKind === 'book_index') {
        pillLabel = 'Book index';
      } else if (ctx.pageKind === 'notes') {
        pillLabel = 'Notes';
      } else if (ctx.pageKind === 'settings') {
        pillLabel = 'Settings';
      }

      return {
        pillLabel,
        serializedChars,
        fullActiveNote,
      };
    },
    [pathname, pageKind, attachedQuote?.quote],
  );

  const activeNoteMeta: ActiveNoteMeta | null = headerContext?.fullActiveNote
    ? {
        id: headerContext.fullActiveNote.id,
        title: headerContext.fullActiveNote.title,
        kind: headerContext.fullActiveNote.kind,
        tags: headerContext.fullActiveNote.tags,
      }
    : null;

  const persistMessages = useCallback((nextMessages: MochiUIMessage[]) => {
    if (nextMessages.length === 0) return;
    const id = threadIdRef.current;
    const title = extractFirstUserTitle(nextMessages);
    const routeContext = pathnameRef.current.slice(0, 200);
    const trimmed = nextMessages.slice(-MAX_STORED_THREAD_MESSAGES);

    void mutateLocal(
      'mochiThreads',
      id,
      (prev, now): MochiThread => ({
        id,
        title,
        routeContext,
        messagesJson: trimmed,
        createdAt: prev?.createdAt ?? now,
        updatedAt: now,
        deletedAt: null,
      }),
    );
  }, []);

  const {
    messages,
    setMessages,
    sendMessage,
    status,
    stop,
    error,
    clearError,
    regenerate,
    addToolOutput,
  } = useChat<MochiUIMessage>({
    id: threadId,
    transport: mochiChatTransport,
    onToolCall: ({ toolCall }) => {
      if (toolCall.dynamic) return;
      if (toolCall.toolName === 'petReaction') {
        const parsed = petReactionInput.safeParse(toolCall.input);
        if (parsed.success) {
          workspaceBus.emit('mochi:reaction', {
            animation: parsed.data.animation,
            bubbleText: parsed.data.bubbleText,
            durationMs: parsed.data.durationMs,
          });
        }
        // Call addToolOutput WITHOUT await so the stream never deadlocks.
        addToolOutputRef.current?.({
          tool: 'petReaction',
          toolCallId: toolCall.toolCallId,
          output: { ok: true },
        });
      }
    },
    sendAutomaticallyWhen: ({ messages: currentMessages }) => {
      const last = currentMessages[currentMessages.length - 1];
      if (!last || last.role !== 'assistant') return false;

      const hasNonEmptyText = last.parts.some(
        (part) => part.type === 'text' && part.text.trim().length > 0,
      );
      if (hasNonEmptyText) return false;

      const toolParts = last.parts.filter((part) =>
        part.type.startsWith('tool-'),
      );
      if (toolParts.length === 0) return false;

      const hasNonPetTool = toolParts.some(
        (part) => part.type !== 'tool-petReaction',
      );
      if (hasNonPetTool) return false;

      const petParts = toolParts.filter(
        (part) => part.type === 'tool-petReaction',
      );
      if (petParts.length === 0 || petParts.length > 2) return false;

      return petParts.every(
        (part) => 'state' in part && part.state === 'output-available',
      );
    },
    onFinish: ({ messages: finishedMessages }) => {
      persistMessages(finishedMessages);
    },
    onError: () => {
      workspaceBus.emit('mochi:reaction', {
        animation: 'curious',
        durationMs: 2200,
      });
    },
  });

  useEffect(() => {
    addToolOutputRef.current = (args) => {
      void addToolOutput(args);
    };
  }, [addToolOutput]);

  // Restore latest Dexie thread once on mount
  useEffect(() => {
    if (threadLoadedRef.current) return;
    threadLoadedRef.current = true;
    let active = true;

    void db.mochiThreads
      .orderBy('updatedAt')
      .reverse()
      .filter((t) => t.deletedAt === null)
      .first()
      .then((latest) => {
        if (!active || !latest) return;
        const stored = Array.isArray(latest.messagesJson)
          ? (latest.messagesJson as MochiUIMessage[])
          : [];
        if (stored.length > 0) {
          setThreadId(latest.id);
          threadIdRef.current = latest.id;
          skipNextPersistRef.current = true;
          setMessages(stored);
        }
      })
      .catch(() => {
        // Fresh thread fallback if IndexedDB read fails
      });

    return () => {
      active = false;
    };
  }, [setMessages]);

  // Persist settled thread updates (including client HITL tool outputs) to Dexie
  useEffect(() => {
    if (status !== 'ready' || messages.length === 0) return;
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false;
      return;
    }
    persistMessages(messages);
  }, [messages, persistMessages, status]);

  // Broadcast drawer open state & live geometry rect for spatial yielding + toast clearance
  useEffect(() => {
    const emitRect = () => {
      const rect = computeChatRect(isOpen, drawerRef.current);
      workspaceBus.emit('mochi:chat-rect', rect);
    };

    workspaceBus.emit('mochi:chat-state', { open: isOpen });
    emitRect();

    if (!isOpen) return;

    const rafId = window.requestAnimationFrame(emitRect);
    window.addEventListener('resize', emitRect, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && drawerRef.current) {
      observer = new ResizeObserver(emitRect);
      observer.observe(drawerRef.current);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', emitRect);
      observer?.disconnect();
    };
  }, [isOpen]);

  const isBusy = status === 'submitted' || status === 'streaming';
  useEffect(() => {
    workspaceBus.emit('ai:streaming', { active: isBusy });
    return () => {
      workspaceBus.emit('ai:streaming', { active: false });
    };
  }, [isBusy]);

  const openDrawer = useCallback(() => {
    const pendingStored = readStoredQuote();
    if (pendingStored) {
      setAttachedQuote(pendingStored);
    }
    if (!openRef.current) {
      if (
        typeof document !== 'undefined' &&
        document.activeElement instanceof HTMLElement
      ) {
        previousFocusRef.current = document.activeElement;
      }
      setIsOpen(true);
    }
    window.setTimeout(() => {
      composerRef.current?.focus();
    }, 0);
  }, []);

  const closeDrawer = useCallback(() => {
    setContextPopoverOpen(false);
    setIsOpen(false);
    const prev = previousFocusRef.current;
    previousFocusRef.current = null;
    if (prev && prev.isConnected) {
      window.setTimeout(() => prev.focus(), 0);
    }
  }, []);

  const toggleDrawer = useCallback(() => {
    if (openRef.current) {
      closeDrawer();
    } else {
      openDrawer();
    }
  }, [closeDrawer, openDrawer]);

  const handleSendText = useCallback(
    (rawText: string) => {
      const clean = rawText.trim();
      if (!clean || !isOnline || isBusy) return;
      clearError();
      setInputValue('');
      void sendMessage({ text: clean });
      // Clear attached quote chip after dispatching so next message stays clean
      if (attachedQuoteRef.current) {
        window.setTimeout(() => setAttachedQuote(null), 50);
      }
    },
    [clearError, isBusy, isOnline, sendMessage],
  );

  // Subscribe to toggle-chat and window quote events
  useEffect(() => {
    const unsubToggle = workspaceBus.on('mochi:toggle-chat', (payload) => {
      const nextOpen =
        typeof payload.open === 'boolean' ? payload.open : !openRef.current;

      if (payload.quote && payload.quote.trim()) {
        setAttachedQuote({ quote: payload.quote.trim().slice(0, 1500) });
      }

      if (nextOpen) {
        openDrawer();
        if (payload.prompt && payload.prompt.trim()) {
          const cleanPrompt = payload.prompt.trim();
          const autoDispatch =
            (payload.source === 'nudge' ||
              payload.source === 'context-menu' ||
              payload.source === 'bubble') &&
            navigator.onLine;
          if (autoDispatch) {
            window.setTimeout(() => {
              void sendMessage({ text: cleanPrompt });
            }, 20);
          } else {
            setInputValue(cleanPrompt);
          }
        }
      } else {
        closeDrawer();
      }
    });

    const onQuoteEvent = (event: Event) => {
      const stored = readStoredQuote();
      if (stored) {
        setAttachedQuote(stored);
        openDrawer();
        return;
      }

      const custom = event as CustomEvent<{ quote?: unknown; title?: unknown }>;
      const quote =
        typeof custom.detail?.quote === 'string'
          ? custom.detail.quote.trim().slice(0, 1500)
          : '';
      if (quote) {
        setAttachedQuote({
          quote,
          title:
            typeof custom.detail?.title === 'string'
              ? custom.detail.title
              : undefined,
        });
        openDrawer();
      }
    };

    window.addEventListener('mochi:quote', onQuoteEvent);
    return () => {
      unsubToggle();
      window.removeEventListener('mochi:quote', onQuoteEvent);
    };
  }, [closeDrawer, openDrawer, sendMessage]);

  // Global Cmd/Ctrl+J toggle
  useHotkey(
    'mod+j',
    () => {
      toggleDrawer();
    },
    { allowInInput: true },
  );

  const startNewThread = useCallback(() => {
    if (isBusy) stop();
    clearError();
    const nextId = crypto.randomUUID();
    setThreadId(nextId);
    threadIdRef.current = nextId;
    setMessages([]);
    setInputValue('');
    setAttachedQuote(null);
    window.setTimeout(() => composerRef.current?.focus(), 0);
  }, [clearError, isBusy, setMessages, stop]);

  // Cmd/Ctrl+Shift+J starts a fresh thread when drawer is open
  useHotkey(
    'mod+shift+j',
    () => {
      startNewThread();
    },
    { enabled: isOpen, allowInInput: true },
  );

  // Escape dismissal (popover first, then drawer with focus restore)
  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (contextPopoverOpen) {
        setContextPopoverOpen(false);
        return;
      }
      closeDrawer();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeDrawer, contextPopoverOpen, isOpen]);

  // Close context popover on outside pointer click
  useEffect(() => {
    if (!contextPopoverOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        contextPopoverRef.current &&
        event.target instanceof Node &&
        !contextPopoverRef.current.contains(event.target)
      ) {
        setContextPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [contextPopoverOpen]);

  // Scroll log to newest message smoothly while open
  useEffect(() => {
    if (!isOpen) return;
    logEndRef.current?.scrollIntoView({ block: 'end' });
  }, [isOpen, messages, status]);

  // Auto-grow composer height up to 112px without stray scrollbar when empty
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(112, Math.max(40, el.scrollHeight))}px`;
    el.style.overflowY = el.scrollHeight > 112 ? 'auto' : 'hidden';
  }, [inputValue, isOpen]);

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSendText(inputValue);
    }
  };

  const handleOfflineBrainstormCopy = async () => {
    const note = headerContext?.fullActiveNote;
    if (!note) return;
    const prompt = buildBrainstormPrompt({
      title: note.title,
      kind: note.kind,
      tags: note.tags,
      content: note.contentMarkdown,
      selection: attachedQuote?.quote ?? null,
      scope: attachedQuote?.quote ? 'selection' : 'full',
      goal: 'deep_dive',
    });
    const ok = await copyTextToClipboard(prompt);
    await mutateLocal('notes', note.id, (prev, now) => {
      if (!prev) throw new Error('Note missing');
      return {
        ...prev,
        lastBrainstormPrompt: prompt.slice(0, 50_000),
        lastBrainstormAt: now,
        updatedAt: now,
      };
    }).catch(() => {});
    toast({
      message: ok
        ? 'Prompt copied with note context.'
        : 'Could not access clipboard.',
      tone: ok ? 'default' : 'warn',
    });
  };

  const quickChips = getQuickChips(pageKind);
  const pillText = pausePageContext
    ? MOCHI_UI_COPY.contextPausedPill
    : (headerContext?.pillLabel ?? 'Desk');
  const charCountLabel = (headerContext?.serializedChars ?? 0).toLocaleString(
    'en-US',
  );

  return (
    <AnimatePresence>
      {isOpen ? (
        <m.aside
          ref={drawerRef}
          key="mochi-chat-drawer"
          role="dialog"
          aria-label={MOCHI_UI_COPY.dialogLabel}
          aria-modal="false"
          initial={{ opacity: 0, scale: 0.96, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 8 }}
          transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
          style={{
            bottom: 'calc(var(--ledge-height) + 84px)',
            width: 'min(384px, calc(100vw - 32px))',
            maxHeight: 'min(520px, calc(100dvh - var(--ledge-height) - 148px))',
            transformOrigin: 'bottom right',
          }}
          className="chat-drawer pixel-chat-frame fixed right-4 left-4 mx-auto z-[var(--z-chat-drawer)] flex flex-col overflow-hidden sm:right-5 sm:left-auto sm:mx-0"
        >
          {/* Compact 40px Header (R13, R17) */}
          <header className="relative flex h-[40px] shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-glass)] px-2.5">
            <div className="flex min-w-0 items-center gap-2">
              {mochiHeadUrl ? (
                <Image
                  src={mochiHeadUrl}
                  alt=""
                  width={16}
                  height={16}
                  unoptimized
                  aria-hidden="true"
                  className="pixel-art block h-[16px] w-[16px] shrink-0 select-none"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="block h-[16px] w-[16px] shrink-0"
                />
              )}
              <span className="font-pixel text-[12px] leading-none tracking-[0.04em] text-[var(--ink-primary)]">
                {MOCHI_UI_COPY.assistantName}
              </span>

              <div className="relative min-w-0" ref={contextPopoverRef}>
                <button
                  type="button"
                  onClick={() => setContextPopoverOpen((prev) => !prev)}
                  aria-expanded={contextPopoverOpen}
                  title={pillText}
                  className={`inline-flex h-6 max-w-[156px] items-center gap-1.5 rounded-[4px] border px-2 text-[11.5px] font-medium transition-colors duration-[120ms] ${
                    pausePageContext
                      ? 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--ink-muted)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--ink-secondary)] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      pausePageContext
                        ? 'bg-[var(--ink-muted)]'
                        : 'bg-[var(--accent-lamp)]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{pillText}</span>
                </button>

                {contextPopoverOpen ? (
                  <div
                    role="region"
                    aria-label="Page context details"
                    className="popover absolute top-[30px] left-0 z-[var(--z-popover)] w-[228px] rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-3 shadow-[0_12px_32px_rgba(0,0,0,0.72)]"
                  >
                    <p className="tnum font-mono text-[11px] text-[var(--ink-muted)]">
                      {pausePageContext
                        ? '0 chars · Page context paused'
                        : `${charCountLabel} chars · ${MOCHI_UI_COPY.readOnlyContextMeta}`}
                    </p>
                    <label className="mt-2.5 flex cursor-pointer items-center justify-between gap-2 text-[12.5px] text-[var(--ink-primary)]">
                      <span>{MOCHI_UI_COPY.pauseContextLabel}</span>
                      <input
                        type="checkbox"
                        checked={pausePageContext}
                        onChange={(e) => setPausePageContext(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-[var(--border-default)] accent-[var(--accent-lamp)]"
                      />
                    </label>
                  </div>
                ) : null}
              </div>
            </div>

            <TooltipGroup delay={300} closeDelay={80}>
              <div className="flex shrink-0 items-center gap-1">
                <AppTooltip
                  content="New thread"
                  shortcut={formatShortcut('Mod+Shift+J', isMac)}
                  side="bottom"
                >
                  <button
                    type="button"
                    onClick={startNewThread}
                    aria-label="New thread"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] transition-colors duration-[120ms] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                  >
                    <SquarePen size={15} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </AppTooltip>
                <AppTooltip content="Close" shortcut="Esc" side="bottom">
                  <button
                    type="button"
                    onClick={closeDrawer}
                    aria-label={MOCHI_UI_COPY.closeLabel}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--ink-secondary)] transition-colors duration-[120ms] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                  >
                    <X size={15} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </AppTooltip>
              </div>
            </TooltipGroup>
          </header>

          {/* Message Log */}
          <div
            role="log"
            aria-live="polite"
            aria-relevant="additions text"
            data-lenis-prevent
            className="min-h-[160px] flex-1 space-y-3 overflow-x-hidden overflow-y-auto px-3.5 py-3"
          >
            {messages.length === 0 ? (
              <div className="space-y-1.5">
                <div className="text-[11.5px] font-medium text-[var(--ink-muted)]">
                  {MOCHI_UI_COPY.assistantName} · Just now
                </div>
                <p className="text-[14.5px] leading-[1.48] text-[var(--ink-primary)]">
                  {MOCHI_UI_COPY.emptyGreeting}
                </p>
              </div>
            ) : (
              messages.map((message) => {
                const isUser = message.role === 'user';
                return (
                  <div
                    key={message.id}
                    className={isUser ? 'flex justify-end' : 'space-y-1'}
                  >
                    {isUser ? (
                      <div className="min-w-0 max-w-[85%] overflow-hidden rounded-[4px] border border-[var(--border-subtle)] bg-[var(--accent-collar)] px-3 py-2 text-[14px] leading-[1.46] text-[var(--ink-primary)] [overflow-wrap:anywhere]">
                        {message.parts.map((part, idx) =>
                          part.type === 'text' ? (
                            <p
                              key={idx}
                              className="whitespace-pre-wrap [overflow-wrap:anywhere]"
                            >
                              {part.text}
                            </p>
                          ) : null,
                        )}
                      </div>
                    ) : (
                      <div className="min-w-0 space-y-1 text-[var(--ink-primary)] [overflow-wrap:anywhere]">
                        {message.parts.map((part, idx) => {
                          if (part.type === 'text') {
                            if (!part.text.trim()) return null;
                            return (
                              <MochiMarkdownText
                                key={`${message.id}-text-${idx}`}
                                text={part.text}
                              />
                            );
                          }

                          if (part.type === 'tool-petReaction') {
                            // Handled silently in onToolCall; keep transcript quiet
                            return null;
                          }

                          if (part.type === 'tool-tidyNote') {
                            return (
                              <TidyNoteToolCard
                                key={part.toolCallId}
                                state={part.state}
                                input={part.input}
                                output={
                                  part.state === 'output-available'
                                    ? part.output
                                    : undefined
                                }
                                onResult={(output) => {
                                  void addToolOutput({
                                    tool: 'tidyNote',
                                    toolCallId: part.toolCallId,
                                    output,
                                  });
                                }}
                              />
                            );
                          }

                          if (part.type === 'tool-offerCalendarTask') {
                            return (
                              <OfferCalendarTaskCard
                                key={part.toolCallId}
                                toolCallId={part.toolCallId}
                                state={part.state}
                                input={part.input}
                                output={
                                  part.state === 'output-available'
                                    ? part.output
                                    : undefined
                                }
                                onResult={(output) => {
                                  void addToolOutput({
                                    tool: 'offerCalendarTask',
                                    toolCallId: part.toolCallId,
                                    output,
                                  });
                                }}
                              />
                            );
                          }

                          if (part.type === 'tool-craftBrainstormPrompt') {
                            return (
                              <BrainstormPromptToolCard
                                key={part.toolCallId}
                                state={part.state}
                                input={part.input}
                                output={
                                  part.state === 'output-available'
                                    ? part.output
                                    : undefined
                                }
                                activeNoteMeta={activeNoteMeta}
                                onResult={(output) => {
                                  void addToolOutput({
                                    tool: 'craftBrainstormPrompt',
                                    toolCallId: part.toolCallId,
                                    output,
                                  });
                                }}
                              />
                            );
                          }

                          if (part.type === 'tool-deskHelper') {
                            return (
                              <DeskHelperChip
                                key={part.toolCallId}
                                state={part.state}
                                input={part.input}
                                output={
                                  part.state === 'output-available'
                                    ? part.output
                                    : undefined
                                }
                                onResult={(output) => {
                                  void addToolOutput({
                                    tool: 'deskHelper',
                                    toolCallId: part.toolCallId,
                                    output,
                                  });
                                }}
                              />
                            );
                          }

                          return null;
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {isBusy ? (
              <div className="inline-flex items-center gap-1.5 pt-1 text-[12px] text-[var(--ink-muted)]">
                <span
                  className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-lamp)]"
                  aria-hidden="true"
                />
                <span>Mochi is typing</span>
              </div>
            ) : null}

            {!isOnline ? (
              <div className="rounded-[6px] border border-[var(--border-warm)] bg-[var(--state-warn-bg)] p-2.5 text-[12.5px] leading-[1.45] text-[var(--ink-primary)]">
                <p>{MOCHI_UI_COPY.offlineNotice}</p>
                {headerContext?.fullActiveNote ? (
                  <button
                    type="button"
                    onClick={() => void handleOfflineBrainstormCopy()}
                    className="mt-2 inline-flex h-7 items-center gap-1.5 rounded-[5px] bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-[120ms] hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
                  >
                    <Copy size={12} strokeWidth={2} aria-hidden="true" />
                    <span>Copy brainstorm prompt</span>
                  </button>
                ) : null}
              </div>
            ) : error ? (
              <div className="rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-inset)] p-2.5 text-[12.5px] leading-[1.45] text-[var(--ink-secondary)]">
                <p>{MOCHI_UI_COPY.errorNotice}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      clearError();
                      void regenerate();
                    }}
                    className="inline-flex h-7 items-center gap-1.5 rounded-[5px] bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-[120ms] hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
                  >
                    <RotateCcw size={12} strokeWidth={2} aria-hidden="true" />
                    <span>{MOCHI_UI_COPY.retryLabel}</span>
                  </button>
                  {headerContext?.fullActiveNote ? (
                    <button
                      type="button"
                      onClick={() => void handleOfflineBrainstormCopy()}
                      className="inline-flex h-7 items-center gap-1.5 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] transition-colors duration-[120ms] hover:border-[var(--border-warm)] active:scale-[0.97]"
                    >
                      <Copy size={12} strokeWidth={1.75} aria-hidden="true" />
                      <span>Copy brainstorm prompt</span>
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div ref={logEndRef} />
          </div>

          {/* Contextual Quick Chips (shown when thread is empty and online) */}
          {messages.length === 0 && isOnline ? (
            <div className="flex flex-wrap gap-1.5 border-t border-[var(--border-subtle)] px-3 pt-2.5">
              {quickChips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => handleSendText(chip.prompt)}
                  className="rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-[120ms] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          ) : null}

          {/* Attached Quote Chip */}
          {attachedQuote ? (
            <div className="mx-3 mt-2 flex items-center justify-between gap-2 rounded-[5px] border border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] px-2.5 py-1.5 text-[12px] text-[var(--ink-primary)]">
              <div className="flex min-w-0 items-center gap-1.5">
                <Quote
                  size={12}
                  strokeWidth={1.75}
                  className="shrink-0 text-[var(--accent-lamp)]"
                  aria-hidden="true"
                />
                <span className="tnum truncate">
                  Quote attached · {attachedQuote.quote.length.toLocaleString('en-US')} chars
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAttachedQuote(null)}
                aria-label="Remove attached quote"
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
              >
                <X size={12} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          ) : null}

          {/* Composer (R13: send swaps cleanly to stop while streaming) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendText(inputValue);
            }}
            className="flex min-h-[44px] shrink-0 items-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-glass)] p-2.5"
          >
            <textarea
              ref={composerRef}
              rows={1}
              data-lenis-prevent
              disabled={!isOnline}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder={
                isOnline
                  ? MOCHI_UI_COPY.composerPlaceholder
                  : 'Offline · local desk ready'
              }
              aria-label="Message Mochi"
              className="max-h-[112px] min-h-[40px] flex-1 resize-none rounded-[6px] border border-[var(--border-interactive)] bg-[var(--bg-inset)] px-3 py-2 text-[14px] leading-[1.4] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none disabled:opacity-55"
            />
            <TooltipGroup delay={300} closeDelay={80}>
              {isBusy ? (
                <AppTooltip content="Stop generating" side="top">
                  <button
                    type="button"
                    onClick={() => stop()}
                    aria-label="Stop generating"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-warm)] bg-[var(--bg-elevated)] text-[var(--accent-lamp)] transition-[background-color,transform] duration-[120ms] hover:bg-[var(--accent-lamp-soft)] active:scale-[0.97]"
                  >
                    <Square size={13} strokeWidth={2.2} aria-hidden="true" />
                  </button>
                </AppTooltip>
              ) : (
                <AppTooltip content="Send message" shortcut="Enter" side="top">
                  <button
                    type="submit"
                    disabled={!isOnline || !inputValue.trim()}
                    aria-label="Send message"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent-lamp)] text-[var(--ink-on-lamp)] transition-[background-color,transform] duration-[120ms] hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97] disabled:cursor-default disabled:opacity-40"
                  >
                    <ArrowUp size={16} strokeWidth={2.2} aria-hidden="true" />
                  </button>
                </AppTooltip>
              )}
            </TooltipGroup>
          </form>
        </m.aside>
      ) : null}
    </AnimatePresence>
  );
}
