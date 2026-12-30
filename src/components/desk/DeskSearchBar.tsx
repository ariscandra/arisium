'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import {
  BookOpen,
  ChevronDown,
  Columns3,
  ExternalLink,
  FileText,
  Folder,
  Globe,
  Settings,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { getHost } from '@/components/desk/pin-utils';
import { SearchEngineIcon } from '@/components/search/SearchEngineIcon';
import { GlideHighlightList } from '@/components/ui/GlideHighlightList';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { useHotkey } from '@/lib/hooks/use-hotkey';
import {
  SEARCH_ENGINES,
  SEARCH_ENGINE_STORAGE_KEY,
  buildSearchUrl,
  getSearchEngineDef,
  parseSearchInput,
} from '@/lib/search/engines';
import { isSafeHttpUrl } from '@/lib/sync/schemas';
import { createDefaultMochiState, type PinnedSite, type SearchEngineId } from '@/lib/types';

const VALID_ENGINE_IDS = new Set<string>([
  'duckduckgo',
  'google',
  'brave',
  'ecosia',
  'custom',
]);

function readStoredEngine(): SearchEngineId {
  try {
    const raw = window.localStorage.getItem(SEARCH_ENGINE_STORAGE_KEY);
    if (raw && VALID_ENGINE_IDS.has(raw)) {
      return raw as SearchEngineId;
    }
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
  return 'duckduckgo';
}

function mirrorStoredEngine(engine: SearchEngineId): void {
  try {
    window.localStorage.setItem(SEARCH_ENGINE_STORAGE_KEY, engine);
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

const subscribeStorage = (callback: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === SEARCH_ENGINE_STORAGE_KEY) {
      callback();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
};

interface SearchRow {
  id: string;
  kind: 'web' | 'direct' | 'pin' | 'document' | 'note' | 'task';
  title: string;
  meta: string;
  onSelect: (openInNewTabOverride: boolean) => void;
}

export function DeskSearchBar() {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const engineButtonRef = useRef<HTMLButtonElement>(null);

  const [rawQuery, setRawQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [engineMenuOpen, setEngineMenuOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const storedEngine = useSyncExternalStore<SearchEngineId>(
    subscribeStorage,
    readStoredEngine,
    () => 'duckduckgo',
  );

  const mochiState = useLiveQuery(() => db.mochiState.get('singleton'), []);
  const activeEngine: SearchEngineId = mochiState?.searchEngine ?? storedEngine;
  const customUrl = mochiState?.searchCustomUrl ?? null;
  const openInNewTab = mochiState?.searchOpenInNewTab ?? false;

  const parsed = useMemo(
    () => parseSearchInput(rawQuery, activeEngine, customUrl),
    [rawQuery, activeEngine, customUrl],
  );

  const displayEngineDef = getSearchEngineDef(parsed.engine);
  const normalizedFilter = parsed.query.toLowerCase();

  const localData = useLiveQuery(async () => {
    const [pins, documents, notes, tasks] = await Promise.all([
      db.pins
        .orderBy('sortOrder')
        .filter((item) => item.deletedAt === null)
        .toArray(),
      db.documents.filter((item) => item.deletedAt === null).toArray(),
      db.notes.filter((item) => item.deletedAt === null).toArray(),
      db.tasks.filter((item) => item.deletedAt === null).toArray(),
    ]);

    documents.sort(
      (a, b) => (b.lastReadAt ?? b.updatedAt) - (a.lastReadAt ?? a.updatedAt),
    );
    notes.sort((a, b) => b.updatedAt - a.updatedAt);
    tasks.sort((a, b) => b.updatedAt - a.updatedAt);

    return { pins, documents, notes, tasks };
  }, []);

  const navigateExternal = useCallback(
    (url: string, forceNewTab: boolean) => {
      if (!isSafeHttpUrl(url)) return;
      if (forceNewTab || openInNewTab) {
        window.open(url, '_blank', 'noopener,noreferrer');
      } else {
        window.location.assign(url);
      }
    },
    [openInNewTab],
  );

  const handleOpenPin = useCallback((pin: PinnedSite) => {
    if (!isSafeHttpUrl(pin.url)) return;
    window.open(pin.url, '_blank', 'noopener,noreferrer');
    void mutateLocal('pins', pin.id, (prev, now) => {
      if (!prev) {
        return { ...pin, lastVisitedAt: now, updatedAt: now };
      }
      return { ...prev, lastVisitedAt: now, updatedAt: now };
    });
  }, []);

  const rows = useMemo<SearchRow[]>(() => {
    if (!normalizedFilter) return [];

    const result: SearchRow[] = [];

    if (parsed.directUrl) {
      const targetUrl = parsed.directUrl;
      result.push({
        id: 'primary-direct',
        kind: 'direct',
        title: `Open ${targetUrl}`,
        meta: openInNewTab ? 'New tab' : 'Enter',
        onSelect: (forceNewTab) => {
          navigateExternal(targetUrl, forceNewTab);
          setFocused(false);
        },
      });
    } else {
      const targetUrl = buildSearchUrl(parsed.query, parsed.engine, customUrl);
      result.push({
        id: 'primary-web',
        kind: 'web',
        title: `Search ${displayEngineDef.label} for "${parsed.query}"`,
        meta: openInNewTab ? 'New tab' : 'Enter',
        onSelect: (forceNewTab) => {
          navigateExternal(targetUrl, forceNewTab);
          setFocused(false);
        },
      });
    }

    if (!localData) return result;

    const MAX_LOCAL = 8;
    const localRows: SearchRow[] = [];

    for (const pin of localData.pins) {
      if (localRows.length >= MAX_LOCAL) break;
      const host = getHost(pin.url);
      if (
        pin.title.toLowerCase().includes(normalizedFilter) ||
        host.toLowerCase().includes(normalizedFilter) ||
        pin.category.toLowerCase().includes(normalizedFilter)
      ) {
        localRows.push({
          id: `pin-${pin.id}`,
          kind: 'pin',
          title: pin.title,
          meta: host,
          onSelect: () => {
            handleOpenPin(pin);
            setRawQuery('');
            setFocused(false);
          },
        });
      }
    }

    for (const doc of localData.documents) {
      if (localRows.length >= MAX_LOCAL) break;
      if (
        doc.title.toLowerCase().includes(normalizedFilter) ||
        (doc.author ?? '').toLowerCase().includes(normalizedFilter) ||
        doc.tags.some((tag) => tag.toLowerCase().includes(normalizedFilter))
      ) {
        localRows.push({
          id: `doc-${doc.id}`,
          kind: 'document',
          title: doc.title,
          meta: `${Math.round(doc.scrollProgress * 100)}%`,
          onSelect: () => {
            setRawQuery('');
            setFocused(false);
            router.push(`/library/${doc.id}`);
          },
        });
      }
    }

    for (const note of localData.notes) {
      if (localRows.length >= MAX_LOCAL) break;
      if (
        note.title.toLowerCase().includes(normalizedFilter) ||
        note.kind.toLowerCase().includes(normalizedFilter) ||
        note.tags.some((tag) => tag.toLowerCase().includes(normalizedFilter))
      ) {
        localRows.push({
          id: `note-${note.id}`,
          kind: 'note',
          title: note.title,
          meta: note.kind,
          onSelect: () => {
            setRawQuery('');
            setFocused(false);
            router.push(`/notes/${note.id}`);
          },
        });
      }
    }

    for (const task of localData.tasks) {
      if (localRows.length >= MAX_LOCAL) break;
      if (
        task.title.toLowerCase().includes(normalizedFilter) ||
        task.tags.some((tag) => tag.toLowerCase().includes(normalizedFilter))
      ) {
        localRows.push({
          id: `task-${task.id}`,
          kind: 'task',
          title: task.title,
          meta:
            task.columnId === 'in_progress'
              ? 'In progress'
              : task.columnId === 'done'
                ? 'Done'
                : 'To do',
          onSelect: () => {
            setRawQuery('');
            setFocused(false);
            router.push(`/board?focus=${task.id}`);
          },
        });
      }
    }

    return [...result, ...localRows];
  }, [
    normalizedFilter,
    parsed.directUrl,
    parsed.engine,
    parsed.query,
    displayEngineDef.label,
    customUrl,
    openInNewTab,
    localData,
    navigateExternal,
    handleOpenPin,
    router,
  ]);

  const dropdownOpen = focused && !engineMenuOpen && rows.length > 0;
  const safeSelectedIndex = Math.min(selectedIndex, Math.max(0, rows.length - 1));

  useHotkey(
    '/',
    () => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      inputRef.current?.focus();
    },
    { allowInInput: false },
  );

  // Close engine menu and dropdown on outside pointer down.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current) return;
      if (containerRef.current.contains(event.target as Node)) return;
      setEngineMenuOpen(false);
      setFocused(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  const handleSelectEngine = useCallback((engine: SearchEngineId) => {
    mirrorStoredEngine(engine);
    setEngineMenuOpen(false);
    void mutateLocal('mochiState', 'singleton', (prev, now) => {
      const base = prev ?? createDefaultMochiState(now);
      return {
        ...base,
        searchEngine: engine,
        updatedAt: now,
      };
    });
    inputRef.current?.focus();
  }, []);

  const handleToggleNewTab = useCallback(() => {
    void mutateLocal('mochiState', 'singleton', (prev, now) => {
      const base = prev ?? createDefaultMochiState(now);
      return {
        ...base,
        searchOpenInNewTab: !base.searchOpenInNewTab,
        updatedAt: now,
      };
    });
  }, []);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!parsed.query) return;
    const row = rows[safeSelectedIndex] ?? rows[0];
    if (!row) return;
    row.onSelect(false);
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      if (rows.length === 0) return;
      event.preventDefault();
      setFocused(true);
      setSelectedIndex((prev) => (prev + 1) % rows.length);
      return;
    }

    if (event.key === 'ArrowUp') {
      if (rows.length === 0) return;
      event.preventDefault();
      setFocused(true);
      setSelectedIndex((prev) => (prev - 1 + rows.length) % rows.length);
      return;
    }

    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      if (!parsed.query) return;
      event.preventDefault();
      const row = rows[safeSelectedIndex] ?? rows[0];
      if (!row) return;
      row.onSelect(true);
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      if (engineMenuOpen) {
        setEngineMenuOpen(false);
        return;
      }
      if (dropdownOpen) {
        setFocused(false);
        return;
      }
      if (rawQuery) {
        setRawQuery('');
        setSelectedIndex(0);
      }
      inputRef.current?.blur();
    }
  };

  return (
    <TooltipGroup>
      <div
        ref={containerRef}
        className={`relative mx-auto w-full max-w-[640px] ${
          engineMenuOpen || dropdownOpen ? 'z-[var(--z-popover)]' : 'z-[15]'
        }`}
      >
        <form
          onSubmit={handleSubmit}
          role="search"
          aria-label="Search the web or your desk"
          className={`relative flex h-[46px] items-center gap-1.5 rounded-[9px] border bg-[var(--bg-glass-elevated)] px-2 backdrop-blur-md transition-[border-color,box-shadow] duration-150 ${
            focused || engineMenuOpen
              ? 'border-[rgba(242,184,102,0.34)] shadow-[0_0_0_2px_rgba(242,184,102,0.08)]'
              : 'border-[var(--border-default)] hover:border-[rgba(242,184,102,0.28)]'
          }`}
        >
          {/* Left: Inline Engine Switcher Trigger */}
          <div className="relative shrink-0">
            <AppTooltip content={`Search engine: ${displayEngineDef.label}`}>
              <button
                ref={engineButtonRef}
                type="button"
                aria-label="Choose search engine"
                aria-haspopup="listbox"
                aria-expanded={engineMenuOpen}
                onClick={() => setEngineMenuOpen((prev) => !prev)}
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[6px] px-2 text-[var(--ink-secondary)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)] active:scale-[0.97]"
              >
                <SearchEngineIcon engine={parsed.engine} size={16} />
                <ChevronDown size={12} strokeWidth={2} aria-hidden="true" />
              </button>
            </AppTooltip>
          </div>

        {/* Live Bang Override Pill */}
        {parsed.bangOverride ? (
          <span className="shrink-0 rounded-[4px] border border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[var(--accent-lamp)]">
            {displayEngineDef.label}
          </span>
        ) : null}

        {/* Center: Search Input */}
        <input
          ref={inputRef}
          type="text"
          value={rawQuery}
          role="combobox"
          aria-expanded={dropdownOpen}
          aria-controls="desk-search-results"
          aria-activedescendant={
            dropdownOpen && rows[safeSelectedIndex]
              ? `desk-search-option-${rows[safeSelectedIndex].id}`
              : undefined
          }
          aria-autocomplete="list"
          onFocus={() => setFocused(true)}
          onChange={(event) => {
            setRawQuery(event.target.value);
            setSelectedIndex(0);
            if (!focused) setFocused(true);
          }}
          onKeyDown={handleInputKeyDown}
          placeholder="Search the web or your desk..."
          className="h-full min-w-0 flex-1 bg-transparent px-1 text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
        />

        {/* Right Controls */}
        <div className="flex shrink-0 items-center gap-1 pr-0.5">
          {rawQuery ? (
            <button
              type="button"
              aria-label="Clear search"
              title="Clear search"
              onClick={() => {
                setRawQuery('');
                setSelectedIndex(0);
                inputRef.current?.focus();
              }}
              className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--ink-muted)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.95]"
            >
              <X size={13.5} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}

          <AppTooltip
            content={
              openInNewTab ? 'Open searches in new tab' : 'Open in this tab'
            }
          >
            <button
              type="button"
              aria-pressed={openInNewTab}
              aria-label="Toggle open search in new tab"
              onClick={handleToggleNewTab}
              className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[5px] transition-colors duration-100 active:scale-[0.95] ${
                openInNewTab
                  ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                  : 'text-[var(--ink-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <ExternalLink size={13.5} strokeWidth={1.85} aria-hidden="true" />
            </button>
          </AppTooltip>

          {!focused && !rawQuery ? (
            <kbd
              aria-hidden="true"
              className="hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink-muted)] sm:inline-block"
            >
              /
            </kbd>
          ) : (
            <kbd
              aria-hidden="true"
              className="hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--ink-muted)] sm:inline-block"
            >
              Enter
            </kbd>
          )}
        </div>
      </form>

      {/* Engine Switcher Popover (outside form backdrop-blur stacking context) */}
      {engineMenuOpen ? (
        <div
          role="listbox"
          aria-label="Choose search engine"
          className="popover absolute top-[calc(100%+6px)] left-0 z-[var(--z-popover)] w-[212px] overflow-hidden rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-1 shadow-[0_14px_32px_rgba(0,0,0,0.75)] backdrop-blur-xl"
        >
          <GlideHighlightList glideRadius="5px">
            {SEARCH_ENGINES.map((engine) => {
              const selected = activeEngine === engine.id;
              return (
                <button
                  key={engine.id}
                  type="button"
                  role="option"
                  data-glide-item
                  aria-selected={selected}
                  onClick={() => handleSelectEngine(engine.id)}
                  className={`relative z-[1] flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-[5px] px-2.5 text-left text-[12.5px] font-medium transition-colors duration-100 ${
                    selected
                      ? 'bg-[rgba(242,184,102,0.06)] text-[var(--ink-primary)]'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <SearchEngineIcon engine={engine.id} size={14} />
                    <span className="truncate">{engine.label}</span>
                  </span>
                  <kbd className="tnum shrink-0 font-mono text-[10.5px] font-normal text-[var(--ink-muted)]">
                    {engine.bang}
                  </kbd>
                </button>
              );
            })}

            <div className="my-1 h-px bg-[var(--border-subtle)]" />

            <Link
              href="/settings#search"
              data-glide-item
              onClick={() => setEngineMenuOpen(false)}
              className="relative z-[1] flex h-8 w-full items-center gap-2 rounded-[5px] px-2.5 text-[12px] font-medium text-[var(--ink-muted)] transition-colors duration-100 hover:text-[var(--ink-primary)]"
            >
              <Settings size={13} strokeWidth={1.75} aria-hidden="true" />
              <span>Configure custom URL</span>
            </Link>
          </GlideHighlightList>
        </div>
      ) : null}

      {/* Unified Dropdown */}
      {dropdownOpen ? (
        <div
          id="desk-search-results"
          role="listbox"
          aria-label="Search suggestions"
          data-lenis-prevent
          className="desk-search-dropdown popover absolute top-[calc(100%+6px)] right-0 left-0 z-[var(--z-popover)] max-h-[min(360px,52vh)] overflow-x-hidden overflow-y-auto rounded-[9px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-1.5 shadow-[0_18px_40px_rgba(0,0,0,0.78)] backdrop-blur-xl"
        >
          <GlideHighlightList observeSelectionAttr="data-selected">
            {rows.map((row, index) => {
              const active = index === safeSelectedIndex;
              return (
                <button
                  key={row.id}
                  id={`desk-search-option-${row.id}`}
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-glide-item
                  data-selected={active ? 'true' : undefined}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => row.onSelect(event.ctrlKey || event.metaKey)}
                  className={`relative z-[1] flex h-9 w-full cursor-pointer items-center justify-between gap-3 rounded-[6px] px-2.5 text-left text-[13px] transition-colors duration-100 ${
                    active
                      ? 'text-[var(--ink-primary)]'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    {row.kind === 'web' ? (
                      <SearchEngineIcon
                        engine={parsed.engine}
                        size={15}
                        className="shrink-0"
                      />
                    ) : row.kind === 'direct' ? (
                      <Globe
                        size={14}
                        strokeWidth={1.85}
                        className="shrink-0 text-[var(--accent-lamp)]"
                        aria-hidden="true"
                      />
                    ) : row.kind === 'pin' ? (
                      <Folder
                        size={14}
                        strokeWidth={1.75}
                        className="shrink-0 text-[var(--ink-muted)]"
                        aria-hidden="true"
                      />
                    ) : row.kind === 'document' ? (
                      <BookOpen
                        size={14}
                        strokeWidth={1.75}
                        className="shrink-0 text-[var(--ink-muted)]"
                        aria-hidden="true"
                      />
                    ) : row.kind === 'note' ? (
                      <FileText
                        size={14}
                        strokeWidth={1.75}
                        className="shrink-0 text-[var(--ink-muted)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <Columns3
                        size={14}
                        strokeWidth={1.75}
                        className="shrink-0 text-[var(--ink-muted)]"
                        aria-hidden="true"
                      />
                    )}
                    <span className="truncate font-medium">{row.title}</span>
                  </span>
                  <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
                    {row.meta}
                  </span>
                </button>
              );
            })}
          </GlideHighlightList>
        </div>
      ) : null}
    </div>
    </TooltipGroup>
  );
}
