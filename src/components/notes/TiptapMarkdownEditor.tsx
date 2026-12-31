'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
} from 'react';
import { EditorState } from '@tiptap/pm/state';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from '@tiptap/extension-table';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Markdown } from '@tiptap/markdown';
import {
  Bold,
  CheckSquare,
  Code,
  Italic,
  Link2,
  Sparkles,
} from 'lucide-react';
import { FormattingToolbar } from '@/components/notes/FormattingToolbar';
import {
  SlashCommandMenu,
  buildNoteLinkItems,
  buildSlashCommands,
  type LinkableNoteOption,
  type SlashCommandItem,
} from '@/components/notes/SlashCommandMenu';
import { validateSafeHttpUrl } from '@/components/notes/note-utils';
import { serializeCleanTiptapMarkdown } from '@/lib/text/clean-markdown';

export type EditorMode = 'write' | 'source' | 'read';

export interface TiptapEditorHandle {
  flush: () => string;
  switchDocument: (nextDocKey: string, nextMarkdown: string) => void;
}

export function createFreshEditorState(state: EditorState): EditorState {
  return EditorState.create({
    doc: state.doc,
    schema: state.schema,
    plugins: state.plugins,
  });
}

export interface TiptapMarkdownEditorProps {
  value: string;
  onChange: (markdown: string) => void;
  mode: EditorMode;
  externalRevision?: number;
  measurePx?: number;
  placeholder?: string;
  onSelectionChange?: (selectedText: string) => void;
  onAskMochi?: (selectedText: string) => void;
  onCreateTask?: (selectedText: string) => void;
  onSlashTidy?: () => void;
  onSlashBrainstorm?: () => void;
  linkableNotes?: LinkableNoteOption[];
  currentNoteId?: string;
  onNavigateInternalLink?: (href: string) => void;
  onBlur?: () => void;
  showToolbar?: boolean;
  editorRefCallback?: (flush: () => string) => void;
  handleRef?: MutableRefObject<TiptapEditorHandle | null>;
  focusTrigger?: number;
  className?: string;
}

interface FloatingMenuState {
  open: boolean;
  kind: 'slash' | 'wiki';
  query: string;
  from: number;
  to: number;
  top: number;
  left: number;
  selectedIndex: number;
}

const INITIAL_MENU_STATE: FloatingMenuState = {
  open: false,
  kind: 'slash',
  query: '',
  from: 0,
  to: 0,
  top: 0,
  left: 0,
  selectedIndex: 0,
};

const INTERNAL_NOTE_HREF_RE = /^\/notes\/[a-zA-Z0-9_-]+$/;
const WIKI_LINK_TRIGGER_RE = /\[\[([^\[\]\n]{0,40})$/;

const PROSEMIRROR_CLASS = [
  'tiptap-note-body ProseMirror min-h-[340px] w-full outline-none',
  'text-[16px] leading-[1.62] text-[var(--ink-primary)]',
  '[&_p]:mb-[1.05rem] [&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:text-[var(--ink-muted)] [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]',
  '[&_h1]:mt-6 [&_h1]:mb-3 [&_h1]:font-serif [&_h1]:text-[28px] [&_h1]:leading-[1.22] [&_h1]:font-semibold [&_h1]:tracking-[-0.022em] [&_h1]:text-[var(--ink-primary)]',
  '[&_h2]:mt-[1.6em] [&_h2]:mb-2 [&_h2]:font-serif [&_h2]:text-[22px] [&_h2]:leading-[1.3] [&_h2]:font-semibold [&_h2]:tracking-[-0.015em] [&_h2]:text-[var(--ink-primary)]',
  '[&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:font-serif [&_h3]:text-[18.4px] [&_h3]:leading-[1.35] [&_h3]:font-medium [&_h3]:tracking-[-0.01em] [&_h3]:text-[var(--ink-primary)]',
  '[&_a]:text-[var(--accent-lamp)] [&_a]:underline [&_a]:decoration-[rgba(242,184,102,0.45)] [&_a]:underline-offset-2 [&_a:hover]:decoration-[var(--accent-lamp)] [&_a[href^="/notes/"]]:cursor-pointer',
  '[&_strong]:font-semibold [&_strong]:text-[var(--ink-primary)]',
  '[&_em]:italic',
  '[&_s]:text-[var(--ink-muted)] [&_s]:line-through',
  '[&_code]:rounded-[4px] [&_code]:border [&_code]:border-[var(--border-subtle)] [&_code]:bg-[var(--bg-inset)] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.875em] [&_code]:text-[var(--accent-lamp)]',
  '[&_pre]:my-4 [&_pre]:overflow-x-auto [&_pre]:rounded-[8px] [&_pre]:border [&_pre]:border-[var(--border-subtle)] [&_pre]:bg-[var(--bg-inset)] [&_pre]:p-4 [&_pre]:font-mono [&_pre]:text-[13.5px] [&_pre]:leading-[1.6] [&_pre]:text-[var(--ink-primary)] [&_pre_code]:border-0 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-[inherit]',
  '[&_blockquote]:my-4 [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--border-warm)] [&_blockquote]:pl-4 [&_blockquote]:text-[var(--ink-secondary)] [&_blockquote]:italic',
  '[&_hr]:my-6 [&_hr]:border-0 [&_hr]:border-t [&_hr]:border-[var(--border-subtle)]',
  '[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ul_li]:mb-1.5',
  '[&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol_li]:mb-1.5',
  '[&_ul[data-type="taskList"]]:my-3 [&_ul[data-type="taskList"]]:list-none [&_ul[data-type="taskList"]]:pl-1',
  '[&_ul[data-type="taskList"]_li]:mb-2 [&_ul[data-type="taskList"]_li]:flex [&_ul[data-type="taskList"]_li]:items-start [&_ul[data-type="taskList"]_li]:gap-2.5',
  '[&_ul[data-type="taskList"]_li>label]:mt-[3px] [&_ul[data-type="taskList"]_li>label]:flex [&_ul[data-type="taskList"]_li>label]:shrink-0 [&_ul[data-type="taskList"]_li>label]:items-center',
  '[&_ul[data-type="taskList"]_li>label>input[type="checkbox"]]:h-[15px] [&_ul[data-type="taskList"]_li>label>input[type="checkbox"]]:w-[15px] [&_ul[data-type="taskList"]_li>label>input[type="checkbox"]]:cursor-pointer [&_ul[data-type="taskList"]_li>label>input[type="checkbox"]]:accent-[var(--accent-lamp)]',
  '[&_ul[data-type="taskList"]_li>div]:min-w-0 [&_ul[data-type="taskList"]_li>div]:flex-1 [&_ul[data-type="taskList"]_li>div>p]:mb-0',
  '[&_ul[data-type="taskList"]_li[data-checked="true"]>div]:text-[var(--ink-muted)] [&_ul[data-type="taskList"]_li[data-checked="true"]>div]:line-through',
  '[&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_table]:overflow-hidden [&_table]:rounded-[6px] [&_table]:border [&_table]:border-[var(--border-default)] [&_table]:text-[14px]',
  '[&_th]:border [&_th]:border-[var(--border-default)] [&_th]:bg-[var(--bg-inset)] [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold [&_th]:text-[var(--ink-primary)]',
  '[&_td]:border [&_td]:border-[var(--border-subtle)] [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_td]:text-[var(--ink-secondary)]',
].join(' ');

export function TiptapMarkdownEditor({
  value,
  onChange,
  mode,
  externalRevision = 0,
  measurePx = 680,
  placeholder = 'Write Markdown or type / for commands',
  onSelectionChange,
  onAskMochi,
  onCreateTask,
  onSlashTidy,
  onSlashBrainstorm,
  linkableNotes,
  currentNoteId,
  onNavigateInternalLink,
  onBlur,
  showToolbar = true,
  editorRefCallback,
  handleRef,
  focusTrigger = 0,
  className = '',
}: TiptapMarkdownEditorProps) {
  const [bubbleLinkOpen, setBubbleLinkOpen] = useState(false);
  const [bubbleLinkUrl, setBubbleLinkUrl] = useState('');
  const [menu, setMenu] = useState<FloatingMenuState>(INITIAL_MENU_STATE);

  const modeRef = useRef<EditorMode>(mode);
  const prevModeRef = useRef<EditorMode>(mode);
  const activeDocKeyRef = useRef<string | null>(null);
  const lastEmittedRef = useRef<string>(value);
  const latestValueRef = useRef<string>(value);
  const lastAppliedRevisionRef = useRef<number>(externalRevision);
  const openLinkFnRef = useRef<(() => void) | null>(null);
  const onChangeRef = useRef(onChange);
  const onSelectionChangeRef = useRef(onSelectionChange);
  const onSlashTidyRef = useRef(onSlashTidy);
  const onSlashBrainstormRef = useRef(onSlashBrainstorm);
  const hasLinkableNotesRef = useRef(Boolean(linkableNotes));
  const menuRef = useRef(menu);
  const menuItemsRef = useRef<SlashCommandItem[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const prevFocusTriggerRef = useRef(focusTrigger);

  useEffect(() => {
    onChangeRef.current = onChange;
    onSelectionChangeRef.current = onSelectionChange;
    onSlashTidyRef.current = onSlashTidy;
    onSlashBrainstormRef.current = onSlashBrainstorm;
    hasLinkableNotesRef.current = Boolean(linkableNotes);
    menuRef.current = menu;
    modeRef.current = mode;
  });

  const allSlashItems = useMemo(
    () =>
      buildSlashCommands({
        includeTidy: Boolean(onSlashTidy),
        includeBrainstorm: Boolean(onSlashBrainstorm),
        includeLinkNote: Boolean(linkableNotes),
      }),
    [onSlashTidy, onSlashBrainstorm, linkableNotes],
  );

  const activeMenuItems = useMemo(() => {
    if (menu.kind === 'wiki') {
      return buildNoteLinkItems(linkableNotes ?? [], menu.query, currentNoteId);
    }
    const q = menu.query.trim().toLowerCase();
    if (!q) return allSlashItems;
    return allSlashItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.includes(q)),
    );
  }, [allSlashItems, currentNoteId, linkableNotes, menu.kind, menu.query]);

  useEffect(() => {
    menuItemsRef.current = activeMenuItems;
  }, [activeMenuItems]);

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        link: false,
      }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        isAllowedUri: (url, ctx) =>
          INTERNAL_NOTE_HREF_RE.test(url) ||
          (/^https?:\/\//i.test(url) && ctx.defaultValidate(url)),
        validate: (href) =>
          /^https?:\/\//i.test(href) || INTERNAL_NOTE_HREF_RE.test(href),
      }),
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      Table.configure({
        resizable: false,
      }),
      TableRow,
      TableCell,
      TableHeader,
      Placeholder.configure({
        placeholder,
      }),
      Markdown,
    ],
    [placeholder],
  );

  const runMenuItem = useCallback(
    (
      item: SlashCommandItem,
      menuKind: 'slash' | 'wiki',
      activeEditor: Editor | null,
      fromPos: number,
      toPos: number,
    ) => {
      if (!activeEditor) return;

      if (menuKind === 'wiki') {
        const safeLabel =
          (item.label.trim() || 'Untitled note').replace(/[\[\]]/g, '') ||
          'Untitled note';
        activeEditor
          .chain()
          .focus()
          .deleteRange({ from: fromPos, to: toPos })
          .insertContent([
            {
              type: 'text',
              text: safeLabel,
              marks: [
                {
                  type: 'link',
                  attrs: {
                    href: `/notes/${item.id}`,
                    target: null,
                    rel: null,
                  },
                },
              ],
            },
            { type: 'text', text: ' ' },
          ])
          .run();
        setMenu(INITIAL_MENU_STATE);
        return;
      }

      if (item.id === 'link-note') {
        activeEditor
          .chain()
          .focus()
          .deleteRange({ from: fromPos, to: toPos })
          .insertContent('[[')
          .run();
        return;
      }

      activeEditor
        .chain()
        .focus()
        .deleteRange({ from: fromPos, to: toPos })
        .run();

      switch (item.id) {
        case 'h1':
          activeEditor.chain().focus().toggleHeading({ level: 1 }).run();
          break;
        case 'h2':
          activeEditor.chain().focus().toggleHeading({ level: 2 }).run();
          break;
        case 'h3':
          activeEditor.chain().focus().toggleHeading({ level: 3 }).run();
          break;
        case 'checklist':
          activeEditor.chain().focus().toggleTaskList().run();
          break;
        case 'callout':
          activeEditor.chain().focus().toggleBlockquote().run();
          break;
        case 'code':
          activeEditor.chain().focus().toggleCodeBlock().run();
          break;
        case 'table':
          activeEditor
            .chain()
            .focus()
            .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
            .run();
          break;
        case 'divider':
          activeEditor.chain().focus().setHorizontalRule().run();
          break;
        case 'tidy':
          onSlashTidyRef.current?.();
          break;
        case 'brainstorm':
          onSlashBrainstormRef.current?.();
          break;
      }

      setMenu(INITIAL_MENU_STATE);
    },
    [],
  );

  const editor = useEditor({
    extensions,
    content: value,
    contentType: 'markdown',
    immediatelyRender: false,
    editable: mode === 'write',
    editorProps: {
      attributes: {
        class: PROSEMIRROR_CLASS,
        spellcheck: 'true',
      },
      handleKeyDown: (_view, event) => {
        // Intercept Mod+Shift+K for inline link popover (avoids stealing Mod+K command palette).
        if (
          (event.metaKey || event.ctrlKey) &&
          event.shiftKey &&
          !event.altKey &&
          event.key.toLowerCase() === 'k'
        ) {
          event.preventDefault();
          openLinkFnRef.current?.();
          return true;
        }

        const currentMenu = menuRef.current;
        const items = menuItemsRef.current;
        if (currentMenu.open) {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setMenu(INITIAL_MENU_STATE);
            return true;
          }
          if (items.length > 0) {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setMenu((prev) => ({
                ...prev,
                selectedIndex: (prev.selectedIndex + 1) % items.length,
              }));
              return true;
            }
            if (event.key === 'ArrowUp') {
              event.preventDefault();
              setMenu((prev) => ({
                ...prev,
                selectedIndex: (prev.selectedIndex - 1 + items.length) % items.length,
              }));
              return true;
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              const safeIdx = Math.min(currentMenu.selectedIndex, items.length - 1);
              const picked = items[safeIdx] ?? items[0];
              if (picked) {
                runMenuItem(
                  picked,
                  currentMenu.kind,
                  editor,
                  currentMenu.from,
                  currentMenu.to,
                );
              }
              return true;
            }
          }
        }
        return false;
      },
    },
    onUpdate: ({ editor: activeEditor }) => {
      if (modeRef.current === 'source') return;
      const md = serializeCleanTiptapMarkdown(activeEditor.getMarkdown());
      lastEmittedRef.current = md;
      latestValueRef.current = md;
      onChangeRef.current(md);

      if (modeRef.current !== 'write') {
        setMenu(INITIAL_MENU_STATE);
        return;
      }

      const { selection } = activeEditor.state;
      if (!selection.empty) {
        setMenu(INITIAL_MENU_STATE);
        return;
      }
      const { $from } = selection;
      if (!$from.parent.isTextblock || $from.parent.type.name === 'codeBlock') {
        setMenu(INITIAL_MENU_STATE);
        return;
      }
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\n', ' ');

      // 1. Detect `[[` wiki-link trigger anywhere in non-code text
      if (hasLinkableNotesRef.current && !activeEditor.isActive('code')) {
        const wikiMatch = WIKI_LINK_TRIGGER_RE.exec(textBefore);
        if (wikiMatch) {
          const from = $from.pos - wikiMatch[0].length;
          const to = $from.pos;
          const coords = activeEditor.view.coordsAtPos($from.pos);
          const top = Math.min(window.innerHeight - 300, Math.max(88, coords.bottom + 6));
          const left = Math.min(window.innerWidth - 264, Math.max(16, coords.left));
          const nextQuery = wikiMatch[1] ?? '';
          setMenu((prev) => ({
            open: true,
            kind: 'wiki',
            query: nextQuery,
            from,
            to,
            top,
            left,
            selectedIndex:
              prev.open && prev.kind === 'wiki' && prev.query === nextQuery
                ? prev.selectedIndex
                : 0,
          }));
          return;
        }
      }

      // 2. Detect `/` slash command trigger at start of a paragraph block
      if ($from.parent.type.name === 'paragraph') {
        const slashMatch = /^\/([a-zA-Z0-9 ]{0,24})$/.exec(textBefore);
        if (slashMatch) {
          const from = $from.start();
          const to = $from.pos;
          const coords = activeEditor.view.coordsAtPos($from.pos);
          const top = Math.min(window.innerHeight - 300, Math.max(88, coords.bottom + 6));
          const left = Math.min(window.innerWidth - 264, Math.max(16, coords.left));
          const nextQuery = slashMatch[1] ?? '';
          setMenu((prev) => ({
            open: true,
            kind: 'slash',
            query: nextQuery,
            from,
            to,
            top,
            left,
            selectedIndex:
              prev.open && prev.kind === 'slash' && prev.query === nextQuery
                ? prev.selectedIndex
                : 0,
          }));
          return;
        }
      }

      if (menuRef.current.open) {
        setMenu(INITIAL_MENU_STATE);
      }
    },
    onSelectionUpdate: ({ editor: activeEditor }) => {
      const { from, to, empty } = activeEditor.state.selection;
      if (empty) {
        onSelectionChangeRef.current?.('');
        setBubbleLinkOpen(false);
        return;
      }
      const selected = activeEditor.state.doc.textBetween(from, to, '\n').trim();
      onSelectionChangeRef.current?.(selected);
    },
    onBlur: () => {
      // Allow mouse click on floating menu option before dismissing.
      window.setTimeout(() => {
        setMenu((prev) => (prev.open ? INITIAL_MENU_STATE : prev));
      }, 120);
      onBlur?.();
    },
  });

  // Expose synchronous flush getter and imperative document switch handle so
  // parent can flush the outgoing note BEFORE ProseMirror loads the incoming note.
  useEffect(() => {
    const flush = () => {
      if (modeRef.current === 'source') {
        return latestValueRef.current;
      }
      if (editor && !editor.isDestroyed) {
        return serializeCleanTiptapMarkdown(editor.getMarkdown());
      }
      return lastEmittedRef.current;
    };

    const switchDocument = (nextDocKey: string, nextMarkdown: string) => {
      activeDocKeyRef.current = nextDocKey;
      lastEmittedRef.current = nextMarkdown;
      latestValueRef.current = nextMarkdown;
      if (editor && !editor.isDestroyed) {
        editor.commands.setContent(nextMarkdown, {
          contentType: 'markdown',
          emitUpdate: false,
        });
        const freshState = createFreshEditorState(editor.state);
        editor.view.updateState(freshState);
      }
      setMenu(INITIAL_MENU_STATE);
      setBubbleLinkOpen(false);
    };

    editorRefCallback?.(flush);

    if (handleRef) {
      handleRef.current = { flush, switchDocument };
      return () => {
        if (handleRef.current?.switchDocument === switchDocument) {
          handleRef.current = null;
        }
      };
    }
    return undefined;
  }, [editor, editorRefCallback, handleRef]);

  // Bidirectional mode switching.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const prevMode = prevModeRef.current;
    prevModeRef.current = mode;

    if (prevMode !== mode) {
      if (mode === 'source') {
        const md = serializeCleanTiptapMarkdown(editor.getMarkdown());
        const prevValue = latestValueRef.current;
        lastEmittedRef.current = md;
        latestValueRef.current = md;
        if (md !== prevValue) {
          onChangeRef.current(md);
        }
        window.setTimeout(() => textareaRef.current?.focus(), 0);
      } else {
        if (prevMode === 'source') {
          const next = latestValueRef.current;
          lastEmittedRef.current = next;
          editor.commands.setContent(next, {
            contentType: 'markdown',
            emitUpdate: false,
          });
        }
        editor.setEditable(mode === 'write');
      }
    } else {
      editor.setEditable(mode === 'write');
    }
  }, [editor, mode]);

  // Sync external value updates (e.g. remote sync, Tidy accept, Backup restore) without echoing active edits.
  useEffect(() => {
    const revisionChanged = externalRevision !== lastAppliedRevisionRef.current;
    if (value === lastEmittedRef.current) {
      if (revisionChanged) {
        lastAppliedRevisionRef.current = externalRevision;
      }
      return;
    }

    if (!revisionChanged && editor && !editor.isDestroyed && editor.isFocused) {
      return;
    }

    if (editor && !editor.isDestroyed && modeRef.current !== 'source') {
      if (
        !revisionChanged &&
        serializeCleanTiptapMarkdown(editor.getMarkdown()) === value
      ) {
        lastEmittedRef.current = value;
        latestValueRef.current = value;
        return;
      }
      lastEmittedRef.current = value;
      latestValueRef.current = value;
      lastAppliedRevisionRef.current = externalRevision;
      editor.commands.setContent(value, {
        contentType: 'markdown',
        emitUpdate: false,
      });
      return;
    }

    lastEmittedRef.current = value;
    latestValueRef.current = value;
    lastAppliedRevisionRef.current = externalRevision;
  }, [editor, value, externalRevision]);

  // Honor external focus requests (e.g. pressing Enter in Title input).
  useEffect(() => {
    if (focusTrigger === prevFocusTriggerRef.current) return;
    prevFocusTriggerRef.current = focusTrigger;
    if (mode === 'source') {
      textareaRef.current?.focus();
    } else if (editor && !editor.isDestroyed && mode === 'write') {
      editor.commands.focus('start');
    }
  }, [editor, focusTrigger, mode]);

  const handleSourceChange = (next: string) => {
    latestValueRef.current = next;
    lastEmittedRef.current = next;
    onChange(next);
  };

  const handleSourceSelection = () => {
    const el = textareaRef.current;
    if (!el) return;
    const selected = el.value.slice(el.selectionStart, el.selectionEnd).trim();
    onSelectionChange?.(selected);
  };

  const getCurrentSelectedText = (): string => {
    if (!editor) return '';
    const { from, to, empty } = editor.state.selection;
    if (empty) return '';
    return editor.state.doc.textBetween(from, to, '\n').trim();
  };

  const applyBubbleLink = () => {
    if (!editor) return;
    const trimmed = bubbleLinkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().unsetLink().run();
      setBubbleLinkOpen(false);
      return;
    }
    const valid = INTERNAL_NOTE_HREF_RE.test(trimmed)
      ? trimmed
      : validateSafeHttpUrl(trimmed);
    if (!valid) return;
    editor.chain().focus().extendMarkRange('link').setLink({ href: valid }).run();
    setBubbleLinkOpen(false);
  };

  const handleEditorContainerClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.defaultPrevented || !onNavigateInternalLink) {
      return;
    }
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const anchor = target.closest('a[href]');
    if (!(anchor instanceof HTMLAnchorElement)) return;
    const href = anchor.getAttribute('href') ?? '';
    if (!INTERNAL_NOTE_HREF_RE.test(href)) return;
    const selected = window.getSelection()?.toString();
    if (selected && selected.length > 0) return;
    event.preventDefault();
    onNavigateInternalLink(href);
  };

  const clampedSelectedIndex =
    activeMenuItems.length > 0
      ? Math.min(menu.selectedIndex, activeMenuItems.length - 1)
      : 0;

  return (
    <div className={`w-full ${className}`}>
      {showToolbar && mode === 'write' ? (
        <FormattingToolbar
          editor={editor}
          registerOpenLink={(opener) => {
            openLinkFnRef.current = opener;
          }}
        />
      ) : null}

      {mode === 'source' ? (
        <div
          className="mx-auto w-full px-6 pt-4 pb-[var(--bottom-safe-area)] sm:px-10"
          style={{ maxWidth: `${measurePx + 80}px` }}
        >
          <textarea
            ref={textareaRef}
            data-lenis-prevent
            aria-label="Markdown source editor"
            value={value}
            onChange={(e) => handleSourceChange(e.target.value)}
            onSelect={handleSourceSelection}
            onBlur={onBlur}
            spellCheck={false}
            placeholder={placeholder}
            className="min-h-[60vh] w-full resize-none rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-5 font-mono text-[14px] leading-[1.6] text-[var(--ink-primary)] [tab-size:2] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-default)] focus:outline-none"
          />
        </div>
      ) : (
        <div
          data-lenis-prevent
          onClick={handleEditorContainerClick}
          className="mx-auto w-full px-6 pt-4 pb-8 sm:px-10"
          style={{ maxWidth: `${measurePx + 80}px` }}
        >
          {editor ? (
            <BubbleMenu
              editor={editor}
              options={{ offset: 8, placement: 'top' }}
              shouldShow={({ editor: ed, state }) =>
                mode === 'write' && !state.selection.empty && ed.isEditable
              }
            >
              <div className="popover flex flex-wrap items-center gap-0.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-1 shadow-[0_12px_28px_rgba(0,0,0,0.72)] backdrop-blur-md">
                {bubbleLinkOpen ? (
                  <div className="flex items-center gap-1 px-1">
                    <input
                      type="url"
                      autoFocus
                      value={bubbleLinkUrl}
                      onChange={(e) => setBubbleLinkUrl(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          applyBubbleLink();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setBubbleLinkOpen(false);
                        }
                      }}
                      placeholder="https://..."
                      className="h-6 w-[180px] rounded border border-[var(--border-default)] bg-[var(--bg-inset)] px-2 font-mono text-[11.5px] text-[var(--ink-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={applyBubbleLink}
                      className="h-6 rounded bg-[var(--accent-lamp)] px-2 text-[11.5px] font-semibold text-[var(--ink-on-lamp)]"
                    >
                      Set
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      title="Bold"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editor.chain().focus().toggleBold().run()}
                      className={`inline-flex h-6 w-6 items-center justify-center rounded ${
                        editor.isActive('bold')
                          ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                          : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      <Bold size={13} strokeWidth={2} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      title="Italic"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editor.chain().focus().toggleItalic().run()}
                      className={`inline-flex h-6 w-6 items-center justify-center rounded ${
                        editor.isActive('italic')
                          ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                          : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      <Italic size={13} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      title="Inline code"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editor.chain().focus().toggleCode().run()}
                      className={`inline-flex h-6 w-6 items-center justify-center rounded ${
                        editor.isActive('code')
                          ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                          : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      <Code size={13} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      title="Link"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setBubbleLinkUrl(
                          (editor.getAttributes('link')?.href as string | undefined) ??
                            '',
                        );
                        setBubbleLinkOpen(true);
                      }}
                      className={`inline-flex h-6 w-6 items-center justify-center rounded ${
                        editor.isActive('link')
                          ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                          : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      <Link2 size={13} strokeWidth={1.75} aria-hidden="true" />
                    </button>

                    {onAskMochi || onCreateTask ? (
                      <span
                        className="mx-0.5 h-3.5 w-px bg-[var(--border-subtle)]"
                        aria-hidden="true"
                      />
                    ) : null}

                    {onAskMochi ? (
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          const selected = getCurrentSelectedText();
                          if (selected) onAskMochi(selected);
                        }}
                        className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] font-medium text-[var(--accent-lamp)] hover:bg-[var(--accent-lamp-soft)]"
                      >
                        <Sparkles size={12} strokeWidth={1.75} aria-hidden="true" />
                        <span>Ask Mochi</span>
                      </button>
                    ) : null}

                    {onCreateTask ? (
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          const selected = getCurrentSelectedText();
                          if (selected) onCreateTask(selected);
                        }}
                        className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
                      >
                        <CheckSquare size={12} strokeWidth={1.75} aria-hidden="true" />
                        <span>Create task</span>
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            </BubbleMenu>
          ) : null}

          <EditorContent editor={editor} />

          <SlashCommandMenu
            open={mode === 'write' && menu.open}
            top={menu.top}
            left={menu.left}
            items={activeMenuItems}
            selectedIndex={clampedSelectedIndex}
            ariaLabel={menu.kind === 'wiki' ? 'Link note' : 'Insert block'}
            headerLabel={menu.kind === 'wiki' ? 'LINK NOTE' : undefined}
            emptyLabel={menu.kind === 'wiki' ? 'No matching notes' : undefined}
            onHover={(index) => setMenu((prev) => ({ ...prev, selectedIndex: index }))}
            onSelect={(item) =>
              runMenuItem(item, menu.kind, editor, menu.from, menu.to)
            }
          />
        </div>
      )}
    </div>
  );
}
