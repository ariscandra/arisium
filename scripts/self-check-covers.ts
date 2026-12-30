import assert from 'node:assert/strict';
import {
  contrastRatio,
  getContrastingInk,
  isValidHexColor,
  mixHex,
  normalizeHexColor,
  relativeLuminance,
} from '@/lib/color-utils';
import {
  COVER_ACCENTS as SANITIZE_COVER_ACCENTS,
  COVER_ACCENT_HEX as SANITIZE_COVER_ACCENT_HEX,
  getCoverColors,
} from '@/lib/import/sanitize';
import {
  COVER_ACCENTS,
  COVER_ACCENT_HEX,
  COVER_PRESETS,
  pickRandomCoverAccent,
  resolveCoverStyle,
} from '@/lib/library/cover-utils';
import {
  extractBookIdFromPath,
  isBookIndexRoute,
  isNotesStudioRoute,
  isReaderRoute,
} from '@/lib/library/route-predicates';

function run() {
  console.log('Running Pass 16A covers & route-predicates self-check...');

  // 1. All 14 curated OLED presets exist and re-export cleanly from sanitize.ts
  assert.equal(COVER_ACCENTS.length, 14, 'Must define exactly 14 OLED cover presets');
  assert.deepEqual(SANITIZE_COVER_ACCENTS, COVER_ACCENTS);
  assert.equal(Object.keys(COVER_PRESETS).length, 14);
  assert.equal(Object.keys(COVER_ACCENT_HEX).length, 14);
  assert.equal(Object.keys(SANITIZE_COVER_ACCENT_HEX).length, 14);

  const expectedPresets = [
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
  for (const key of expectedPresets) {
    assert.ok(COVER_PRESETS[key], `Missing preset ${key}`);
    assert.ok(SANITIZE_COVER_ACCENT_HEX[key], `Missing sanitize re-export ${key}`);
    const resolved = resolveCoverStyle(key);
    assert.equal(resolved.id, key);
    assert.equal(resolved.inkPrimary, '#ECE9E2');
    assert.equal(resolved.isLight, false);
    const ratio = contrastRatio(
      relativeLuminance(resolved.body),
      relativeLuminance(resolved.inkPrimary),
    );
    assert.ok(
      ratio >= 4.5,
      `Preset "${key}" (${resolved.body}) contrast ${ratio.toFixed(2)} must be >= 4.5:1`,
    );
  }
  console.log('  [PASS] 14 OLED presets present, re-exported, and WCAG AA >= 4.5:1');

  // 2. Custom #RRGGBB hex colors: WCAG AA >= 4.5:1 ink + dark-hex rim lift >= 3.0:1 vs #0B0B0F
  const deskLum = relativeLuminance('#0B0B0F');
  const testHexes = [
    '#FFFFFF',
    '#F4EFE6',
    '#D9C28E',
    '#808080',
    '#3B5B6E',
    '#14151B',
    '#050507',
    '#000000',
  ];
  for (const hex of testHexes) {
    const resolved = resolveCoverStyle(hex);
    assert.equal(resolved.id, 'custom');
    assert.equal(resolved.body, hex);
    const inkRatio = contrastRatio(
      relativeLuminance(resolved.body),
      relativeLuminance(resolved.inkPrimary),
    );
    assert.ok(
      inkRatio >= 4.5,
      `Custom hex ${hex} ink contrast ${inkRatio.toFixed(2)} must be >= 4.5:1`,
    );
    const rimRatio = contrastRatio(relativeLuminance(resolved.rim), deskLum);
    assert.ok(
      rimRatio >= 3.0,
      `Custom hex ${hex} rim ${resolved.rim} vs #0B0B0F contrast ${rimRatio.toFixed(2)} must be >= 3.0:1`,
    );
  }

  assert.equal(resolveCoverStyle('#F4EFE6').inkPrimary, '#12100E');
  assert.equal(resolveCoverStyle('#F4EFE6').isLight, true);
  assert.equal(resolveCoverStyle('#1B263B').inkPrimary, '#ECE9E2');
  assert.equal(resolveCoverStyle('#1B263B').isLight, false);
  assert.equal(resolveCoverStyle('not-a-color').id, 'indigo');
  assert.equal(resolveCoverStyle(null).id, 'indigo');
  assert.equal(getCoverColors('#3B5B6E').body, '#3B5B6E');
  assert.equal(isValidHexColor('#3b5b6e'), true);
  assert.equal(isValidHexColor('#fff'), false);
  assert.equal(normalizeHexColor('3b5b6e'), '#3B5B6E');
  assert.equal(getContrastingInk('#F5F5F5'), '#12100E');
  assert.equal(mixHex('#000000', '#FFFFFF', 0.5), '#808080');
  console.log('  [PASS] Custom #RRGGBB WCAG AA ink + dark-hex rim lift');

  // 3. pickRandomCoverAccent avoids last 3 recent books deterministically
  const recent3 = ['indigo', 'sage', 'oxblood'];
  for (const r of [0, 0.1, 0.25, 0.5, 0.75, 0.99999]) {
    const picked = pickRandomCoverAccent(recent3, () => r);
    assert.ok(
      !recent3.includes(picked),
      `Picked "${picked}" must not collide with recent3 for rng=${r}`,
    );
  }
  // Only last 3 entries of recentAccents are excluded
  const recent5 = ['indigo', 'sage', 'oxblood', 'ochre', 'teal'];
  const pickedWith5 = new Set<string>();
  for (let i = 0; i < 11; i += 1) {
    pickedWith5.add(pickRandomCoverAccent(recent5, () => i / 11));
  }
  assert.equal(pickedWith5.has('indigo'), false);
  assert.equal(pickedWith5.has('sage'), false);
  assert.equal(pickedWith5.has('oxblood'), false);
  assert.equal(pickedWith5.has('ochre'), true);
  assert.equal(pickedWith5.has('teal'), true);
  console.log('  [PASS] pickRandomCoverAccent avoids last 3 recent books');

  // 4. Route predicates contract
  assert.equal(isBookIndexRoute('/library'), false);
  assert.equal(isBookIndexRoute('/library/'), false);
  assert.equal(isBookIndexRoute('/library/abc-123'), true);
  assert.equal(isBookIndexRoute('/library/abc-123/'), true);
  assert.equal(isBookIndexRoute('/library/abc-123/read'), false);
  assert.equal(isBookIndexRoute('/library/abc-123/read/'), false);

  assert.equal(isReaderRoute('/library'), false);
  assert.equal(isReaderRoute('/library/abc-123'), false);
  assert.equal(isReaderRoute('/library/abc-123/read'), true);
  assert.equal(isReaderRoute('/library/abc-123/read/'), true);

  assert.equal(extractBookIdFromPath('/library'), null);
  assert.equal(extractBookIdFromPath('/library/book-42'), 'book-42');
  assert.equal(extractBookIdFromPath('/library/book-42/read'), 'book-42');
  assert.equal(extractBookIdFromPath('/library/book%2042/read'), 'book 42');

  assert.equal(isNotesStudioRoute('/notes'), false);
  assert.equal(isNotesStudioRoute('/notes/note-1'), true);
  assert.equal(isNotesStudioRoute('/notes/note-1/'), true);
  console.log('  [PASS] Route predicates match Option A topology cleanly');

  console.log('ALL COVER & ROUTE PREDICATE SELF-CHECKS PASSED (4/4).');
}

run();
