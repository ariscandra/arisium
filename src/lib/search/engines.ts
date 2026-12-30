import { isSafeSearchTemplateUrl } from '@/lib/sync/schemas';
import type { SearchEngineId } from '@/lib/types';

export interface SearchEngineDefinition {
  id: SearchEngineId;
  label: string;
  bang: string;
  template: string | null;
}

export const SEARCH_ENGINES: readonly SearchEngineDefinition[] = [
  {
    id: 'duckduckgo',
    label: 'DuckDuckGo',
    bang: '!d',
    template: 'https://duckduckgo.com/?q=%s',
  },
  {
    id: 'google',
    label: 'Google',
    bang: '!g',
    template: 'https://www.google.com/search?q=%s',
  },
  {
    id: 'brave',
    label: 'Brave Search',
    bang: '!b',
    template: 'https://search.brave.com/search?q=%s',
  },
  {
    id: 'ecosia',
    label: 'Ecosia',
    bang: '!e',
    template: 'https://www.ecosia.org/search?q=%s',
  },
  {
    id: 'custom',
    label: 'Custom',
    bang: '!c',
    template: null,
  },
] as const;

export const SEARCH_ENGINE_STORAGE_KEY = 'arisium:search-engine';

const BANG_TO_ENGINE: Record<string, SearchEngineId> = {
  '!d': 'duckduckgo',
  '!g': 'google',
  '!b': 'brave',
  '!e': 'ecosia',
  '!c': 'custom',
};

const BARE_DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?$/i;

export function getSearchEngineDef(id: SearchEngineId): SearchEngineDefinition {
  return (
    SEARCH_ENGINES.find((entry) => entry.id === id) ?? SEARCH_ENGINES[0]
  );
}

export function detectDirectUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.toString();
      }
      return null;
    } catch {
      return null;
    }
  }

  if (BARE_DOMAIN_RE.test(trimmed)) {
    try {
      const parsed = new URL(`https://${trimmed}`);
      return parsed.hostname.includes('.') ? parsed.toString() : null;
    } catch {
      return null;
    }
  }

  return null;
}

export interface ParsedSearchInput {
  engine: SearchEngineId;
  query: string;
  bangOverride: boolean;
  directUrl: string | null;
}

export function parseSearchInput(
  raw: string,
  defaultEngine: SearchEngineId,
  customUrl: string | null,
): ParsedSearchInput {
  const match = /^(!d|!g|!b|!e|!c)\s+(.*)$/i.exec(raw);
  let engine: SearchEngineId = defaultEngine;
  let query = raw;
  let bangOverride = false;

  if (match) {
    const bang = match[1].toLowerCase();
    const mapped = BANG_TO_ENGINE[bang];
    if (mapped) {
      engine = mapped;
      query = match[2];
      bangOverride = true;
    }
  }

  if (
    engine === 'custom' &&
    (!customUrl || !isSafeSearchTemplateUrl(customUrl))
  ) {
    engine = 'duckduckgo';
  }

  const trimmedQuery = query.trim();
  const directUrl = bangOverride ? null : detectDirectUrl(trimmedQuery);

  return {
    engine,
    query: trimmedQuery,
    bangOverride,
    directUrl,
  };
}

export function buildSearchUrl(
  query: string,
  engine: SearchEngineId,
  customUrl?: string | null,
): string {
  const encoded = encodeURIComponent(query.trim());

  if (engine === 'custom' && customUrl && isSafeSearchTemplateUrl(customUrl)) {
    return customUrl.trim().replaceAll('%s', encoded);
  }

  const def = getSearchEngineDef(engine === 'custom' ? 'duckduckgo' : engine);
  const template = def.template ?? 'https://duckduckgo.com/?q=%s';
  return template.replaceAll('%s', encoded);
}
