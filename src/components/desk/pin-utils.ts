import type { PinCategory, PinShellPreset, PinnedSite, PinVisualType } from '@/lib/types';

export interface OledShellSwatch {
  id: PinShellPreset;
  label: string;
  fill: string;
  rim: string;
  shadow: string;
}

export interface ResolvedShellStyle {
  id: PinShellPreset | 'custom';
  fill: string;
  rim: string;
  shadow: string;
  inkOnShell: '#ECE9E2' | '#12100E';
  grooveColor: string;
  ledWellBg: string;
  isLight: boolean;
}

export const OLED_SHELL_SWATCHES: readonly OledShellSwatch[] = [
  { id: 'obsidian', label: 'Obsidian', fill: '#1C1D24', rim: '#5E6274', shadow: '#0F1015' },
  { id: 'walnut', label: 'Smoked Walnut', fill: '#3E2B20', rim: '#7A5844', shadow: '#261912' },
  { id: 'amber', label: 'Lamp Amber', fill: '#6E4B1E', rim: '#B8823B', shadow: '#462E10' },
  { id: 'terracotta', label: 'Kiln Clay', fill: '#6D3928', rim: '#B56347', shadow: '#452217' },
  { id: 'oxblood', label: 'Oxblood', fill: '#642A33', rim: '#A34D59', shadow: '#3F181E' },
  { id: 'sage', label: 'Night Sage', fill: '#2B4C3D', rim: '#4E826A', shadow: '#1A3026' },
  { id: 'moss', label: 'Lichen Moss', fill: '#3F4B25', rim: '#728546', shadow: '#272F16' },
  { id: 'teal', label: 'Deep Teal', fill: '#214A54', rim: '#3D8090', shadow: '#132E35' },
  { id: 'cobalt', label: 'Midnight Cobalt', fill: '#263B63', rim: '#496AA6', shadow: '#16243E' },
  { id: 'plum', label: 'Dusk Plum', fill: '#472E5B', rim: '#7C569C', shadow: '#2D1C3B' },
] as const;

const OLED_SWATCH_MAP = new Map<PinShellPreset, OledShellSwatch>(
  OLED_SHELL_SWATCHES.map((swatch) => [swatch.id, swatch]),
);

const LEGACY_SHELL_ALIAS: Record<string, PinShellPreset> = {
  obsidian: 'obsidian',
  walnut: 'walnut',
  amber: 'amber',
  terracotta: 'terracotta',
  oxblood: 'oxblood',
  sage: 'sage',
  moss: 'moss',
  teal: 'teal',
  cobalt: 'cobalt',
  plum: 'plum',
  indigo: 'cobalt',
  ochre: 'amber',
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const DESK_BASE_HEX = '#0B0B0F';

export function isValidHexColor(value: string): boolean {
  return HEX_COLOR_RE.test(value.trim());
}

export function normalizeHexColor(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  return HEX_COLOR_RE.test(withHash) ? withHash.toUpperCase() : null;
}

export function relativeLuminance(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const lin = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function getContrastingInk(hex: string): '#ECE9E2' | '#12100E' {
  const lum = relativeLuminance(hex);
  const lightLum = relativeLuminance('#ECE9E2');
  const darkLum = relativeLuminance('#12100E');
  return contrastRatio(lightLum, lum) >= contrastRatio(lum, darkLum)
    ? '#ECE9E2'
    : '#12100E';
}

function mixHex(baseHex: string, targetHex: string, ratio: number): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const br = parseInt(baseHex.slice(1, 3), 16);
  const bg = parseInt(baseHex.slice(3, 5), 16);
  const bb = parseInt(baseHex.slice(5, 7), 16);
  const tr = parseInt(targetHex.slice(1, 3), 16);
  const tg = parseInt(targetHex.slice(3, 5), 16);
  const tb = parseInt(targetHex.slice(5, 7), 16);
  const r = Math.round(br + (tr - br) * clamped);
  const g = Math.round(bg + (tg - bg) * clamped);
  const b = Math.round(bb + (tb - bb) * clamped);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toUpperCase();
}

const DESK_BASE_LUM = relativeLuminance(DESK_BASE_HEX);

function resolveCustomHexShell(rawHex: string): ResolvedShellStyle {
  const fill = rawHex.toUpperCase();
  const fillLum = relativeLuminance(fill);
  const isLight = fillLum > 0.45;

  let rimMix = 0.24;
  let rim = mixHex(fill, '#FFFFFF', rimMix);
  while (
    contrastRatio(relativeLuminance(rim), DESK_BASE_LUM) < 3.0 &&
    rimMix < 1
  ) {
    rimMix = Math.min(1, rimMix + 0.06);
    rim = mixHex(fill, '#FFFFFF', rimMix);
  }

  return {
    id: 'custom',
    fill,
    rim,
    shadow: mixHex(fill, '#000000', 0.38),
    inkOnShell: getContrastingInk(fill),
    grooveColor: isLight ? 'rgba(18, 16, 14, 0.28)' : 'rgba(0, 0, 0, 0.42)',
    ledWellBg: isLight ? 'rgba(18, 16, 14, 0.65)' : '#0A0B0F',
    isLight,
  };
}

function swatchToResolved(swatch: OledShellSwatch): ResolvedShellStyle {
  const isLight = relativeLuminance(swatch.fill) > 0.45;
  return {
    id: swatch.id,
    fill: swatch.fill,
    rim: swatch.rim,
    shadow: swatch.shadow,
    inkOnShell: getContrastingInk(swatch.fill),
    grooveColor: isLight ? 'rgba(18, 16, 14, 0.28)' : 'rgba(0, 0, 0, 0.42)',
    ledWellBg: isLight ? 'rgba(18, 16, 14, 0.65)' : '#0A0B0F',
    isLight,
  };
}

export function resolvePinShellValue(
  shellColor: string | null | undefined,
  accentColor?: string | null,
): ResolvedShellStyle {
  if (shellColor) {
    const trimmed = shellColor.trim();
    const preset = LEGACY_SHELL_ALIAS[trimmed.toLowerCase()];
    if (preset) {
      const swatch = OLED_SWATCH_MAP.get(preset);
      if (swatch) return swatchToResolved(swatch);
    }
    if (HEX_COLOR_RE.test(trimmed)) {
      return resolveCustomHexShell(trimmed);
    }
  }

  if (accentColor) {
    const trimmed = accentColor.trim();
    const preset = LEGACY_SHELL_ALIAS[trimmed.toLowerCase()];
    if (preset) {
      const swatch = OLED_SWATCH_MAP.get(preset);
      if (swatch) return swatchToResolved(swatch);
    }
    if (HEX_COLOR_RE.test(trimmed)) {
      return resolveCustomHexShell(trimmed);
    }
  }

  const fallback = OLED_SWATCH_MAP.get('obsidian') ?? OLED_SHELL_SWATCHES[0];
  return swatchToResolved(fallback);
}

export function resolvePinShell(
  pin: Pick<PinnedSite, 'shellColor' | 'accentColor'>,
): ResolvedShellStyle {
  return resolvePinShellValue(pin.shellColor, pin.accentColor);
}

export function getCanonicalShellPreset(
  shellColor: string | null | undefined,
  accentColor?: string | null,
): PinShellPreset | null {
  const candidate = shellColor ?? accentColor;
  if (!candidate) return null;
  return LEGACY_SHELL_ALIAS[candidate.trim().toLowerCase()] ?? null;
}

export function getLegacyAccentForShell(
  shellColor: string | null,
  fallback = 'indigo',
): string {
  if (!shellColor) return fallback;
  if (shellColor === 'cobalt') return 'indigo';
  if (shellColor === 'amber') return 'ochre';
  if (
    shellColor === 'sage' ||
    shellColor === 'oxblood' ||
    shellColor === 'teal' ||
    shellColor === 'plum' ||
    shellColor === 'indigo' ||
    shellColor === 'ochre'
  ) {
    return shellColor;
  }
  return fallback;
}

/** Legacy exports kept compatible for callers outside the desk module. */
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

export const DEFAULT_SHELL_COLOR: PinShellPreset = 'cobalt';

export function getShellVar(accent: string): string {
  if (accent.startsWith('var(')) return accent;
  return resolvePinShellValue(accent, accent).fill;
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
