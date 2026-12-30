const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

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

export function mixHex(baseHex: string, targetHex: string, ratio: number): string {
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
