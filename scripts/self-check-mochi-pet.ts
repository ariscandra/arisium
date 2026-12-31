import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BOWL_GRAVITY_PX_S2,
  BOWL_PERSIST_DEBOUNCE_MS,
  MochiBowlEngine,
  checkWallClockAutoRefill,
  getBowlVisualState,
} from '@/lib/mochi/bowl-engine';
import { workspaceBus, type MochiAnimState } from '@/lib/mochi/events';
import {
  AUTO_HUNGER_INTERVAL_MS,
  HEAD_TILT_DWELL_MS,
  IDLE_SLEEP_MS,
  MochiPetEngine,
  WELCOME_BACK_GREETING,
  getAdaptiveTickMs,
  getEnergyDrainMultiplier,
  getFlippedAnchorX,
  isLateNightHour,
} from '@/lib/mochi/pet-engine';
import {
  BUBBLE_EVENT_COOLDOWN_MS,
  BUBBLE_GLOBAL_COOLDOWN_MS,
  BUBBLE_TASK_COMPLETED_COOLDOWN_MS,
  BUBBLE_TYPING_GRACE_MS,
  MOCHI_MICRO_BUBBLES,
  NOTE_COMPANION_PAUSE_MS,
  computeCalendarDayGap,
  createEmptyBubbleLedger,
  evaluateEventBubble,
  evaluateProactiveBubble,
  formatLocalDateKey,
  getBubbleSuppressionReason,
  getEventBubbleSuppressionReason,
  recordBubbleShown,
  type BubbleEvaluationData,
  type BubbleSuppressionContext,
} from '@/lib/mochi/proactive-bubbles';
import { noopMochiSfx } from '@/lib/mochi/sfx';
import {
  MOCHI_ANIMS,
  MOCHI_ATLAS,
  MOCHI_FX,
  PERSIAN_CLIPS,
  computePixelScale,
  kFrameAnchors,
  resolvePersianFrame,
} from '@/lib/mochi/sprite-manifest';
import {
  createDefaultMochiState,
  type LibraryItem,
  type PinnedSite,
  type Task,
} from '@/lib/types';

function approx(actual: number, expected: number, eps = 0.05, label = '') {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label}: expected ${expected} ± ${eps}, got ${actual}`,
  );
}

const BANNED_COPY_WORDS = [
  'seamless',
  'elevate',
  'delightful',
  'supercharge',
  'unlock',
  'harness',
  'magic',
  'oops',
  'curated',
  'ai-powered',
  'command center',
];

function assertC1ToC15Copy(text: string, label: string) {
  assert.ok(!text.includes('—'), `${label}: em-dash prohibited in "${text}"`);
  assert.ok(
    !text.includes('!!') && !text.includes('!?'),
    `${label}: stacked exclamation prohibited in "${text}"`,
  );
  assert.ok(
    !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text),
    `${label}: decorative emoji prohibited in "${text}"`,
  );
  const lower = text.toLowerCase();
  for (const word of BANNED_COPY_WORDS) {
    assert.ok(
      !lower.includes(word),
      `${label}: banned word "${word}" found in "${text}"`,
    );
  }
}

// 1. Persian V2.5 sprite manifest, 29->19 clip coverage, x=16 flip symmetry, & DPR integer scaling
{
  const appRoot = process.cwd();
  const manifestSource = fs.readFileSync(
    path.join(appRoot, 'src', 'lib', 'mochi', 'sprite-manifest.ts'),
    'utf8',
  );
  assert.ok(
    !manifestSource.includes('mochi-maine-coon.png') &&
      !manifestSource.includes('mochi-fx.png'),
    'sprite-manifest.ts must contain zero legacy PNG sheet references',
  );

  const canonicalClips = Object.keys(PERSIAN_CLIPS);
  assert.equal(canonicalClips.length, 19, 'Exactly 19 canonical Persian clips required');

  const allStates = Object.keys(MOCHI_ANIMS) as MochiAnimState[];
  assert.equal(allStates.length, 29, 'All 29 MochiAnimState definitions must exist');
  for (const state of allStates) {
    const def = MOCHI_ANIMS[state];
    assert.ok(
      def.clipKey in PERSIAN_CLIPS,
      `${state} must map to a canonical Persian clip`,
    );
    assert.equal(
      def.anchors.length,
      def.frames,
      `${state} anchors length must match frames`,
    );
    assert.equal(kFrameAnchors[state], def.anchors);
    const resolved = resolvePersianFrame(state, 0);
    assert.equal(resolved.frame.length, 32, `${state} frame height must be 32`);
    assert.equal(resolved.frame[0].length, 32, `${state} frame width must be 32`);
  }

  // Pass 16 R2-14 un-aliased clips check
  assert.equal(MOCHI_ANIMS.GROOM.clipKey, 'GROOM_PAW');
  assert.equal(MOCHI_ANIMS.GROOM.frames, 4);
  assert.equal(MOCHI_ANIMS.GROOM.frameMs, 200);
  assert.equal(MOCHI_ANIMS.LOAF.clipKey, 'LOAF_AWAKE');
  assert.equal(MOCHI_ANIMS.LOAF.frames, 4);
  assert.equal(MOCHI_ANIMS.LOAF.frameMs, 420);
  assert.notEqual(MOCHI_ANIMS.LOAF.clipKey, MOCHI_ANIMS.CURL_SLEEP.clipKey);
  assert.equal(MOCHI_ANIMS.CURIOUS_LOOK.clipKey, 'HEAD_TILT');
  assert.equal(MOCHI_ANIMS.CURIOUS_LOOK.frames, 3);
  assert.equal(MOCHI_ANIMS.CURIOUS_LOOK.frameMs, 240);
  assert.equal(MOCHI_ANIMS.CROUCH.clipKey, 'POUNCE_WIGGLE');
  assert.equal(MOCHI_ANIMS.CROUCH.frames, 4);
  assert.equal(MOCHI_ANIMS.CROUCH.frameMs, 110);
  assert.equal(MOCHI_ANIMS.CROUCH.tickMs, 33);
  assert.equal(MOCHI_ANIMS.YAWN.clipKey, 'YAWN_SIT');
  assert.equal(MOCHI_ANIMS.YAWN.frames, 4);
  assert.equal(MOCHI_ANIMS.YAWN.frameMs, 220);
  assert.equal(MOCHI_ANIMS.YAWN.loop, false);

  // Exact subset frame checks
  assert.deepEqual([...MOCHI_ANIMS.CROUCH.frameIndices], [0, 1, 2, 3]);
  assert.deepEqual([...MOCHI_ANIMS.POUNCE.frameIndices], [0, 1, 2]);
  assert.deepEqual([...MOCHI_ANIMS.JUMP_JOY.frameIndices], [0, 1, 2, 3]);
  assert.deepEqual([...MOCHI_ANIMS.LAND.frameIndices], [2, 3]);
  assert.deepEqual([...MOCHI_ANIMS.LOAF.frameIndices], [0, 1, 2, 3]);
  assert.deepEqual([...MOCHI_ANIMS.LIE_DOWN.frameIndices], [0]);
  assert.deepEqual([...MOCHI_ANIMS.WAKE_UP.frameIndices], [3]);
  assert.deepEqual([...MOCHI_ANIMS.ROLL_OVER.frameIndices], [0]);
  assert.deepEqual([...MOCHI_ANIMS.ROLL_BACK.frameIndices], [2]);
  assert.deepEqual([...MOCHI_ANIMS.MEOW_CHAT.frameIndices], [1, 2]);
  assert.deepEqual([...MOCHI_ANIMS.THINKING.frameIndices], [0, 2]);

  // EAR_TWITCH micro-clip resolution
  const earFrame = resolvePersianFrame('EAR_TWITCH', 1);
  assert.equal(earFrame.clipKey, 'EAR_TWITCH');
  assert.equal(earFrame.frame.length, 32);

  for (const rolled of ['ROLL_OVER', 'BELLY_UP', 'ROLL_BACK'] as const) {
    for (const anchor of kFrameAnchors[rolled]) {
      assert.equal(anchor.upright, false, `${rolled} must mark upright=false`);
    }
  }

  assert.equal(MOCHI_ATLAS.artSize, 32);
  assert.equal(getFlippedAnchorX(16), 16);
  assert.equal(getFlippedAnchorX(0), 32);
  assert.equal(getFlippedAnchorX(20), 12);
  assert.equal(getFlippedAnchorX(MOCHI_ATLAS.cellW), 0);

  // Integer physical scaling at Windows 1.25x fractional DPR (zero shimmer)
  const scale125 = computePixelScale(64, 1.25);
  assert.equal(Number.isInteger(scale125.k), true);
  assert.equal(scale125.k, 3);
  assert.equal(scale125.backingPx, 96);
  approx(scale125.cssPx, 76.8, 0.01, '1.25x integer CSS px');

  assert.ok(MOCHI_FX.heart && MOCHI_FX.zzz && MOCHI_FX.sparkle && MOCHI_FX.crumb);
  noopMochiSfx.play('meow');
}

// 2. Initial needs & exact drain/recovery rates + 1.0x late-night circadian tuning
{
  assert.equal(isLateNightHour(23), true);
  assert.equal(isLateNightHour(2), true);
  assert.equal(isLateNightHour(6), true);
  assert.equal(isLateNightHour(7), false);
  assert.equal(isLateNightHour(14), false);
  assert.equal(getEnergyDrainMultiplier(2), 1.0);
  assert.equal(getEnergyDrainMultiplier(14), 1.0);

  let now = 1_750_000_000_000;
  const dayEngine = new MochiPetEngine({ now: () => now, rng: () => 0.5 });
  const nightEngine = new MochiPetEngine({ now: () => now, rng: () => 0.5 });

  assert.deepEqual(dayEngine.needs, { energy: 80, boredom: 30, affection: 50 });

  dayEngine.setAnim('WALK', 20_000);
  nightEngine.setAnim('WALK', 20_000);
  for (let i = 0; i < 20; i++) {
    now += 500;
    dayEngine.tick(500, now, 14); // 14:00 daytime
    nightEngine.tick(500, now, 2); // 02:00 late night
  }
  // 10s of WALK -> -1.5 energy, -15 boredom, +0.5 affection (identical 1.0x day & night!)
  approx(dayEngine.needs.energy, 78.5, 0.05, 'day walk energy');
  approx(nightEngine.needs.energy, 78.5, 0.05, 'night walk energy (1.0x)');
  approx(dayEngine.needs.boredom, 15.0, 0.05, 'walk boredom');
  approx(dayEngine.needs.affection, 50.5, 0.05, 'walk affection');

  // 10s of TROT -> -3.5 energy, -25 boredom (clamped at 0)
  dayEngine.setAnim('TROT', 20_000);
  for (let i = 0; i < 20; i++) {
    now += 500;
    dayEngine.tick(500, now, 14);
  }
  approx(dayEngine.needs.energy, 75.0, 0.05, 'trot energy');
  approx(dayEngine.needs.boredom, 0, 0.05, 'trot boredom floor');

  // 10s of CURL_SLEEP -> +3.0 energy
  dayEngine.setAnim('CURL_SLEEP', 20_000);
  for (let i = 0; i < 20; i++) {
    now += 500;
    dayEngine.tick(500, now, 2);
  }
  approx(dayEngine.needs.energy, 78.0, 0.05, 'sleep energy recovery');

  // Late-night idle autonomy favors LOAF/IDLE_SIT/GROOM/YAWN (roll 0.2 -> LOAF, 0.78 -> YAWN)
  const lateChoice = new MochiPetEngine({ now: () => now, rng: () => 0.2 });
  lateChoice.setAnim('IDLE_SIT', 100);
  lateChoice.tick(200, now + 200, 2);
  assert.equal(lateChoice.anim, 'LOAF', 'Late-night roll 0.2 chooses cozy LOAF');

  const lateYawn = new MochiPetEngine({ now: () => now, rng: () => 0.78 });
  lateYawn.setAnim('IDLE_SIT', 100);
  lateYawn.tick(200, now + 200, 2);
  assert.equal(lateYawn.anim, 'YAWN', 'Late-night roll 0.78 chooses cozy YAWN');
}

// 3. Pre-nap yawn -> LIE_DOWN -> CURL_SLEEP (approaching 5 min idle or energy < 22)
{
  let now = 1_750_000_000_000;
  const engine = new MochiPetEngine({ now: () => now, rng: () => 0.5 });
  // Advance to IDLE_SLEEP_MS - 10s -> pre-nap YAWN
  now += IDLE_SLEEP_MS - 10_000;
  engine.tick(100, now, 23);
  assert.equal(engine.anim, 'YAWN', 'Approaching 5m idle triggers pre-nap YAWN');
  for (let i = 0; i < 12; i++) {
    now += 150;
    engine.tick(150, now, 23);
    if ((engine.anim as string) === 'LIE_DOWN') break;
  }
  assert.equal(engine.anim, 'LIE_DOWN', 'Pre-nap YAWN chains into LIE_DOWN');
  for (let i = 0; i < 6; i++) {
    now += 150;
    engine.tick(150, now, 23);
  }
  assert.equal(engine.anim, 'CURL_SLEEP', 'LIE_DOWN chains into CURL_SLEEP');
  assert.equal(engine.fx?.key, 'zzz');
}

// 4. RestoreNeeds (>= 30 min away)
{
  const now = 1_750_000_000_000;
  const engine = new MochiPetEngine({
    initialNeeds: { energy: 40, boredom: 50, affection: 50 },
    now: () => now,
  });

  const shortRes = engine.restoreNeeds(10 * 60 * 1000, now + 10 * 60 * 1000);
  assert.equal(shortRes.welcomeBack, false);

  const longRes = engine.restoreNeeds(40 * 60 * 1000, now + 50 * 60 * 1000);
  assert.equal(longRes.welcomeBack, true);
  assert.equal(longRes.greeting, WELCOME_BACK_GREETING);
  assert.ok(engine.needs.energy >= 90, `rested energy ${engine.needs.energy} >= 90`);
  approx(engine.needs.affection, 70 + 10 * 60 * 0.05, 0.2, 'affection gain after 40m');
  assert.equal(engine.anim, 'WAKE_STRETCH');
}

// 5. Stroke petting: ignores >80px teleports, hits 110 logical px -> ROLL_OVER/BELLY_UP or KNEAD
{
  let now = 1_750_000_000_000;
  const bellyEngine = new MochiPetEngine({ now: () => now, rng: () => 0.2 });
  assert.equal(bellyEngine.onStroke(120, 0, 2, now), false);
  assert.equal(bellyEngine.petProgress, 0);

  for (let i = 0; i < 4; i++) {
    assert.equal(bellyEngine.onStroke(44, 0, 2, now), true);
    assert.equal(bellyEngine.anim, 'PURR');
    assert.equal(bellyEngine.fx?.key, 'heart');
  }
  bellyEngine.onStroke(44, 0, 2, now);
  assert.equal(bellyEngine.anim, 'ROLL_OVER');
  approx(bellyEngine.needs.affection, 25, 0.1, 'belly rub affection -25');
  assert.equal(bellyEngine.getCurrentAnchor().upright, false);

  for (let i = 0; i < 6; i++) {
    now += 150;
    bellyEngine.tick(150, now, 14);
  }
  assert.equal(bellyEngine.anim, 'BELLY_UP');
  assert.equal(bellyEngine.getCurrentAnchor().upright, false);

  const kneadEngine = new MochiPetEngine({ now: () => now, rng: () => 0.8 });
  for (let i = 0; i < 5; i++) {
    kneadEngine.onStroke(44, 0, 2, now);
  }
  assert.equal(kneadEngine.anim, 'KNEAD');
}

// 6. Dropped treat feeding -> TROT -> EAT_TREAT -> JUMP_JOY (-40 affection)
{
  let now = 1_750_000_000_000;
  const engine = new MochiPetEngine({
    initialX: 400,
    initialNeeds: { affection: 60 },
    now: () => now,
  });
  engine.dropTreat(460, now);
  assert.equal(engine.anim, 'TROT');
  assert.equal(engine.droppedTreat?.x, 460);

  let sawEat = false;
  let sawJump = false;
  for (let i = 0; i < 80; i++) {
    now += 50;
    engine.tick(50, now, 14);
    const anim = engine.getSnapshot().anim;
    if (anim === 'EAT_TREAT') sawEat = true;
    if (anim === 'JUMP_JOY') {
      sawJump = true;
      break;
    }
  }
  assert.equal(sawEat, true, 'Must play EAT_TREAT');
  assert.equal(sawJump, true, 'EAT_TREAT must chain into JUMP_JOY');
  assert.equal(engine.droppedTreat, null);
  assert.ok(engine.needs.affection <= 22, `affection reduced by 40 (got ${engine.needs.affection})`);
}

// 7. Scruff hold + gravity fall -> LAND -> PURR (gentle drop)
{
  let now = 1_750_000_000_000;
  const engine = new MochiPetEngine({ now: () => now });
  engine.startHold(500, 40, now);
  assert.equal(engine.anim, 'HELD');
  assert.equal(engine.liftY, 40);
  engine.releaseHold(now);
  assert.equal(engine.anim, 'FALL');

  let sawLand = false;
  let sawPurr = false;
  for (let i = 0; i < 40; i++) {
    now += 33;
    engine.tick(33, now, 14);
    if (engine.anim === 'LAND') sawLand = true;
    if (engine.anim === 'PURR') {
      sawPurr = true;
      break;
    }
  }
  assert.equal(sawLand, true, 'Gravity fall must hit LAND');
  assert.equal(sawPurr, true, 'Gentle drop must chain into PURR');
  assert.equal(engine.liftY, 0);
}

// 8. Fast cursor sweep -> CROUCH -> POUNCE & stayHere/reducedMotion guard
{
  let now = 1_750_000_000_000;
  const engine = new MochiPetEngine({ initialX: 400, now: () => now });
  engine.onCursorMove(680, true, 950, 16, now);
  assert.equal(engine.anim, 'CROUCH');

  let sawPounce = false;
  let maxLift = 0;
  for (let i = 0; i < 60; i++) {
    now += 33;
    engine.tick(33, now, 14);
    const snap = engine.getSnapshot();
    if (snap.anim === 'POUNCE') {
      sawPounce = true;
      maxLift = Math.max(maxLift, snap.liftY);
    }
  }
  assert.equal(sawPounce, true, 'CROUCH must chain into POUNCE');
  assert.ok(maxLift > 15, `POUNCE must arc upward (maxLift=${maxLift})`);

  const stayEngine = new MochiPetEngine({
    initialX: 400,
    config: { stayHere: true },
    now: () => now,
  });
  stayEngine.onCursorMove(680, true, 950, 16, now);
  assert.equal(stayEngine.anim, 'IDLE_SIT', 'stayHere disables pounce');
}

// 9. Adaptive tick cadence & WorkspaceEventBus wiring
{
  assert.equal(getAdaptiveTickMs('WALK', false), 33);
  assert.equal(getAdaptiveTickMs('IDLE_SIT', false), 100);
  assert.equal(getAdaptiveTickMs('CURL_SLEEP', false), 250);
  assert.equal(getAdaptiveTickMs('WALK', true), 250);

  workspaceBus.resetForTest();
  const engine = new MochiPetEngine();
  const detach = engine.attachWorkspaceBus(workspaceBus);

  workspaceBus.emit('task:completed', { taskId: 't1', title: 'Read ch. 4' });
  assert.equal(engine.anim, 'JUMP_JOY');
  assert.equal(engine.fx?.key, 'sparkle');

  workspaceBus.emit('doc:imported', { documentId: 'd1', title: 'New Book' });
  assert.equal(engine.anim, 'JUMP_JOY');
  assert.equal(engine.fx?.key, 'sparkle');

  workspaceBus.emit('library:chapters-synced', {
    documentId: 'd1',
    title: 'New Book',
    addedCount: 2,
    newTotal: 10,
    firstNewChapterIndex: 8,
  });
  assert.equal(engine.anim, 'JUMP_JOY');
  assert.equal(engine.fx?.key, 'sparkle');

  workspaceBus.emit('note:tidied', { targetType: 'note', targetId: 'n1' });
  assert.equal(engine.anim, 'PURR');

  workspaceBus.emit('ai:streaming', { active: true });
  assert.equal(engine.anim, 'THINKING');
  assert.equal(engine.fx?.key, 'thinking');

  workspaceBus.emit('ai:streaming', { active: false });
  workspaceBus.emit('mochi:chat-state', { open: true });
  assert.equal(engine.anim, 'MEOW_CHAT');

  engine.publishPositionIfNeeded(workspaceBus, true);
  assert.equal(workspaceBus.getSnapshot().anim, 'MEOW_CHAT');

  detach();
}

// 10. Pass 12 — Spatial Yielding (`mochi:chat-rect`) on desktop & narrow viewports
{
  let now = 1_750_000_000_000;
  const engine = new MochiPetEngine({
    initialX: 980,
    config: { viewportWidth: 1280, spriteCssWidth: 64 },
    now: () => now,
  });

  // Open desktop chat at left=876 (width 384, right 20 -> maxX = 876 - 64 - 16 = 796)
  engine.setChatRect(
    {
      open: true,
      left: 876,
      top: 200,
      width: 384,
      height: 460,
      viewportWidth: 1280,
    },
    now,
  );
  const [patrolMin, patrolMax] = engine.getActivePatrolBounds();
  assert.equal(patrolMin, 24);
  assert.equal(patrolMax, 796);
  assert.equal(engine.anim, 'TROT', 'Overlapping Mochi must trot left to yield');
  assert.equal(engine.dir, -1);

  // After 1s at 120 px/s, Mochi moves ~120px leftward (980 -> 860)
  for (let i = 0; i < 20; i++) {
    now += 50;
    engine.tick(50, now, 14);
  }
  approx(engine.x, 860, 6, 'yield trot moves at 120 px/s');

  // Continue until arrival at 876 - 64 - 20 = 792 facing right (dir = 1) in ATTENTIVE_CHAT
  for (let i = 0; i < 30; i++) {
    now += 50;
    engine.tick(50, now, 14);
  }
  assert.equal(engine.x, 792);
  assert.equal(engine.dir, 1, 'Arriving after chat yield faces right toward Chat Box');
  assert.equal(engine.anim, 'ATTENTIVE_CHAT');

  // Drag-over-chat guard on releaseHold
  engine.startHold(960, 50, now);
  engine.releaseHold(now);
  for (let i = 0; i < 40; i++) {
    now += 33;
    engine.tick(33, now, 14);
  }
  assert.ok(
    engine.x <= patrolMax,
    `Released over chat must settle <= ${patrolMax}, got ${engine.x}`,
  );
  assert.equal(engine.dir, 1);

  // Closing chat restores full runway bounds & returns to IDLE_SIT
  engine.setChatRect(
    {
      open: false,
      left: 876,
      top: 200,
      width: 384,
      height: 460,
      viewportWidth: 1280,
    },
    now,
  );
  assert.equal(engine.getActivePatrolBounds()[1], 1280 - 64 - 24);
  assert.equal(engine.anim, 'IDLE_SIT');

  // Narrow viewport (< 768px) keeps full runway
  const mobileEngine = new MochiPetEngine({
    initialX: 300,
    config: { viewportWidth: 480, spriteCssWidth: 56 },
    now: () => now,
  });
  mobileEngine.setChatRect(
    {
      open: true,
      left: 16,
      top: 80,
      width: 448,
      height: 400,
      viewportWidth: 480,
    },
    now,
  );
  assert.equal(mobileEngine.getActivePatrolBounds()[1], 480 - 56 - 24);
  assert.equal(mobileEngine.anim, 'MEOW_CHAT');
}

// 11. Pass 12 — Walk-to-Bowl Eating (click-triggered & autonomous hunger)
{
  let now = 1_750_000_000_000;
  let midpointCount = 0;
  let completeResult: { energy: number; boredom: number; lastFedAt: number } | null = null;

  const engine = new MochiPetEngine({
    initialX: 400,
    initialNeeds: { energy: 50, boredom: 40, affection: 50 },
    config: { viewportWidth: 1280, spriteCssWidth: 64 },
    now: () => now,
    onBowlEatMidpoint: () => {
      midpointCount++;
    },
    onBowlEatComplete: (res) => {
      completeResult = res;
    },
  });

  engine.setBowlState({ x: 520, width: 32, foodLevel: 100, lastFedAt: null }, now);
  engine.walkToBowlAndEat(520, 32, 'bowl', now);
  assert.equal(engine.anim, 'TROT', 'Click-triggered bowl feed uses TROT');

  // Step through travel + 3500ms EAT_TREAT
  let sawEat = false;
  for (let i = 0; i < 160; i++) {
    now += 50;
    engine.tick(50, now, 14);
    if (engine.getSnapshot().anim === 'EAT_TREAT') sawEat = true;
    if (completeResult) break;
  }

  assert.equal(sawEat, true, 'Must enter EAT_TREAT at bowl');
  assert.equal(midpointCount, 1, 'Midpoint callback fires exactly once at 1750ms');
  assert.equal(engine.bowlFoodLevel, 75, 'Midpoint deducts 25 food');
  assert.ok(completeResult !== null, 'Completion callback must fire at 3500ms');
  assert.ok(engine.needs.energy >= 80, `Energy restored +35 (got ${engine.needs.energy})`);
  assert.ok(engine.needs.boredom <= 26, `Boredom reduced -15 (got ${engine.needs.boredom})`);
  assert.equal(engine.getSnapshot().anim, 'PURR', 'Bowl eating finishes in PURR');
  assert.equal(engine.fx?.key, 'heart');

  // Ambient EAR_TWITCH micro-clip in BOTH IDLE_SIT and LOAF
  let earNow = 1_750_000_000_000;
  const earEngine = new MochiPetEngine({
    now: () => earNow,
    rng: () => 0.99, // pushes nextBlinkMs (~6s) and stateDurationMs high
  });
  earEngine.setAnim('IDLE_SIT', 20_000);
  let sawEarTwitch = false;
  for (let i = 0; i < 200; i++) {
    earNow += 100;
    earEngine.tick(100, earNow, 14);
    if (earEngine.getActiveVisualClip() === 'EAR_TWITCH') {
      assert.equal(earEngine.anim, 'IDLE_SIT');
      sawEarTwitch = true;
      break;
    }
  }
  assert.equal(sawEarTwitch, true, 'IDLE_SIT triggers ambient EAR_TWITCH micro-clip');

  let loafEarNow = 1_750_000_000_000;
  const loafEarEngine = new MochiPetEngine({
    now: () => loafEarNow,
    rng: () => 0.99,
  });
  loafEarEngine.setAnim('LOAF', 20_000);
  let sawLoafEarTwitch = false;
  for (let i = 0; i < 200; i++) {
    loafEarNow += 100;
    loafEarEngine.tick(100, loafEarNow, 14);
    if (loafEarEngine.isEarTwitching()) {
      assert.equal(loafEarEngine.anim, 'LOAF');
      assert.equal(loafEarEngine.frameIndex, 2);
      sawLoafEarTwitch = true;
      break;
    }
  }
  assert.equal(sawLoafEarTwitch, true, 'LOAF triggers ambient ear twitch without leaving loaf silhouette');

  // Pass 16 R2-14 autonomous chains & contextual reactions
  // 1) Post-meal groom: bowl EAT_TREAT -> PURR -> GROOM (50% chance; rng=0.2 < 0.5)
  let groomNow = 1_750_000_000_000;
  const groomEngine = new MochiPetEngine({
    initialX: 500,
    config: { stayHere: true },
    now: () => groomNow,
    rng: () => 0.2,
  });
  groomEngine.walkToBowlAndEat(520, 32, 'bowl', groomNow);
  let sawPostMealGroom = false;
  for (let i = 0; i < 160; i++) {
    groomNow += 50;
    groomEngine.tick(50, groomNow, 14);
    if (groomEngine.anim === 'GROOM') {
      sawPostMealGroom = true;
      break;
    }
  }
  assert.equal(sawPostMealGroom, true, 'Post-meal PURR chains into GROOM');

  // 2) Post-loaf stretch: LOAF > 10s -> WAKE_STRETCH (35% chance; rng=0.2 < 0.35)
  let stretchNow = 1_750_000_000_000;
  const stretchEngine = new MochiPetEngine({
    now: () => stretchNow,
    rng: () => 0.2,
  });
  stretchEngine.setAnim('LOAF', 11_000);
  for (let i = 0; i < 115; i++) {
    stretchNow += 100;
    stretchEngine.tick(100, stretchNow, 14);
    if (stretchEngine.anim === 'WAKE_STRETCH') break;
  }
  assert.equal(stretchEngine.anim, 'WAKE_STRETCH', 'Leaving LOAF >10s chains into WAKE_STRETCH');

  // 3) Typing-calm posture bias: <15s since keydown suppresses WALK/TROT
  let typeNow = 1_750_000_000_000;
  const typingEngine = new MochiPetEngine({
    initialNeeds: { energy: 80, boredom: 85, affection: 50 },
    now: () => typeNow,
    rng: () => 0.1, // would pick WALK/TROT if not typing-calm
  });
  typingEngine.markTypingActivity(typeNow);
  typingEngine.setAnim('IDLE_SIT', 100);
  typeNow += 200;
  typingEngine.tick(200, typeNow, 14);
  assert.equal(typingEngine.anim, 'LOAF', 'Typing-calm bias suppresses WALK/TROT in favor of LOAF');

  // 4) Hyper-mode playful CROUCH -> POUNCE
  let hyperNow = 1_750_000_000_000;
  const hyperEngine = new MochiPetEngine({
    initialNeeds: { energy: 80, boredom: 70, affection: 50 },
    config: { activityLevel: 'hyper' },
    now: () => hyperNow,
    rng: () => 0.5,
  });
  hyperEngine.setAnim('IDLE_SIT', 100);
  hyperNow += 200;
  hyperEngine.tick(200, hyperNow, 14);
  assert.equal(hyperEngine.anim, 'CROUCH', 'Hyper bored Mochi enters CROUCH (POUNCE_WIGGLE)');

  // 5) Cursor-proximity HEAD_TILT (450ms linger within 1.4-4.0 widths)
  let tiltNow = 1_750_000_000_000;
  const tiltEngine = new MochiPetEngine({
    initialX: 400,
    config: { spriteCssWidth: 64 },
    now: () => tiltNow,
  });
  // Cursor at 400 + 32 + 160 = 592 (2.5 sprite widths right)
  for (let i = 0; i < 10; i++) {
    tiltNow += 50;
    tiltEngine.onCursorMove(592, true, 10, 50, tiltNow);
  }
  assert.ok(HEAD_TILT_DWELL_MS === 450);
  assert.equal(tiltEngine.anim, 'CURIOUS_LOOK', '450ms nearby cursor linger triggers HEAD_TILT');

  // 6) Active-import curiosity -> CURIOUS_LOOK (HEAD_TILT)
  let impNow = 1_750_000_000_000;
  const impEngine = new MochiPetEngine({ now: () => impNow });
  impEngine.setActiveImportPending(true, impNow);
  impNow += 100;
  impEngine.tick(100, impNow, 14);
  assert.equal(impEngine.anim, 'CURIOUS_LOOK', 'Active background import triggers HEAD_TILT curiosity');

  // Autonomous hunger check: awake + idle + >= 90m unfed triggers WALK to bowl
  let autoNow = 1_750_000_000_000;
  const hungryEngine = new MochiPetEngine({
    initialX: 350,
    initialNeeds: { energy: 80, boredom: 20, affection: 50 },
    lastFedAt: autoNow - AUTO_HUNGER_INTERVAL_MS - 1000,
    now: () => autoNow,
  });
  hungryEngine.setBowlState({ x: 600, width: 32, foodLevel: 50 }, autoNow);
  autoNow += 100;
  hungryEngine.tick(100, autoNow, 14);
  assert.equal(
    hungryEngine.anim,
    'WALK',
    'Hungry awake idle Mochi autonomously walks to non-empty bowl',
  );
}

// 12. Pass 12 — MochiBowlEngine drag hysteresis, gravity drop, chat clamp, 4 states & auto-refill
{
  let now = 1_750_000_000_000;
  const bowl = new MochiBowlEngine({
    viewportWidth: 1280,
    bowlCssWidth: 32,
    bowlCssHeight: 24,
    xRatio: 0.5,
    foodLevel: 100,
    now: () => now,
  });

  // Visual state thresholds
  assert.equal(getBowlVisualState(100, false), 'full');
  assert.equal(getBowlVisualState(51, false), 'full');
  assert.equal(getBowlVisualState(50, false), 'half');
  assert.equal(getBowlVisualState(1, false), 'half');
  assert.equal(getBowlVisualState(0, false), 'empty');
  assert.equal(getBowlVisualState(100, true), 'refill_sparkle');

  // <= 6px pointer movement is a click, NOT a drag
  bowl.pointerDown(640, 700);
  assert.equal(bowl.pointerMove(644, 697), false, '5px Euclidean stays below 6px hysteresis');
  assert.equal(bowl.pointerUp(now).wasDrag, false);

  // > 6px pointer movement enters drag, lifts above ledge, drops with 1500 px/s^2 gravity
  bowl.pointerDown(640, 700);
  assert.equal(bowl.pointerMove(700, 610), true);
  assert.equal(bowl.dragging, true);
  assert.equal(bowl.liftY, 90);

  // Chat open clamp on release: chatLeft=720 -> max bowl x = 720 - 32 - 12 = 676
  bowl.setChatRect({
    open: true,
    left: 720,
    top: 200,
    width: 384,
    height: 460,
    viewportWidth: 1280,
  });
  const drop = bowl.pointerUp(now);
  assert.equal(drop.wasDrag, true);
  assert.ok(bowl.x <= 676, `Bowl must clamp left of open chat (got ${bowl.x})`);

  // Step gravity drop until settled, then verify 250ms debounced persist signal
  let sawSettled = false;
  let persistedRatio: number | null = null;
  assert.equal(BOWL_GRAVITY_PX_S2, 1500);
  for (let i = 0; i < 40; i++) {
    now += 25;
    const step = bowl.tick(25, now);
    if (step.settled) sawSettled = true;
    if (step.xRatioToPersist !== null) persistedRatio = step.xRatioToPersist;
  }
  assert.equal(sawSettled, true, 'Bowl must settle onto ledge via gravity');
  assert.equal(bowl.liftY, 0);
  assert.ok(
    persistedRatio !== null,
    `Debounced xRatioToPersist fires ${BOWL_PERSIST_DEBOUNCE_MS}ms after landing`,
  );

  // Stateless wall-clock auto-refill across reloads (45 mins default)
  const emptyTime = 1_750_000_000_000;
  const beforeThreshold = checkWallClockAutoRefill({
    bowlFoodLevel: 0,
    bowlAutoRefillMins: 45,
    lastFedAt: emptyTime,
    updatedAt: emptyTime,
    nowMs: emptyTime + 44 * 60_000,
  });
  assert.equal(beforeThreshold.shouldRefill, false);

  const reloadedBowl = new MochiBowlEngine({ now: () => emptyTime + 46 * 60_000 });
  const hydrateRes = reloadedBowl.hydrate(
    {
      bowlXRatio: 0.78,
      bowlFoodLevel: 0,
      bowlLastRefillAt: null,
      bowlAutoRefillMins: 45,
      lastFedAt: emptyTime,
      updatedAt: emptyTime,
    },
    1280,
    32,
    24,
    emptyTime + 46 * 60_000,
  );
  assert.equal(hydrateRes.autoRefilled, true, 'Empty bowl auto-refills on reload after threshold');
  assert.equal(reloadedBowl.foodLevel, 100);
  assert.equal(reloadedBowl.getSnapshot(emptyTime + 46 * 60_000).visualState, 'refill_sparkle');

  // Verify sparkle animates frames & returns to 'full' after 1000ms
  let sparkleT = emptyTime + 46 * 60_000;
  sparkleT += 150;
  reloadedBowl.tick(150, sparkleT);
  assert.equal(reloadedBowl.getSnapshot(sparkleT).frameIndex, 1);
  sparkleT += 1000;
  reloadedBowl.tick(100, sparkleT);
  assert.equal(reloadedBowl.getSnapshot(sparkleT).visualState, 'full');
}

// 13. Pass 12 — Proactive Bubbles: 6 triggers, "dles" gap math, 7 suppressions & C1-C15 copy
{
  const baseNow = new Date(2026, 4, 15, 14, 0, 0, 0).getTime(); // 2026-05-15 14:00 local
  const today = formatLocalDateKey(baseNow);
  assert.equal(today, '2026-05-15');
  assert.equal(computeCalendarDayGap('2026-05-12', '2026-05-15'), 3);
  assert.equal(computeCalendarDayGap('2026-05-14', '2026-05-15'), 1);

  const makePin = (
    id: string,
    title: string,
    sortOrder: number,
    playedDate: string | null,
  ): PinnedSite => ({
    id,
    title,
    url: `https://example.com/${id}`,
    category: 'dle',
    visualType: 'cartridge',
    accentColor: '#F2B866',
    shellColor: null,
    iconUrl: null,
    description: null,
    sortOrder,
    playedDate,
    lastVisitedAt: null,
    createdAt: baseNow - 10_000,
    updatedAt: baseNow - 10_000,
    deletedAt: null,
  });

  const makeTask = (overrides: Partial<Task> = {}): Task => ({
    id: 'task-1',
    title: 'Review lecture notes',
    description: null,
    columnId: 'todo',
    sortOrder: 0,
    priority: 'medium',
    tags: [],
    dueAt: baseNow - 3600_000, // overdue
    isAllDay: false,
    syncToCalendar: false,
    gcalEventId: null,
    gcalSyncStatus: 'none',
    gcalLastError: null,
    completedAt: null,
    createdAt: baseNow - 10_000,
    updatedAt: baseNow - 10_000,
    deletedAt: null,
    ...overrides,
  });

  const makeDoc = (overrides: Partial<LibraryItem> = {}): LibraryItem => ({
    id: 'doc-1',
    title: 'A Very Long Study Monograph On Distributed Consensus Systems',
    author: 'Author',
    sourceType: 'md',
    sourceUrl: null,
    summary: null,
    tags: [],
    coverAccent: '#C48A3B',
    wordCount: 12_000,
    chapterCount: 8,
    isBookmarked: false,
    currentChapterIndex: 3,
    scrollProgress: 0.45,
    lastReadAt: baseNow - 16 * 3600_000,
    createdAt: baseNow - 86_400_000,
    updatedAt: baseNow - 16 * 3600_000,
    deletedAt: null,
    ...overrides,
  });

  const baseSuppression = (
    overrides: Partial<BubbleSuppressionContext> = {},
  ): BubbleSuppressionContext => ({
    proactiveNudgesEnabled: true,
    mochiProactiveBubbles: true,
    chatOpen: false,
    isTypingElement: false,
    lastKeydownAtMs: 0,
    hasOpenOverlay: false,
    mochiAnim: 'IDLE_SIT',
    nowMs: baseNow,
    ledger: createEmptyBubbleLedger(),
    ...overrides,
  });

  // Verify 5m scheduled cooldown & 90s event lane constants
  assert.equal(BUBBLE_GLOBAL_COOLDOWN_MS, 300_000, 'Scheduled cooldown must be 5m');
  assert.equal(BUBBLE_EVENT_COOLDOWN_MS, 90_000, 'Event lane cooldown must be 90s');
  assert.equal(BUBBLE_TASK_COMPLETED_COOLDOWN_MS, 180_000, 'task_completed cooldown must be 180s');
  assertC1ToC15Copy(WELCOME_BACK_GREETING, 'WELCOME_BACK_GREETING');
  for (const [k, text] of Object.entries(MOCHI_MICRO_BUBBLES)) {
    assertC1ToC15Copy(text, `micro_bubble.${k}`);
  }

  // All 7 suppression rules verified (including hidden tab)
  assert.equal(
    getBubbleSuppressionReason(baseSuppression({ proactiveNudgesEnabled: false })),
    'quiet_study_mode',
  );
  assert.equal(
    getBubbleSuppressionReason(baseSuppression({ mochiProactiveBubbles: false })),
    'bubbles_disabled',
  );
  assert.equal(
    getBubbleSuppressionReason(baseSuppression({ chatOpen: true })),
    'chat_open',
  );
  assert.equal(
    getBubbleSuppressionReason(baseSuppression({ isTypingElement: true })),
    'active_typing',
  );
  assert.equal(
    getBubbleSuppressionReason(
      baseSuppression({ lastKeydownAtMs: baseNow - BUBBLE_TYPING_GRACE_MS + 500 }),
    ),
    'active_typing',
  );
  assert.equal(
    getBubbleSuppressionReason(baseSuppression({ hasOpenOverlay: true })),
    'overlay_open',
  );
  assert.equal(
    getBubbleSuppressionReason(
      baseSuppression({
        ledger: {
          lastShownAt: baseNow - BUBBLE_GLOBAL_COOLDOWN_MS + 1000,
          byTrigger: {},
        },
      }),
    ),
    'global_cooldown',
  );
  assert.equal(
    getBubbleSuppressionReason(baseSuppression({ mochiAnim: 'CURL_SLEEP' })),
    'mochi_busy',
  );
  assert.equal(
    getBubbleSuppressionReason(baseSuppression({ isDocumentHidden: true })),
    'tab_hidden',
  );

  // Event lane independence: scheduled bubble 10s ago does NOT block event lane!
  const recentScheduledLedger = recordBubbleShown(
    createEmptyBubbleLedger(),
    'ambient_chatter',
    baseNow - 10_000,
  );
  assert.equal(
    getBubbleSuppressionReason(baseSuppression({ ledger: recentScheduledLedger })),
    'global_cooldown',
  );
  assert.equal(
    getEventBubbleSuppressionReason(baseSuppression({ ledger: recentScheduledLedger })),
    null,
    'Scheduled bubble must NOT silence independent 90s event lane',
  );

  // Event triggers: new_chapters, doc_imported, task_completed
  const evNewChapters = evaluateEventBubble(
    {
      kind: 'new_chapters',
      documentId: 'doc-ao3',
      title: 'The Long Fic',
      addedCount: 2,
      firstNewChapterIndex: 14,
    },
    baseSuppression({ ledger: recentScheduledLedger }),
  );
  assert.equal(evNewChapters?.triggerId, 'new_chapters');
  assert.equal(
    evNewChapters?.text,
    'New chapters dropped for The Long Fic. (+2, nya~)',
  );
  assert.equal(evNewChapters?.action?.label, 'Read ch. 15');
  assert.equal(
    evNewChapters?.action?.href,
    '/library/doc-ao3/read?chapter=15',
  );
  assertC1ToC15Copy(evNewChapters!.text, 'new_chapters');

  // Event lane enforces 90s cooldown after event bubble shown
  const afterEventLedger = recordBubbleShown(
    recentScheduledLedger,
    'new_chapters',
    baseNow,
    { entityKey: 'doc-ao3' },
  );
  assert.equal(
    getEventBubbleSuppressionReason(
      baseSuppression({ nowMs: baseNow + 30_000, ledger: afterEventLedger }),
    ),
    'event_cooldown',
  );

  const evImported = evaluateEventBubble(
    {
      kind: 'doc_imported',
      documentId: 'doc-new',
      title: 'Clean Guide',
      isMessyPlaintext: false,
    },
    baseSuppression({
      nowMs: baseNow + BUBBLE_EVENT_COOLDOWN_MS + 1000,
      ledger: afterEventLedger,
    }),
  );
  assert.equal(evImported?.triggerId, 'doc_imported');
  assert.equal(evImported?.action?.href, '/library/doc-new');
  assertC1ToC15Copy(evImported!.text, 'doc_imported');

  const evTask = evaluateEventBubble(
    {
      kind: 'task_completed',
      taskId: 'task-99',
      title: 'Ship Pass 16',
    },
    baseSuppression({
      nowMs: baseNow + BUBBLE_EVENT_COOLDOWN_MS + 1000,
      ledger: afterEventLedger,
    }),
  );
  assert.equal(evTask?.triggerId, 'task_completed');
  assert.equal(evTask?.text, 'Nice work checking that off. Happy little hop!');
  assertC1ToC15Copy(evTask!.text, 'task_completed');

  // Priority ordering across scheduled triggers + updated v2.5 copy
  const mochiState = createDefaultMochiState(baseNow);
  mochiState.bowlFoodLevel = 0;
  mochiState.energy = 40;

  const fullData: BubbleEvaluationData = {
    pins: [
      makePin('p1', 'Wordle', 0, '2026-05-12'),
      makePin('p2', 'Connections', 1, '2026-05-11'),
    ],
    tasks: [makeTask({ gcalSyncStatus: 'reconnect_needed' })],
    documents: [makeDoc({ lastReadAt: baseNow - 4 * 3600_000 })], // 4h >= 3h threshold!
    mochiState,
    calendarNeedsReconnect: true,
    sessionStartedAtMs: baseNow - 65 * 60_000,
    activeRoute: '/',
    nowMs: baseNow,
  };

  // #1 Calendar reconnect wins first
  const b1 = evaluateProactiveBubble(fullData, baseSuppression());
  assert.equal(b1?.triggerId, 'calendar_reconnect');
  assertC1ToC15Copy(b1!.text, 'calendar_reconnect');

  // Mark #1 shown & advance past 5m cooldown -> #2 Tasks due
  let ledger = recordBubbleShown(createEmptyBubbleLedger(), 'calendar_reconnect', baseNow);
  const t2 = baseNow + BUBBLE_GLOBAL_COOLDOWN_MS + 1000;
  const b2 = evaluateProactiveBubble(
    { ...fullData, nowMs: t2 },
    baseSuppression({ nowMs: t2, ledger }),
  );
  assert.equal(b2?.triggerId, 'tasks_due');
  assert.equal(b2?.action?.href, '/board');
  assertC1ToC15Copy(b2!.text, 'tasks_due');

  // Mark #2 shown -> #3 Daily "dles" (3-day gap)
  ledger = recordBubbleShown(ledger, 'tasks_due', t2);
  const t3 = t2 + BUBBLE_GLOBAL_COOLDOWN_MS + 1000;
  const b3 = evaluateProactiveBubble(
    { ...fullData, nowMs: t3 },
    baseSuppression({ nowMs: t3, ledger }),
  );
  assert.equal(b3?.triggerId, 'daily_dles');
  assert.equal(
    b3?.text,
    'It has been 3 days since Wordle and Connections. Ready for a warm-up run?',
  );
  assert.equal(b3?.action?.actionType, 'open_url');
  assert.equal(b3?.action?.pinId, 'p1');
  assertC1ToC15Copy(b3!.text, 'daily_dles gap>=2');

  // Daily "dles" variant: played yesterday, 2 unplayed
  const b3b = evaluateProactiveBubble(
    {
      ...fullData,
      calendarNeedsReconnect: false,
      tasks: [],
      pins: [
        makePin('p1', 'Wordle', 0, '2026-05-14'),
        makePin('p2', 'Connections', 1, '2026-05-14'),
      ],
    },
    baseSuppression(),
  );
  assert.equal(
    b3b?.text,
    '2 daily games waiting for you, nya~ Start with Wordle?',
  );
  assertC1ToC15Copy(b3b!.text, 'daily_dles >=2 unplayed');

  // Daily "dles" variant: 1 unplayed left
  const b3c = evaluateProactiveBubble(
    {
      ...fullData,
      calendarNeedsReconnect: false,
      tasks: [],
      pins: [
        makePin('p1', 'Wordle', 0, '2026-05-15'),
        makePin('p2', 'Connections', 1, '2026-05-14'),
      ],
    },
    baseSuppression(),
  );
  assert.equal(b3c?.text, "Just Connections left to wrap up today's dailies.");
  assertC1ToC15Copy(b3c!.text, 'daily_dles 1 unplayed');

  // Mark #3 shown -> #4 Unfinished reading (>= 3h, CTA -> /library/${doc.id}/read)
  ledger = recordBubbleShown(ledger, 'daily_dles', t3);
  const t4 = t3 + BUBBLE_GLOBAL_COOLDOWN_MS + 1000;
  const b4 = evaluateProactiveBubble(
    { ...fullData, nowMs: t4 },
    baseSuppression({ nowMs: t4, ledger }),
  );
  assert.equal(b4?.triggerId, 'unfinished_reading');
  assert.ok(b4!.text.includes('Chapter 4 of '), '1-based chapter index');
  assert.ok(b4!.text.includes('…'), 'Long title truncated cleanly');
  assert.equal(b4?.action?.href, '/library/doc-1/read');
  assertC1ToC15Copy(b4!.text, 'unfinished_reading');

  // Mark #4 shown -> #5 Bowl care (empty+hungry and auto-refill variant)
  ledger = recordBubbleShown(ledger, 'unfinished_reading', t4);
  const t5 = t4 + BUBBLE_GLOBAL_COOLDOWN_MS + 1000;
  const b5 = evaluateProactiveBubble(
    { ...fullData, nowMs: t5 },
    baseSuppression({ nowMs: t5, ledger }),
  );
  assert.equal(b5?.triggerId, 'bowl_care');
  assert.equal(b5?.action?.actionType, 'refill_bowl');
  assertC1ToC15Copy(b5!.text, 'bowl_care');

  const b5Refill = evaluateProactiveBubble(
    { ...fullData, bowlJustRefilled: true, nowMs: t5 },
    baseSuppression({ nowMs: t5, ledger }),
  );
  assert.equal(b5Refill?.triggerId, 'bowl_care');
  assert.equal(b5Refill?.text, 'Ooh, fresh snacks in the bowl, nya~');
  assert.equal(b5Refill?.action, null);
  assertC1ToC15Copy(b5Refill!.text, 'bowl_care refill');

  // Note companion trigger on /notes/[id] with >=150 words and >=15s typing pause
  const noteComp = evaluateProactiveBubble(
    {
      pins: [],
      tasks: [],
      documents: [],
      mochiState: createDefaultMochiState(baseNow),
      calendarNeedsReconnect: false,
      sessionStartedAtMs: baseNow - 10 * 60_000,
      activeRoute: '/notes/note-42',
      activeNote: {
        id: 'note-42',
        wordCount: 180,
        updatedAt: baseNow - 25_000,
        deletedAt: null,
      },
      lastKeydownAtMs: baseNow - NOTE_COMPANION_PAUSE_MS - 1000,
      nowMs: baseNow,
    },
    baseSuppression({ nowMs: baseNow }),
  );
  assert.equal(noteComp?.triggerId, 'note_companion');
  assert.equal(noteComp?.action?.intent, 'brainstorm');
  assertC1ToC15Copy(noteComp!.text, 'note_companion');

  // Mark #5 shown -> #6 Focus stretch break (>= 60m)
  ledger = recordBubbleShown(ledger, 'bowl_care', t5);
  const t6 = t5 + BUBBLE_GLOBAL_COOLDOWN_MS + 1000;
  const b6 = evaluateProactiveBubble(
    { ...fullData, nowMs: t6 },
    baseSuppression({ nowMs: t6, ledger }),
  );
  assert.equal(b6?.triggerId, 'focus_late_night');
  assert.equal(b6?.action?.actionType, 'open_chat');
  assertC1ToC15Copy(b6!.text, 'focus_late_night stretch');

  // Late-night water check-in (02:15 local, < 60m session)
  const lateNightNow = new Date(2026, 4, 16, 2, 15, 0, 0).getTime();
  const b6Night = evaluateProactiveBubble(
    {
      pins: [],
      tasks: [],
      documents: [],
      mochiState: createDefaultMochiState(lateNightNow),
      calendarNeedsReconnect: false,
      sessionStartedAtMs: lateNightNow - 15 * 60_000,
      nowMs: lateNightNow,
    },
    baseSuppression({ nowMs: lateNightNow }),
  );
  assert.equal(b6Night?.triggerId, 'focus_late_night');
  assert.equal(
    b6Night?.text,
    'Quiet late session. Grab a sip of water when you pause, meow.',
  );
  assert.equal(b6Night?.action, null);
  assertC1ToC15Copy(b6Night!.text, 'focus_late_night water');

  // Ambient chatter fallback on / (afternoon)
  const bAmbient = evaluateProactiveBubble(
    {
      pins: [],
      tasks: [],
      documents: [],
      mochiState: createDefaultMochiState(baseNow),
      calendarNeedsReconnect: false,
      sessionStartedAtMs: baseNow - 10 * 60_000,
      activeRoute: '/',
      nowMs: baseNow,
    },
    baseSuppression({ nowMs: baseNow }),
  );
  assert.equal(bAmbient?.triggerId, 'ambient_chatter');
  assert.equal(
    bAmbient?.text,
    'Just loafing on the ledge while you work, purr~',
  );
  assertC1ToC15Copy(bAmbient!.text, 'ambient_chatter afternoon');
}

// 14. Pass 20 R3-2 — Zero-float invariants across POUNCE, HELD, FALL & 60s timeout
{
  const triggerMidPounce = (nowBox: { t: number }) => {
    const engine = new MochiPetEngine({
      initialX: 400,
      config: { viewportWidth: 1280, spriteCssWidth: 64 },
      now: () => nowBox.t,
    });
    engine.onCursorMove(680, true, 950, 16, nowBox.t);
    assert.equal(engine.getSnapshot().anim, 'CROUCH');
    for (let i = 0; i < 60; i++) {
      nowBox.t += 33;
      engine.tick(33, nowBox.t, 14);
      const snap = engine.getSnapshot();
      if (snap.anim === 'POUNCE' && snap.liftY > 10) {
        break;
      }
    }
    assert.equal(engine.getSnapshot().anim, 'POUNCE', 'Engine must reach mid-arc POUNCE');
    assert.ok(engine.liftY > 10, `POUNCE must be airborne (liftY=${engine.liftY})`);
    return engine;
  };

  // 14a. Direct setAnim('TROT') unconditionally clears liftY from HELD, FALL, and POUNCE
  {
    const nowBox = { t: 1_750_000_000_000 };
    const heldEng = new MochiPetEngine({ now: () => nowBox.t });
    heldEng.startHold(500, 64, nowBox.t);
    assert.equal(heldEng.liftY, 64);
    heldEng.setAnim('TROT');
    assert.equal(heldEng.anim, 'TROT');
    assert.equal(heldEng.liftY, 0, 'setAnim(TROT) from HELD resets liftY=0');

    const fallEng = new MochiPetEngine({ now: () => nowBox.t });
    fallEng.startHold(500, 80, nowBox.t);
    fallEng.releaseHold(nowBox.t);
    nowBox.t += 33;
    fallEng.tick(33, nowBox.t, 14);
    assert.equal(fallEng.anim, 'FALL');
    assert.ok(fallEng.liftY > 0);
    fallEng.setAnim('TROT');
    assert.equal(fallEng.anim, 'TROT');
    assert.equal(fallEng.liftY, 0, 'setAnim(TROT) from FALL resets liftY=0');

    const pounceEng = triggerMidPounce(nowBox);
    pounceEng.setAnim('TROT');
    assert.equal(pounceEng.anim, 'TROT');
    assert.equal(pounceEng.liftY, 0, 'setAnim(TROT) from POUNCE resets liftY=0');
  }

  // 14b. Mid-air POUNCE resists external interruptions and lands at liftY === 0
  {
    const nowBox = { t: 1_750_000_000_000 };
    const eng = triggerMidPounce(nowBox);
    eng.onRouteChanged(nowBox.t);
    eng.setStreaming(true, nowBox.t);
    eng.nap(nowBox.t);
    eng.setChatState(true, nowBox.t);
    eng.setChatRect(
      { open: true, left: 876, top: 200, width: 384, height: 460, viewportWidth: 1280 },
      nowBox.t,
    );
    eng.triggerReaction('jump_joy', undefined, 1600, nowBox.t);
    eng.triggerBellyRub(nowBox.t);
    eng.dropTreat(480, nowBox.t);
    assert.equal(eng.anim, 'POUNCE', 'Airborne POUNCE must not be interrupted mid-arc');

    for (let i = 0; i < 40; i++) {
      nowBox.t += 33;
      eng.tick(33, nowBox.t, 14);
    }
    assert.equal(eng.liftY, 0, 'POUNCE must land grounded at liftY === 0');
    assert.notEqual(eng.anim, 'POUNCE');
  }

  // 14c. Mid-air HELD resists external interruptions and grounds cleanly on release
  {
    let now = 1_750_000_000_000;
    const eng = new MochiPetEngine({ now: () => now });
    eng.startHold(500, 72, now);
    eng.onRouteChanged(now);
    eng.setStreaming(true, now);
    eng.nap(now);
    eng.setChatState(true, now);
    eng.setChatRect(
      { open: true, left: 876, top: 200, width: 384, height: 460, viewportWidth: 1280 },
      now,
    );
    eng.triggerReaction('purr', undefined, 1600, now);
    eng.triggerBellyRub(now);
    eng.dropTreat(420, now);
    assert.equal(eng.anim, 'HELD', 'HELD must not be interrupted by external events');
    assert.equal(eng.liftY, 72);

    eng.releaseHold(now);
    assert.equal(eng.anim, 'FALL');
    for (let i = 0; i < 50; i++) {
      now += 33;
      eng.tick(33, now, 14);
    }
    assert.equal(eng.liftY, 0, 'Released HELD must land grounded at liftY === 0');
    assert.notEqual(eng.anim, 'HELD');
    assert.notEqual(eng.anim, 'FALL');
  }

  // 14d. Mid-air FALL resists external interruptions and lands at liftY === 0
  {
    let now = 1_750_000_000_000;
    const eng = new MochiPetEngine({ now: () => now });
    eng.startHold(500, 96, now);
    eng.releaseHold(now);
    now += 33;
    eng.tick(33, now, 14);
    assert.equal(eng.anim, 'FALL');
    assert.ok(eng.liftY > 0);

    eng.onRouteChanged(now);
    eng.setStreaming(true, now);
    eng.nap(now);
    eng.setChatState(true, now);
    eng.triggerReaction('jump_joy', undefined, 1600, now);
    eng.triggerBellyRub(now);
    eng.dropTreat(420, now);
    assert.equal(eng.anim, 'FALL', 'FALL must not be interrupted mid-air');

    for (let i = 0; i < 50; i++) {
      now += 33;
      eng.tick(33, now, 14);
    }
    assert.equal(eng.liftY, 0, 'FALL must land grounded at liftY === 0');
    assert.notEqual(eng.anim, 'FALL');
  }

  // 14e. HELD 60s safety timeout automatically releases into FALL -> grounded liftY === 0
  {
    let now = 1_750_000_000_000;
    const eng = new MochiPetEngine({ now: () => now });
    eng.startHold(500, 84, now);
    assert.equal(eng.anim, 'HELD');
    assert.equal(eng.liftY, 84);

    for (let i = 0; i < 120; i++) {
      now += 500;
      eng.tick(500, now, 14);
    }
    assert.equal(
      eng.anim,
      'FALL',
      'HELD exceeding 60s safety timeout must auto-release into FALL',
    );

    for (let i = 0; i < 60; i++) {
      now += 33;
      eng.tick(33, now, 14);
    }
    assert.equal(eng.liftY, 0, 'Auto-released HELD must finish grounded at liftY === 0');
    assert.notEqual(eng.anim, 'HELD');
    assert.notEqual(eng.anim, 'FALL');
  }
}

console.log('ALL MOCHI PET ENGINE SELF-CHECKS PASSED');
