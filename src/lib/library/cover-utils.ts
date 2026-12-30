import {
  contrastRatio,
  getContrastingInk,
  isValidHexColor,
  mixHex,
  normalizeHexColor,
  relativeLuminance,
} from '@/lib/color-utils';

export const COVER_ACCENTS = [
  'indigo',
  'sage',
  'oxblood',
  'ochre',
  'teal',
  'plum',
  'walnut',
  'terracotta',
  'moss',
  'cobalt',
  'burgundy',
  'slate',
  'mahogany',
  'spruce',
] as const;

export type CoverAccent = (typeof COVER_ACCENTS)[number];

export interface CoverPreset {
  readonly id: CoverAccent;
  readonly label: string;
  readonly body: string;
  readonly spine: string;
}

export interface ResolvedCoverStyle {
  readonly id: CoverAccent | 'custom';
  readonly body: string;
  readonly spine: string;
  readonly rim: string;
  readonly inkPrimary: '#ECE9E2' | '#12100E';
  readonly inkSecondary: string;
  readonly inkMuted: string;
  readonly isLight: boolean;
}

export const COVER_PRESETS: Readonly<Record<CoverAccent, CoverPreset>> = {
  indigo: { id: 'indigo', label: 'Midnight Indigo', body: '#384868', spine: '#28344C' },
  sage: { id: 'sage', label: 'Night Sage', body: '#476657', spine: '#344B40' },
  oxblood: { id: 'oxblood', label: 'Oxblood', body: '#6D3A42', spine: '#502930' },
  ochre: { id: 'ochre', label: 'Warm Ochre', body: '#7A5B30', spine: '#594222' },
  teal: { id: 'teal', label: 'Deep Teal', body: '#365B65', spine: '#264149' },
  plum: { id: 'plum', label: 'Dusk Plum', body: '#554263', spine: '#3D2F48' },
  walnut: { id: 'walnut', label: 'Smoked Walnut', body: '#4E3729', spine: '#37261C' },
  terracotta: { id: 'terracotta', label: 'Kiln Clay', body: '#7A4230', spine: '#582E21' },
  moss: { id: 'moss', label: 'Lichen Moss', body: '#49582D', spine: '#333E1F' },
  cobalt: { id: 'cobalt', label: 'Deep Cobalt', body: '#2B4674', spine: '#1E3254' },
  burgundy: { id: 'burgundy', label: 'Wine Cloth', body: '#5C263B', spine: '#401A29' },
  slate: { id: 'slate', label: 'Obsidian Slate', body: '#353947', spine: '#242732' },
  mahogany: { id: 'mahogany', label: 'Antique Mahogany', body: '#5B2E26', spine: '#401F1A' },
  spruce: { id: 'spruce', label: 'Pine Spruce', body: '#274E46', spine: '#1A3731' },
};

export const COVER_ACCENT_HEX: Readonly<
  Record<CoverAccent, { body: string; spine: string; label: string }>
> = COVER_ACCENTS.reduce(
  (acc, key) => {
    const preset = COVER_PRESETS[key];
    acc[key] = { body: preset.body, spine: preset.spine, label: preset.label };
    return acc;
  },
  {} as Record<CoverAccent, { body: string; spine: string; label: string }>,
);

const DESK_BASE_LUM = relativeLuminance('#0B0B0F');

function computeRim(bodyHex: string): string {
  let rimMix = 0.22;
  let rim = mixHex(bodyHex, '#FFFFFF', rimMix);
  while (contrastRatio(relativeLuminance(rim), DESK_BASE_LUM) < 3.0 && rimMix < 1) {
    rimMix = Math.min(1, rimMix + 0.06);
    rim = mixHex(bodyHex, '#FFFFFF', rimMix);
  }
  return rim;
}

function buildResolvedCover(
  id: CoverAccent | 'custom',
  body: string,
  spine: string,
): ResolvedCoverStyle {
  const inkPrimary = getContrastingInk(body);
  const isLight = inkPrimary === '#12100E';
  return {
    id,
    body,
    spine,
    rim: computeRim(body),
    inkPrimary,
    inkSecondary: isLight ? 'rgba(18, 16, 14, 0.76)' : 'rgba(244, 239, 230, 0.78)',
    inkMuted: isLight ? 'rgba(18, 16, 14, 0.58)' : 'rgba(244, 239, 230, 0.62)',
    isLight,
  };
}

export function isCoverPreset(value: string): value is CoverAccent {
  return Object.prototype.hasOwnProperty.call(COVER_PRESETS, value);
}

export function resolveCoverStyle(
  coverAccent: string | null | undefined,
): ResolvedCoverStyle {
  const trimmed = coverAccent?.trim();
  if (trimmed) {
    const lower = trimmed.toLowerCase();
    if (isCoverPreset(lower)) {
      const preset = COVER_PRESETS[lower];
      return buildResolvedCover(preset.id, preset.body, preset.spine);
    }
    if (isValidHexColor(trimmed)) {
      const body = normalizeHexColor(trimmed) ?? trimmed.toUpperCase();
      const inkPrimary = getContrastingInk(body);
      const isLight = inkPrimary === '#12100E';
      const spine = mixHex(body, '#000000', isLight ? 0.22 : 0.28);
      return buildResolvedCover('custom', body, spine);
    }
  }

  const fallback = COVER_PRESETS.indigo;
  return buildResolvedCover(fallback.id, fallback.body, fallback.spine);
}

export function getCoverColors(accent: string): { body: string; spine: string } {
  const resolved = resolveCoverStyle(accent);
  return { body: resolved.body, spine: resolved.spine };
}

export function pickRandomCoverAccent(
  recentAccents?: readonly string[],
  rng: () => number = Math.random,
): CoverAccent {
  const recentSet = new Set(
    (recentAccents ?? [])
      .slice(0, 3)
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean),
  );
  const candidates = COVER_ACCENTS.filter((accent) => !recentSet.has(accent));
  const pool = candidates.length > 0 ? candidates : COVER_ACCENTS;
  const raw = rng();
  const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999999, raw)) : 0;
  return pool[Math.floor(clamped * pool.length)] ?? COVER_ACCENTS[0];
}
