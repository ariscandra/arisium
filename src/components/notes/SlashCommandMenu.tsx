'use client';

import type { LucideIcon } from 'lucide-react';
import {
  ArrowUpRight,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  ListTodo,
  Minus,
  Quote,
  Sparkles,
  Table2,
} from 'lucide-react';

export interface SlashCommandItem {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  keywords: string[];
}

export function buildSlashCommands(options: {
  includeTidy: boolean;
  includeBrainstorm: boolean;
}): SlashCommandItem[] {
  const base: SlashCommandItem[] = [
    {
      id: 'h1',
      label: 'Heading 1',
      description: 'Large section title',
      icon: Heading1,
      keywords: ['h1', 'heading', 'title'],
    },
    {
      id: 'h2',
      label: 'Heading 2',
      description: 'Medium section heading',
      icon: Heading2,
      keywords: ['h2', 'heading', 'sub'],
    },
    {
      id: 'h3',
      label: 'Heading 3',
      description: 'Compact heading',
      icon: Heading3,
      keywords: ['h3', 'heading'],
    },
    {
      id: 'checklist',
      label: 'Checklist',
      description: 'Interactive task list',
      icon: ListTodo,
      keywords: ['todo', 'task', 'check'],
    },
    {
      id: 'callout',
      label: 'Callout',
      description: 'Quoted note block',
      icon: Quote,
      keywords: ['quote', 'callout', 'note'],
    },
    {
      id: 'code',
      label: 'Code block',
      description: 'Fenced monospace snippet',
      icon: Code2,
      keywords: ['code', 'snippet', 'pre'],
    },
    {
      id: 'table',
      label: 'Table',
      description: '3x3 table with header',
      icon: Table2,
      keywords: ['table', 'grid'],
    },
    {
      id: 'divider',
      label: 'Divider',
      description: 'Horizontal rule',
      icon: Minus,
      keywords: ['hr', 'line', 'rule', 'divider'],
    },
  ];

  if (options.includeTidy) {
    base.push({
      id: 'tidy',
      label: 'Tidy note',
      description: 'Preview formatting cleanup',
      icon: Sparkles,
      keywords: ['tidy', 'format', 'clean', 'markdown'],
    });
  }

  if (options.includeBrainstorm) {
    base.push({
      id: 'brainstorm',
      label: 'Brainstorm prompt',
      description: 'Copy prompt for Claude or Antigravity',
      icon: ArrowUpRight,
      keywords: ['brainstorm', 'prompt', 'claude', 'antigravity'],
    });
  }

  return base;
}

export interface SlashCommandMenuProps {
  open: boolean;
  top: number;
  left: number;
  items: SlashCommandItem[];
  selectedIndex: number;
  onSelect: (item: SlashCommandItem) => void;
  onHover: (index: number) => void;
}

export function SlashCommandMenu({
  open,
  top,
  left,
  items,
  selectedIndex,
  onSelect,
  onHover,
}: SlashCommandMenuProps) {
  if (!open || items.length === 0) return null;

  return (
    <div
      role="listbox"
      aria-label="Insert block"
      style={{ top: `${top}px`, left: `${left}px` }}
      className="popover fixed z-[var(--z-popover)] w-[240px] overflow-hidden rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.72)] backdrop-blur-md"
    >
      <div className="max-h-[280px] overflow-y-auto" data-lenis-prevent>
        {items.map((item, idx) => {
          const Icon = item.icon;
          const active = idx === selectedIndex;
          return (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={active}
              onMouseEnter={() => onHover(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item);
              }}
              className={`flex w-full items-center gap-2.5 rounded-[5px] px-2 py-1.5 text-left transition-colors duration-[90ms] ${
                active
                  ? 'bg-[var(--accent-lamp-soft)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <span
                className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] border ${
                  active
                    ? 'border-[var(--border-warm)] bg-[var(--bg-elevated)] text-[var(--accent-lamp)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--ink-muted)]'
                }`}
              >
                <Icon size={13} strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium leading-[1.25] text-[var(--ink-primary)]">
                  {item.label}
                </span>
                <span className="block truncate text-[11px] leading-[1.25] text-[var(--ink-muted)]">
                  {item.description}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
