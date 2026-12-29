'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import {
  Bold,
  Code,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Quote,
  Redo2,
  Strikethrough,
  Table2,
  Undo2,
  Unlink,
} from 'lucide-react';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';
import { validateSafeHttpUrl } from '@/components/notes/note-utils';

export interface FormattingToolbarProps {
  editor: Editor | null;
  registerOpenLink?: (opener: () => void) => void;
}

interface ToolbarButtonProps {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

function ToolbarButton({
  label,
  active = false,
  disabled = false,
  onClick,
  children,
}: ToolbarButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[5px] transition-[background-color,color,transform] duration-[110ms] active:scale-[0.95] disabled:cursor-default disabled:opacity-35 ${
        active
          ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
          : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
      }`}
    >
      {children}
    </button>
  );
}

function Divider() {
  return (
    <span
      className="mx-1 h-4 w-px shrink-0 bg-[var(--border-subtle)]"
      aria-hidden="true"
    />
  );
}

export function FormattingToolbar({
  editor,
  registerOpenLink,
}: FormattingToolbarProps) {
  const isMac = useIsMac();
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const linkInputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const openLinkPopover = useCallback(() => {
    if (!editor) return;
    const currentHref =
      (editor.getAttributes('link')?.href as string | undefined) ?? '';
    setLinkUrl(currentHref);
    setLinkError(null);
    setLinkOpen(true);
    window.setTimeout(() => linkInputRef.current?.focus(), 0);
  }, [editor]);

  useEffect(() => {
    if (!registerOpenLink) return;
    registerOpenLink(openLinkPopover);
  }, [registerOpenLink, openLinkPopover]);

  useEffect(() => {
    if (!linkOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        popoverRef.current &&
        event.target instanceof Node &&
        !popoverRef.current.contains(event.target)
      ) {
        setLinkOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setLinkOpen(false);
        editor?.commands.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [linkOpen, editor]);

  if (!editor) return null;

  const applyLink = () => {
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().unsetLink().run();
      setLinkOpen(false);
      return;
    }
    const valid = validateSafeHttpUrl(trimmed);
    if (!valid) {
      setLinkError('Enter a full URL starting with https:// or http://');
      return;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: valid }).run();
    setLinkOpen(false);
    setLinkError(null);
  };

  const removeLink = () => {
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    setLinkOpen(false);
    setLinkError(null);
  };

  const isLinkActive = editor.isActive('link');

  return (
    <div
      role="toolbar"
      aria-label="Formatting toolbar"
      className="studio-toolbar sticky top-[40px] z-[19] flex h-[36px] w-full items-center gap-0.5 overflow-x-auto border-b border-[var(--border-subtle)] bg-[rgba(19,23,34,0.92)] px-4 backdrop-blur-md"
    >
      <div className="mx-auto flex items-center gap-0.5">
        <ToolbarButton
          label={`Heading 1 (${formatShortcut('mod+alt+1', isMac)})`}
          active={editor.isActive('heading', { level: 1 })}
          onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
        >
          <Heading1 size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label={`Heading 2 (${formatShortcut('mod+alt+2', isMac)})`}
          active={editor.isActive('heading', { level: 2 })}
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
        >
          <Heading2 size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label={`Heading 3 (${formatShortcut('mod+alt+3', isMac)})`}
          active={editor.isActive('heading', { level: 3 })}
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
        >
          <Heading3 size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>

        <Divider />

        <ToolbarButton
          label={`Bold (${formatShortcut('mod+b', isMac)})`}
          active={editor.isActive('bold')}
          onClick={() => editor.chain().focus().toggleBold().run()}
        >
          <Bold size={15} strokeWidth={1.8} aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label={`Italic (${formatShortcut('mod+i', isMac)})`}
          active={editor.isActive('italic')}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        >
          <Italic size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label={`Strikethrough (${formatShortcut('mod+shift+x', isMac)})`}
          active={editor.isActive('strike')}
          onClick={() => editor.chain().focus().toggleStrike().run()}
        >
          <Strikethrough size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label={`Inline code (${formatShortcut('mod+e', isMac)})`}
          active={editor.isActive('code')}
          onClick={() => editor.chain().focus().toggleCode().run()}
        >
          <Code size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>

        <div className="relative">
          <ToolbarButton
            label={`Link (${formatShortcut('mod+shift+k', isMac)})`}
            active={isLinkActive || linkOpen}
            onClick={() => {
              if (linkOpen) {
                setLinkOpen(false);
              } else {
                openLinkPopover();
              }
            }}
          >
            <Link2 size={15} strokeWidth={1.75} aria-hidden="true" />
          </ToolbarButton>

          {linkOpen ? (
            <div
              ref={popoverRef}
              className="popover fixed top-[82px] left-1/2 z-[var(--z-popover)] w-[300px] -translate-x-1/2 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-2.5 shadow-[0_12px_32px_rgba(4,7,13,0.55)]"
            >
              <label className="mb-1 block text-[11px] font-semibold tracking-[0.05em] text-[var(--ink-muted)] uppercase">
                Link URL
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={linkInputRef}
                  type="url"
                  value={linkUrl}
                  onChange={(e) => {
                    setLinkUrl(e.target.value);
                    if (linkError) setLinkError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      applyLink();
                    }
                  }}
                  placeholder="https://example.com"
                  className="h-7 min-w-0 flex-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2 font-mono text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={applyLink}
                  className="h-7 shrink-0 rounded-[5px] bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)]"
                >
                  Apply
                </button>
                {isLinkActive ? (
                  <button
                    type="button"
                    onClick={removeLink}
                    title="Remove link"
                    aria-label="Remove link"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--state-danger)]"
                  >
                    <Unlink size={13} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
              {linkError ? (
                <p className="mt-1.5 text-[11.5px] text-[var(--state-danger)]">
                  {linkError}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        <Divider />

        <ToolbarButton
          label="Bullet list"
          active={editor.isActive('bulletList')}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        >
          <List size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Numbered list"
          active={editor.isActive('orderedList')}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Checklist"
          active={editor.isActive('taskList')}
          onClick={() => editor.chain().focus().toggleTaskList().run()}
        >
          <ListTodo size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Blockquote"
          active={editor.isActive('blockquote')}
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
        >
          <Quote size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Code block"
          active={editor.isActive('codeBlock')}
          onClick={() => editor.chain().focus().toggleCodeBlock().run()}
        >
          <Code2 size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Insert 3x3 table"
          active={editor.isActive('table')}
          onClick={() =>
            editor
              .chain()
              .focus()
              .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
              .run()
          }
        >
          <Table2 size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label="Divider"
          onClick={() => editor.chain().focus().setHorizontalRule().run()}
        >
          <Minus size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>

        <Divider />

        <ToolbarButton
          label={`Undo (${formatShortcut('mod+z', isMac)})`}
          disabled={!editor.can().undo()}
          onClick={() => editor.chain().focus().undo().run()}
        >
          <Undo2 size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label={`Redo (${formatShortcut('mod+shift+z', isMac)})`}
          disabled={!editor.can().redo()}
          onClick={() => editor.chain().focus().redo().run()}
        >
          <Redo2 size={15} strokeWidth={1.75} aria-hidden="true" />
        </ToolbarButton>
      </div>
    </div>
  );
}
