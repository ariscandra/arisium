'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Check, ChevronDown, Search, Tag, X } from 'lucide-react';
import {
  getVisibleTagFacets,
  type TagFacet,
  type TagMatchMode,
} from '@/lib/library/tag-filter';

export interface LibraryTagsPopoverProps {
  facets: readonly TagFacet[];
  selectedTags: readonly string[];
  matchMode: TagMatchMode;
  onToggleTag: (tag: string) => void;
  onMatchModeChange: (mode: TagMatchMode) => void;
  onClearTags: () => void;
}

const POPOVER_COLLISION_PADDING = {
  top: 8,
  right: 8,
  bottom: 56,
  left: 8,
};

export function LibraryTagsPopover({
  facets,
  selectedTags,
  matchMode,
  onToggleTag,
  onMatchModeChange,
  onClearTags,
}: LibraryTagsPopoverProps) {
  const [open, setOpen] = useState(false);
  const [tagQuery, setTagQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const visible = useMemo(
    () => getVisibleTagFacets(facets, tagQuery, 80),
    [facets, tagQuery],
  );

  const safeHighlightedIndex =
    visible.items.length === 0
      ? -1
      : Math.min(highlightedIndex, visible.items.length - 1);

  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [open]);

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setTagQuery('');
      setHighlightedIndex(0);
    }
  };

  const scrollRowIntoView = (index: number) => {
    requestAnimationFrame(() => {
      rowRefs.current[index]?.scrollIntoView({ block: 'nearest' });
    });
  };

  const hasSelected = selectedTags.length > 0;

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        type="button"
        aria-label={
          hasSelected
            ? `Filter by tags, ${selectedTags.length} selected`
            : 'Filter by tags'
        }
        className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border px-2.5 text-[12px] font-medium transition-colors duration-150 active:scale-[0.97] ${
          hasSelected
            ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]'
        }`}
      >
        <Tag size={12} strokeWidth={1.75} aria-hidden="true" />
        <span>Tags</span>
        {hasSelected ? (
          <span className="tnum font-mono text-[11px]">
            · {selectedTags.length}
          </span>
        ) : null}
        <ChevronDown
          size={12}
          strokeWidth={1.75}
          className={`opacity-75 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={POPOVER_COLLISION_PADDING}
          className="z-[var(--z-popover)] outline-none"
        >
          <Popover.Popup
            aria-label="Library tag filter"
            className="popover w-[296px] overflow-hidden rounded-[9px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] text-[var(--ink-primary)] shadow-[0_14px_34px_rgba(0,0,0,0.78)] backdrop-blur-xl outline-none origin-[var(--transform-origin)] transition-[opacity,transform] duration-[130ms] ease-[var(--ease-out-snappy)] data-[starting-style]:scale-[0.96] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.96] data-[ending-style]:opacity-0"
          >
            {/* Sticky search input */}
            <div className="relative flex h-9 items-center border-b border-[var(--border-subtle)] px-2.5">
              <Search
                size={13}
                strokeWidth={1.75}
                className="pointer-events-none shrink-0 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={tagQuery}
                onChange={(event) => {
                  setTagQuery(event.target.value);
                  setHighlightedIndex(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && tagQuery.length > 0) {
                    event.stopPropagation();
                    event.nativeEvent.stopPropagation();
                    event.preventDefault();
                    setTagQuery('');
                    setHighlightedIndex(0);
                    return;
                  }
                  if (visible.items.length === 0) return;

                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    const next =
                      safeHighlightedIndex < 0
                        ? 0
                        : (safeHighlightedIndex + 1) % visible.items.length;
                    setHighlightedIndex(next);
                    scrollRowIntoView(next);
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    const next =
                      safeHighlightedIndex <= 0
                        ? visible.items.length - 1
                        : safeHighlightedIndex - 1;
                    setHighlightedIndex(next);
                    scrollRowIntoView(next);
                  } else if (event.key === 'Enter') {
                    const target = visible.items[safeHighlightedIndex];
                    if (target) {
                      event.preventDefault();
                      onToggleTag(target.tag);
                    }
                  }
                }}
                placeholder="Filter tags"
                aria-label="Filter tags"
                className="h-full min-w-0 flex-1 bg-transparent pr-6 pl-2 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none"
              />
              {tagQuery.length > 0 ? (
                <button
                  type="button"
                  aria-label="Clear tag search"
                  onClick={() => {
                    setTagQuery('');
                    setHighlightedIndex(0);
                    searchInputRef.current?.focus();
                  }}
                  className="absolute right-2 inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
                >
                  <X size={12} strokeWidth={2} aria-hidden="true" />
                </button>
              ) : null}
            </div>

            {/* Popular quick-pick strip when search is empty and library has > 8 tags */}
            {visible.popularQuickPicks.length > 0 ? (
              <div className="border-b border-[var(--border-subtle)] px-2.5 py-2">
                <span className="mb-1.5 block font-pixel text-[9.5px] leading-[1.2] tracking-[0.06em] text-[var(--ink-muted)] uppercase">
                  Popular
                </span>
                <div className="flex flex-wrap gap-1">
                  {visible.popularQuickPicks.map((facet) => (
                    <button
                      key={facet.tag}
                      type="button"
                      aria-pressed={facet.selected}
                      aria-label={`Toggle tag ${facet.tag}`}
                      title={facet.tag}
                      onClick={() => onToggleTag(facet.tag)}
                      className={`inline-flex h-6 max-w-[130px] cursor-pointer items-center rounded-[5px] border px-2 text-[11.5px] font-medium transition-colors duration-120 active:scale-[0.97] ${
                        facet.selected
                          ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      <span className="truncate">#{facet.tag}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Scrollable facet list */}
            <div
              data-lenis-prevent
              role="listbox"
              aria-label="Available tags"
              aria-multiselectable="true"
              className="max-h-[240px] overflow-y-auto p-1"
            >
              {visible.items.length === 0 ? (
                <p className="px-2.5 py-5 text-center text-[12px] text-[var(--ink-muted)]">
                  No tags match &ldquo;{tagQuery.trim()}&rdquo;.
                </p>
              ) : (
                visible.items.map((facet, index) => {
                  const isHighlighted = index === safeHighlightedIndex;
                  const isUnavailable = facet.count === 0 && !facet.selected;

                  return (
                    <button
                      key={facet.tag}
                      ref={(node) => {
                        rowRefs.current[index] = node;
                      }}
                      type="button"
                      role="option"
                      aria-selected={facet.selected}
                      title={facet.tag}
                      onMouseEnter={() => setHighlightedIndex(index)}
                      onClick={() => onToggleTag(facet.tag)}
                      className={`flex h-7 w-full cursor-pointer items-center justify-between gap-2 rounded-[5px] px-2 text-left text-[12.5px] transition-colors duration-100 ${
                        isHighlighted
                          ? 'bg-[rgba(242,184,102,0.11)]'
                          : 'hover:bg-[rgba(255,255,255,0.04)]'
                      } ${
                        facet.selected
                          ? 'font-medium text-[var(--accent-lamp)]'
                          : isUnavailable
                            ? 'text-[var(--ink-muted)] opacity-55'
                            : 'text-[var(--ink-primary)]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${
                            facet.selected
                              ? 'border-[var(--accent-lamp)] bg-[var(--accent-lamp)] text-[var(--ink-on-lamp)]'
                              : 'border-[var(--border-default)] bg-[var(--bg-inset)]'
                          }`}
                        >
                          {facet.selected ? (
                            <Check size={10} strokeWidth={2.75} />
                          ) : null}
                        </span>
                        <span className="truncate">{facet.tag}</span>
                      </span>
                      <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
                        {facet.count}
                      </span>
                    </button>
                  );
                })
              )}

              {visible.truncated ? (
                <p className="tnum px-2 pt-1.5 pb-1 text-[11px] text-[var(--ink-muted)]">
                  {tagQuery.trim()
                    ? `Showing ${visible.items.length} of ${visible.totalCount} matches.`
                    : `Showing top ${visible.items.length} of ${visible.totalCount} tags. Type to filter.`}
                </p>
              ) : null}
            </div>

            {/* Footer shown when at least one tag is active */}
            {hasSelected ? (
              <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-inset)]/60 px-2.5 py-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-[var(--ink-muted)]">
                    Match:
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="Tag match mode"
                    className="inline-flex h-6 items-center rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
                  >
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'any', label: 'Any' },
                      ] as const
                    ).map((option) => {
                      const active = matchMode === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => onMatchModeChange(option.id)}
                          className={`h-[18px] cursor-pointer rounded-[3px] px-1.5 text-[11px] font-medium transition-colors duration-100 ${
                            active
                              ? 'bg-[var(--bg-surface)] text-[var(--accent-lamp)]'
                              : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                          }`}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onClearTags}
                  className="tnum cursor-pointer text-[11.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-120 hover:text-[var(--ink-primary)]"
                >
                  Clear {selectedTags.length}
                </button>
              </div>
            ) : null}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
