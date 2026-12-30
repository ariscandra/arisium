import { requestSfxAudioContext } from '@/lib/audio/ambient-engine';

export type MochiSfxEvent =
  | 'meow'
  | 'purr'
  | 'trill'
  | 'hop'
  | 'treat'
  | 'alert';

export interface MochiSfxHook {
  /** Called by pet-engine on state transitions; strictly no-op when muted or audio is locked */
  play(event: MochiSfxEvent): void;
  dispose?(): void;
}

export const noopMochiSfx: MochiSfxHook = {
  play() {
    // Visual-only fallback when audio is disabled
  },
};

const MAX_SFX_GAIN = 0.08;

function resolveSfxGain(volume: number, scale = 1): number {
  const safeVol = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.35;
  return Math.min(MAX_SFX_GAIN, Math.max(0.004, MAX_SFX_GAIN * safeVol * scale));
}

function scheduleTone(
  ctx: AudioContext,
  options: {
    type: OscillatorType;
    startTime: number;
    durationSec: number;
    startFreq: number;
    midFreq?: number;
    endFreq: number;
    peakGain: number;
    attackSec?: number;
  },
): void {
  const {
    type,
    startTime,
    durationSec,
    startFreq,
    midFreq,
    endFreq,
    peakGain,
    attackSec = 0.018,
  } = options;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;

  osc.frequency.setValueAtTime(startFreq, startTime);
  if (midFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(
      midFreq,
      startTime + durationSec * 0.45,
    );
  }
  osc.frequency.exponentialRampToValueAtTime(endFreq, startTime + durationSec);

  const safeAttack = Math.min(attackSec, durationSec * 0.35);
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + safeAttack);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(startTime);
  osc.stop(startTime + durationSec + 0.02);
}

function playPurr(ctx: AudioContext, volume: number): void {
  const t0 = ctx.currentTime + 0.01;
  const durationSec = 0.28;
  const peak = resolveSfxGain(volume, 0.78);

  const carrier = ctx.createOscillator();
  carrier.type = 'triangle';
  carrier.frequency.setValueAtTime(92, t0);
  carrier.frequency.linearRampToValueAtTime(104, t0 + durationSec * 0.5);
  carrier.frequency.linearRampToValueAtTime(88, t0 + durationSec);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(260, t0);

  const tremolo = ctx.createOscillator();
  tremolo.type = 'sine';
  tremolo.frequency.setValueAtTime(24, t0);

  const tremoloDepth = ctx.createGain();
  tremoloDepth.gain.setValueAtTime(peak * 0.35, t0);

  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(0.0001, t0);
  envelope.gain.linearRampToValueAtTime(peak, t0 + 0.035);
  envelope.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);

  carrier.connect(filter);
  filter.connect(envelope);
  tremolo.connect(tremoloDepth);
  tremoloDepth.connect(envelope.gain);
  envelope.connect(ctx.destination);

  carrier.start(t0);
  tremolo.start(t0);
  carrier.stop(t0 + durationSec + 0.02);
  tremolo.stop(t0 + durationSec + 0.02);
}

/**
 * Soft procedural Web Audio synthesizer behind MochiSfxHook.
 * Strictly no-ops during SSR, when muted, or before user gesture unlock.
 */
export function createProceduralMochiSfx(): MochiSfxHook {
  return {
    play(event: MochiSfxEvent) {
      if (typeof window === 'undefined') return;
      const durationMs = event === 'purr' ? 320 : event === 'meow' ? 280 : 240;
      const handle = requestSfxAudioContext(durationMs);
      if (!handle) return;

      const { ctx, volume } = handle;
      const t0 = ctx.currentTime + 0.01;

      try {
        switch (event) {
          case 'purr': {
            playPurr(ctx, volume);
            break;
          }
          case 'trill': {
            const peak = resolveSfxGain(volume, 0.72);
            scheduleTone(ctx, {
              type: 'sine',
              startTime: t0,
              durationSec: 0.18,
              startFreq: 420,
              midFreq: 640,
              endFreq: 560,
              peakGain: peak,
              attackSec: 0.016,
            });
            break;
          }
          case 'meow': {
            const peak = resolveSfxGain(volume, 0.7);
            scheduleTone(ctx, {
              type: 'sine',
              startTime: t0,
              durationSec: 0.24,
              startFreq: 520,
              midFreq: 650,
              endFreq: 450,
              peakGain: peak,
              attackSec: 0.022,
            });
            scheduleTone(ctx, {
              type: 'triangle',
              startTime: t0,
              durationSec: 0.22,
              startFreq: 1040,
              midFreq: 1300,
              endFreq: 900,
              peakGain: peak * 0.22,
              attackSec: 0.025,
            });
            break;
          }
          case 'hop': {
            const peak = resolveSfxGain(volume, 0.75);
            scheduleTone(ctx, {
              type: 'sine',
              startTime: t0,
              durationSec: 0.12,
              startFreq: 340,
              endFreq: 560,
              peakGain: peak,
              attackSec: 0.012,
            });
            break;
          }
          case 'treat': {
            const peak = resolveSfxGain(volume, 0.78);
            scheduleTone(ctx, {
              type: 'sine',
              startTime: t0,
              durationSec: 0.11,
              startFreq: 523.25,
              endFreq: 523.25,
              peakGain: peak,
              attackSec: 0.012,
            });
            scheduleTone(ctx, {
              type: 'sine',
              startTime: t0 + 0.085,
              durationSec: 0.14,
              startFreq: 659.25,
              endFreq: 659.25,
              peakGain: peak * 0.9,
              attackSec: 0.012,
            });
            break;
          }
          case 'alert': {
            const peak = resolveSfxGain(volume, 0.65);
            scheduleTone(ctx, {
              type: 'triangle',
              startTime: t0,
              durationSec: 0.09,
              startFreq: 660,
              endFreq: 660,
              peakGain: peak,
              attackSec: 0.01,
            });
            scheduleTone(ctx, {
              type: 'triangle',
              startTime: t0 + 0.095,
              durationSec: 0.1,
              startFreq: 784,
              endFreq: 784,
              peakGain: peak * 0.85,
              attackSec: 0.01,
            });
            break;
          }
        }
      } catch {
        // Ignore transient Web Audio errors cleanly
      }
    },
    dispose() {
      // Shared AudioContext lifecycle is managed by ambient-engine
    },
  };
}
