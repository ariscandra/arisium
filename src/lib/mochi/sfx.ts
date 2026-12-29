export type MochiSfxEvent =
  | 'meow'
  | 'purr'
  | 'trill'
  | 'hop'
  | 'treat'
  | 'alert';

export interface MochiSfxHook {
  /** Called by pet-engine on state transitions; no-op in v1 when sfxEnabled === false */
  play(event: MochiSfxEvent): void;
  dispose?(): void;
}

export const noopMochiSfx: MochiSfxHook = {
  play() {
    // Visual-only v1 (Q10): attach optional procedural Web Audio synth post-v1
  },
};
