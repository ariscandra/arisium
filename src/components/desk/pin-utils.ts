import type { PinCategory, PinVisualType } from '@/lib/types';

export interface ShellSwatch {
  id: 'sage' | 'indigo' | 'oxblood' | 'ochre' | 'teal' | 'plum';
  label: string;
  cssVar: string;
}

export const SHELL_SWATCHES: readonly ShellSwatch[] = [
  { id: 'sage', label: 'Sage', cssVar: 'var(--shell-sage)' },
  { id: 'indigo', label: 'Indigo', cssVar: 'var(--shell-indigo)' },
  { id: 'oxblood', label: 'Oxblood', cssVar: 'var(--shell-oxblood)' },
  { id: 'ochre', label: 'Ochre', cssVar: 'var(--shell-ochre)' },
  { id: 'teal', label: 'Teal', cssVar: 'var(--shell-teal)' },
  { id: 'plum', label: 'Plum', cssVar: 'var(--shell-plum)' },
] as const;

export const DEFAULT_SHELL_COLOR: ShellSwatch['id'] = 'indigo';

export function getShellVar(accent: string): string {
  const found = SHELL_SWATCHES.find((swatch) => swatch.id === accent);
  if (found) return found.cssVar;
  if (accent.startsWith('#') || accent.startsWith('var(')) return accent;
  return 'var(--shell-indigo)';
}

export function getHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url.trim();
  }
}

export function suggestTitleFromUrl(url: string): string {
  const host = getHost(url);
  if (!host || host === url.trim()) return '';
  const firstLabel = host.split('.')[0] ?? host;
  if (!firstLabel) return '';
  return firstLabel
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function getMonogram(title: string, host: string): string {
  const cleanTitle = title.trim();
  if (cleanTitle.length > 0) {
    const words = cleanTitle.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
    }
    return cleanTitle.slice(0, 2).toUpperCase();
  }
  return (host.slice(0, 2) || '?').toUpperCase();
}

export function todayLocalIso(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function startOfTodayMs(now = new Date()): number {
  const copy = new Date(now);
  copy.setHours(0, 0, 0, 0);
  return copy.getTime();
}

export function endOfTodayMs(now = new Date()): number {
  const copy = new Date(now);
  copy.setHours(23, 59, 59, 999);
  return copy.getTime();
}

const MONTH_DAY_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
});

export function formatRelativeTime(timestampMs: number, nowMs = Date.now()): string {
  const diffMs = Math.max(0, nowMs - timestampMs);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return MONTH_DAY_FMT.format(new Date(timestampMs));
}

export function visualTypeForCategory(category: PinCategory): PinVisualType {
  return category === 'dle' ? 'cartridge' : 'folder';
}

export const SORT_ORDER_GAP = 1000;

/**
 * Computes minimal integer sortOrder updates for reordering within a section.
 * Uses gap 1000, midpoint Math.floor((a + b) / 2), and renormalizes the whole
 * section when neighbors collide (gap < 2).
 */
export function computeReorderUpdates<T extends { id: string; sortOrder: number }>(
  orderedItems: readonly T[],
  fromIndex: number,
  toIndex: number,
): Array<{ id: string; sortOrder: number }> {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= orderedItems.length ||
    toIndex >= orderedItems.length
  ) {
    return [];
  }

  const reordered = orderedItems.slice();
  const [moved] = reordered.splice(fromIndex, 1);
  if (!moved) return [];
  reordered.splice(toIndex, 0, moved);

  const prev = reordered[toIndex - 1];
  const next = reordered[toIndex + 1];

  if (prev && next) {
    if (next.sortOrder - prev.sortOrder < 2) {
      return reordered.map((item, idx) => ({
        id: item.id,
        sortOrder: (idx + 1) * SORT_ORDER_GAP,
      }));
    }
    return [
      {
        id: moved.id,
        sortOrder: Math.floor((prev.sortOrder + next.sortOrder) / 2),
      },
    ];
  }

  if (!prev && next) {
    const candidate = next.sortOrder - SORT_ORDER_GAP;
    if (candidate >= 0) {
      return [{ id: moved.id, sortOrder: candidate }];
    }
    return reordered.map((item, idx) => ({
      id: item.id,
      sortOrder: (idx + 1) * SORT_ORDER_GAP,
    }));
  }

  if (prev && !next) {
    return [{ id: moved.id, sortOrder: prev.sortOrder + SORT_ORDER_GAP }];
  }

  return [];
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
