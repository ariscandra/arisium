'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type CSSProperties, type FormEvent } from 'react';
import { SearchEngineIcon } from '@/components/search/SearchEngineIcon';
import { SettingSwitch } from '@/components/settings/SettingSwitch';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { useToast } from '@/lib/hooks/use-toast';
import {
  SEARCH_ENGINES,
  SEARCH_ENGINE_STORAGE_KEY,
} from '@/lib/search/engines';
import { isSafeSearchTemplateUrl } from '@/lib/sync/schemas';
import {
  createDefaultMochiState,
  type MochiState,
  type SearchEngineId,
} from '@/lib/types';

function mirrorSearchEngine(engine: SearchEngineId) {
  try {
    window.localStorage.setItem(SEARCH_ENGINE_STORAGE_KEY, engine);
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

export function SearchEnginePrefsCard() {
  const { toast } = useToast();
  const mochi = useLiveQuery(() => db.mochiState.get('singleton'), [], undefined);
  const [draftCustomUrl, setDraftCustomUrl] = useState<string | null>(null);
  const [customUrlError, setCustomUrlError] = useState<string | null>(null);

  const activeEngine: SearchEngineId = mochi?.searchEngine ?? 'duckduckgo';
  const savedCustomUrl = mochi?.searchCustomUrl ?? '';
  const openInNewTab = mochi?.searchOpenInNewTab ?? false;
  const customInputValue = draftCustomUrl ?? savedCustomUrl;

  const updateMochi = (
    patch: Partial<
      Pick<
        MochiState,
        'searchEngine' | 'searchCustomUrl' | 'searchOpenInNewTab'
      >
    >,
  ) => {
    void mutateLocal('mochiState', 'singleton', (prev, now) => {
      const base = prev ?? createDefaultMochiState(now);
      return { ...base, ...patch, updatedAt: now };
    });
  };

  function handleSelectEngine(nextEngine: SearchEngineId) {
    setCustomUrlError(null);
    updateMochi({ searchEngine: nextEngine });
    mirrorSearchEngine(nextEngine);
  }

  function handleSaveCustomUrl(event: FormEvent) {
    event.preventDefault();
    const trimmed = customInputValue.trim();

    if (!isSafeSearchTemplateUrl(trimmed)) {
      setCustomUrlError(
        'Custom search URL must start with https:// and include %s',
      );
      return;
    }

    setCustomUrlError(null);
    setDraftCustomUrl(null);
    updateMochi({ searchEngine: 'custom', searchCustomUrl: trimmed });
    mirrorSearchEngine('custom');
    toast({ message: 'Custom search URL saved.', durationMs: 3000 });
  }

  return (
    <section
      id="search"
      data-reveal-card
      style={{ '--reveal-radius': '10px' } as CSSProperties}
      className="reveal-card space-y-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-glass)] p-4 backdrop-blur-md"
    >
      <div className="space-y-0.5">
        <h2 className="font-pixel text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
          NEW-TAB WEB SEARCH
        </h2>
        <p className="text-[12.5px] leading-[1.4] text-[var(--ink-secondary)]">
          Choose the default engine used by the Desk search bar and command palette.
        </p>
      </div>

      <div
        role="group"
        aria-label="Default search engine"
        className="flex flex-wrap gap-1.5"
      >
        {SEARCH_ENGINES.map((engine) => {
          const active = activeEngine === engine.id;
          return (
            <button
              key={engine.id}
              type="button"
              aria-pressed={active}
              onClick={() => handleSelectEngine(engine.id)}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border px-2.5 text-[12.5px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.98] ${
                active
                  ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--ink-primary)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <SearchEngineIcon engine={engine.id} size={14} />
              <span>{engine.label}</span>
            </button>
          );
        })}
      </div>

      {activeEngine === 'custom' ? (
        <form onSubmit={handleSaveCustomUrl} className="space-y-1.5 pt-0.5">
          <label
            htmlFor="custom-search-url"
            className="block text-[12px] font-medium text-[var(--ink-secondary)]"
          >
            Custom URL template
          </label>
          <div className="flex items-center gap-2">
            <input
              id="custom-search-url"
              type="url"
              value={customInputValue}
              placeholder="https://kagi.com/search?q=%s"
              aria-invalid={customUrlError !== null}
              aria-describedby={
                customUrlError ? 'custom-search-url-error' : undefined
              }
              onChange={(event) => {
                setDraftCustomUrl(event.target.value);
                if (customUrlError) setCustomUrlError(null);
              }}
              className="h-8 min-w-0 flex-1 rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5 font-mono text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus-visible:border-[var(--border-focus)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]"
            />
            <button
              type="submit"
              className="h-8 shrink-0 cursor-pointer rounded-[7px] bg-[var(--accent-lamp)] px-3 text-[12.5px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.98]"
            >
              Save
            </button>
          </div>
          {customUrlError ? (
            <p
              id="custom-search-url-error"
              role="alert"
              className="text-[12px] text-[var(--state-danger)]"
            >
              {customUrlError}
            </p>
          ) : null}
        </form>
      ) : null}

      <div className="border-t border-[var(--border-subtle)] pt-1.5">
        <SettingSwitch
          id="search-open-new-tab"
          label="Open web searches in new tab"
          checked={openInNewTab}
          onChange={(next) => updateMochi({ searchOpenInNewTab: next })}
        />
      </div>

      <p className="border-t border-[var(--border-subtle)] pt-2 font-mono text-[11px] text-[var(--ink-muted)]">
        Quick prefixes: !d · !g · !b · !e · !c
      </p>
    </section>
  );
}
