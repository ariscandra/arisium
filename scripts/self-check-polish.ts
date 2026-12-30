import assert from 'node:assert/strict';
import {
  AUDIO_PREFS_STORAGE_KEY,
  DEFAULT_AUDIO_PREFS,
  getAmbientAudioServerSnapshot,
  getAmbientAudioSnapshot,
  readAudioPrefs,
  writeAudioPrefs,
} from '@/lib/audio/ambient-engine';
import { formatReadingTime } from '@/lib/import/sanitize';
import {
  DAILIES_CELEBRATED_DATE_KEY,
  DAILIES_COMPLETE_BUBBLE_TEXT,
  shouldCelebrateDailiesToday,
} from '@/lib/mochi/proactive-bubbles';
import {
  createProceduralMochiSfx,
  type MochiSfxEvent,
} from '@/lib/mochi/sfx';

class MemoryStorage implements Pick<Storage, 'getItem' | 'setItem'> {
  private map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

function run() {
  console.log('Running Pass 17 polish self-check...');

  // 1. formatReadingTime edge cases
  assert.equal(formatReadingTime(0), '0 min');
  assert.equal(formatReadingTime(120), '1 min');
  assert.equal(formatReadingTime(2400), '10 min');
  assert.equal(formatReadingTime(14400), '1h');
  assert.equal(formatReadingTime(18000), '1h 15m');

  // remainingRatio variations
  assert.equal(formatReadingTime(2400, 0), '0 min');
  assert.equal(formatReadingTime(2400, 0.5), '5 min');
  assert.equal(formatReadingTime(2400, 1), '10 min');
  assert.equal(formatReadingTime(120, 0.1), '1 min');

  // Invalid / negative / out-of-range inputs
  assert.equal(formatReadingTime(-500), '0 min');
  assert.equal(formatReadingTime(Number.NaN), '0 min');
  assert.equal(formatReadingTime(Number.POSITIVE_INFINITY), '0 min');
  assert.equal(formatReadingTime(2400, -0.5), '0 min');
  assert.equal(formatReadingTime(2400, 2.5), '10 min');
  assert.equal(formatReadingTime(2400, Number.NaN), '10 min');
  assert.equal(formatReadingTime(2400, 1, 0), '10 min');
  assert.equal(formatReadingTime(2400, 1, -120), '10 min');
  assert.equal(formatReadingTime(2400, 1, Number.NaN), '10 min');
  console.log('  [PASS] formatReadingTime edge cases & remainingRatio guards');

  // 2. ambient-engine SSR-safe defaults & localStorage serialization / fallback
  assert.deepEqual(DEFAULT_AUDIO_PREFS, {
    rainEnabled: false,
    humEnabled: false,
    volume: 0.35,
    mochiSfxEnabled: false,
  });

  const serverSnap1 = getAmbientAudioServerSnapshot();
  const serverSnap2 = getAmbientAudioServerSnapshot();
  assert.equal(Object.is(serverSnap1, serverSnap2), true);
  assert.equal(serverSnap1.rainEnabled, false);
  assert.equal(serverSnap1.humEnabled, false);
  assert.equal(serverSnap1.mochiSfxEnabled, false);
  assert.equal(serverSnap1.volume, 0.35);
  assert.equal(serverSnap1.unlocked, false);

  const clientSnap1 = getAmbientAudioSnapshot();
  const clientSnap2 = getAmbientAudioSnapshot();
  assert.equal(Object.is(clientSnap1, clientSnap2), true);
  assert.equal(clientSnap1.rainEnabled, false);
  assert.equal(clientSnap1.humEnabled, false);
  assert.equal(clientSnap1.mochiSfxEnabled, false);
  assert.equal(clientSnap1.volume, 0.35);

  const mem = new MemoryStorage();
  assert.deepEqual(readAudioPrefs(mem), DEFAULT_AUDIO_PREFS);
  assert.deepEqual(readAudioPrefs(null), DEFAULT_AUDIO_PREFS);

  writeAudioPrefs(
    {
      rainEnabled: true,
      humEnabled: true,
      volume: 0.62,
      mochiSfxEnabled: true,
    },
    mem,
  );
  assert.deepEqual(readAudioPrefs(mem), {
    rainEnabled: true,
    humEnabled: true,
    volume: 0.62,
    mochiSfxEnabled: true,
  });

  // Clamping & malformed JSON fallback
  writeAudioPrefs(
    {
      rainEnabled: false,
      humEnabled: true,
      volume: 5.2,
      mochiSfxEnabled: false,
    },
    mem,
  );
  assert.equal(readAudioPrefs(mem).volume, 1);

  writeAudioPrefs(
    {
      rainEnabled: false,
      humEnabled: false,
      volume: -0.4,
      mochiSfxEnabled: false,
    },
    mem,
  );
  assert.equal(readAudioPrefs(mem).volume, 0);

  mem.setItem(AUDIO_PREFS_STORAGE_KEY, '{not valid json');
  assert.deepEqual(readAudioPrefs(mem), DEFAULT_AUDIO_PREFS);

  mem.setItem(
    AUDIO_PREFS_STORAGE_KEY,
    JSON.stringify({
      rainEnabled: 'yes',
      humEnabled: 1,
      volume: 'loud',
      mochiSfxEnabled: null,
    }),
  );
  assert.deepEqual(readAudioPrefs(mem), DEFAULT_AUDIO_PREFS);
  console.log('  [PASS] ambient-engine SSR defaults & storage serialization');

  // 3. createProceduralMochiSfx() no-op safety in Node/SSR & muted state
  const sfx = createProceduralMochiSfx();
  const events: readonly MochiSfxEvent[] = [
    'meow',
    'purr',
    'trill',
    'hop',
    'treat',
    'alert',
  ];
  for (const event of events) {
    assert.doesNotThrow(() => sfx.play(event), `sfx.play('${event}') must not throw`);
  }
  assert.doesNotThrow(() => sfx.dispose?.());
  console.log('  [PASS] createProceduralMochiSfx no-op safe across all 6 events');

  // 4. Daily celebration date-guard logic
  const dailyMem = new MemoryStorage();
  assert.equal(
    DAILIES_COMPLETE_BUBBLE_TEXT,
    'All dailies cleared for today. Proud of you, nya~',
  );
  assert.equal(shouldCelebrateDailiesToday('2026-12-30', dailyMem), true);
  assert.equal(dailyMem.getItem(DAILIES_CELEBRATED_DATE_KEY), '2026-12-30');
  assert.equal(shouldCelebrateDailiesToday('2026-12-30', dailyMem), false);
  assert.equal(shouldCelebrateDailiesToday('2026-12-31', dailyMem), true);
  assert.equal(dailyMem.getItem(DAILIES_CELEBRATED_DATE_KEY), '2026-12-31');
  assert.equal(shouldCelebrateDailiesToday('2026-12-31', dailyMem), false);
  assert.equal(shouldCelebrateDailiesToday('', dailyMem), false);
  assert.equal(shouldCelebrateDailiesToday('2026-12-31', null), false);
  console.log('  [PASS] daily celebration date-guard fires once per calendar day');

  console.log('ALL PASS 17 POLISH SELF-CHECKS PASSED (4/4).');
}

run();
