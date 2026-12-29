import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { workspaceBus, type MochiAnimState } from '@/lib/mochi/events';
import {
  MochiPetEngine,
  WELCOME_BACK_GREETING,
  getAdaptiveTickMs,
  getEnergyDrainMultiplier,
  getFlippedAnchorX,
  isLateNightHour,
} from '@/lib/mochi/pet-engine';
import {
  MOCHI_ANIMS,
  MOCHI_ATLAS,
  MOCHI_FX,
  kFrameAnchors,
} from '@/lib/mochi/sprite-manifest';
import { noopMochiSfx } from '@/lib/mochi/sfx';

function approx(actual: number, expected: number, eps = 0.05, label = '') {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label}: expected ${expected} ± ${eps}, got ${actual}`,
  );
}

// 1. Sprite atlas files, byte caps, manifest completeness & flipped anchor math
{
  const appRoot = process.cwd();
  const atlasSize = fs.statSync(
    path.join(appRoot, 'public', 'sprites', 'mochi-maine-coon.png'),
  ).size;
  const fxSize = fs.statSync(
    path.join(appRoot, 'public', 'sprites', 'mochi-fx.png'),
  ).size;
  assert.ok(atlasSize > 1000 && atlasSize <= 18 * 1024, `atlas size ${atlasSize} B > 18 KB`);
  assert.ok(fxSize > 100 && fxSize <= 3 * 1024, `fx size ${fxSize} B > 3 KB`);

  const allStates = Object.keys(MOCHI_ANIMS) as MochiAnimState[];
  assert.equal(allStates.length, 29, 'All 29 MochiAnimState definitions must exist');
  for (const state of allStates) {
    const def = MOCHI_ANIMS[state];
    assert.equal(
      def.anchors.length,
      def.frames,
      `${state} anchors length must match frames`,
    );
    assert.equal(kFrameAnchors[state], def.anchors);
  }
  for (const rolled of ['ROLL_OVER', 'BELLY_UP', 'ROLL_BACK'] as const) {
    for (const anchor of kFrameAnchors[rolled]) {
      assert.equal(anchor.upright, false, `${rolled} must mark upright=false`);
    }
  }
  assert.equal(getFlippedAnchorX(26), 22);
  assert.equal(getFlippedAnchorX(0), 48);
  assert.equal(getFlippedAnchorX(MOCHI_ATLAS.cellW), 0);
  assert.ok(MOCHI_FX.treat_bowl_full && MOCHI_FX.mochi_head);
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

  // Late-night idle autonomy favors LOAF/IDLE_SIT (roll 0.4 -> LOAF)
  const lateChoice = new MochiPetEngine({ now: () => now, rng: () => 0.4 });
  lateChoice.setAnim('IDLE_SIT', 100);
  lateChoice.tick(200, now + 200, 2);
  assert.equal(lateChoice.anim, 'LOAF', 'Late-night roll 0.4 chooses cozy LOAF');
}

// 3. Idle sleep after 5 min (300_000 ms) and low energy (<15)
{
  let now = 1_750_000_000_000;
  const engine = new MochiPetEngine({ now: () => now, rng: () => 0.5 });
  // Advance 5 minutes with no user activity
  now += 300_000;
  engine.tick(100, now, 23);
  assert.equal(engine.anim, 'LIE_DOWN', 'Idle >=5 min starts LIE_DOWN');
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
  // Teleport > 80px ignored
  assert.equal(bellyEngine.onStroke(120, 0, 2, now), false);
  assert.equal(bellyEngine.petProgress, 0);

  // Feed 22 logical px per stroke (44 CSS px @ 2x) x 5 = 110 logical px
  for (let i = 0; i < 4; i++) {
    assert.equal(bellyEngine.onStroke(44, 0, 2, now), true);
    assert.equal(bellyEngine.anim, 'PURR');
    assert.equal(bellyEngine.fx?.key, 'heart');
  }
  // 5th stroke hits threshold -> ROLL_OVER (rng 0.2 < 0.5), affection -25
  bellyEngine.onStroke(44, 0, 2, now);
  assert.equal(bellyEngine.anim, 'ROLL_OVER');
  approx(bellyEngine.needs.affection, 25, 0.1, 'belly rub affection -25');
  assert.equal(bellyEngine.getCurrentAnchor().upright, false);

  // Advance ROLL_OVER -> BELLY_UP
  for (let i = 0; i < 6; i++) {
    now += 150;
    bellyEngine.tick(150, now, 14);
  }
  assert.equal(bellyEngine.anim, 'BELLY_UP');
  assert.equal(bellyEngine.getCurrentAnchor().upright, false);

  // rng >= 0.5 chooses KNEAD
  const kneadEngine = new MochiPetEngine({ now: () => now, rng: () => 0.8 });
  for (let i = 0; i < 5; i++) {
    kneadEngine.onStroke(44, 0, 2, now);
  }
  assert.equal(kneadEngine.anim, 'KNEAD');
}

// 6. Treat feeding -> TROT -> EAT_TREAT -> JUMP_JOY (-40 affection)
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

  // Step until Mochi reaches treat & finishes eating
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
  engine.onCursorMove(680, true, 950, 16, now); // > 400*2 px/s within 5.5 widths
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

console.log('ALL MOCHI PET ENGINE SELF-CHECKS PASSED');
