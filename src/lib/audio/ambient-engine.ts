export const AUDIO_PREFS_STORAGE_KEY = 'arisium:audio-prefs';

export interface AmbientAudioPrefs {
  rainEnabled: boolean;
  humEnabled: boolean;
  volume: number;
  mochiSfxEnabled: boolean;
}

export const DEFAULT_AUDIO_PREFS: Readonly<AmbientAudioPrefs> = Object.freeze({
  rainEnabled: false,
  humEnabled: false,
  volume: 0.35,
  mochiSfxEnabled: false,
});

export interface AmbientAudioSnapshot {
  rainEnabled: boolean;
  humEnabled: boolean;
  mochiSfxEnabled: boolean;
  volume: number;
  unlocked: boolean;
  hasSavedAmbientPref: boolean;
}

type StorageReader = Pick<Storage, 'getItem'>;
type StorageWriter = Pick<Storage, 'setItem'>;

const RAMP_SEC = 0.25;
const SUSPEND_DELAY_MS = 280;
const LOOP_BUFFER_SEC = 4;
const RAIN_LAYER_GAIN = 0.55;
const HUM_LAYER_GAIN = 0.48;

const SERVER_SNAPSHOT: Readonly<AmbientAudioSnapshot> = Object.freeze({
  rainEnabled: false,
  humEnabled: false,
  mochiSfxEnabled: false,
  volume: DEFAULT_AUDIO_PREFS.volume,
  unlocked: false,
  hasSavedAmbientPref: false,
});

function clampVolume(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_AUDIO_PREFS.volume;
  }
  return Math.min(1, Math.max(0, Math.round(value * 100) / 100));
}

export function readAudioPrefs(storage?: StorageReader | null): AmbientAudioPrefs {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;

  if (!store) {
    return { ...DEFAULT_AUDIO_PREFS };
  }

  try {
    const raw = store.getItem(AUDIO_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AUDIO_PREFS };
    const parsed = JSON.parse(raw) as Partial<Record<keyof AmbientAudioPrefs, unknown>>;
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_AUDIO_PREFS };
    }
    return {
      rainEnabled:
        typeof parsed.rainEnabled === 'boolean'
          ? parsed.rainEnabled
          : DEFAULT_AUDIO_PREFS.rainEnabled,
      humEnabled:
        typeof parsed.humEnabled === 'boolean'
          ? parsed.humEnabled
          : DEFAULT_AUDIO_PREFS.humEnabled,
      volume: clampVolume(parsed.volume),
      mochiSfxEnabled:
        typeof parsed.mochiSfxEnabled === 'boolean'
          ? parsed.mochiSfxEnabled
          : DEFAULT_AUDIO_PREFS.mochiSfxEnabled,
    };
  } catch {
    return { ...DEFAULT_AUDIO_PREFS };
  }
}

export function writeAudioPrefs(
  prefs: AmbientAudioPrefs,
  storage?: StorageWriter | null,
): void {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;

  if (!store) return;

  const clean: AmbientAudioPrefs = {
    rainEnabled: Boolean(prefs.rainEnabled),
    humEnabled: Boolean(prefs.humEnabled),
    volume: clampVolume(prefs.volume),
    mochiSfxEnabled: Boolean(prefs.mochiSfxEnabled),
  };

  try {
    store.setItem(AUDIO_PREFS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota or privacy restrictions
  }
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function crossfadeLoopSeam(channel: Float32Array, fadeSamples = 64): void {
  const n = channel.length;
  const count = Math.min(fadeSamples, Math.floor(n / 8));
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const blend = 0.5 - 0.5 * Math.cos(Math.PI * t);
    const tailIdx = n - count + i;
    const mixed = channel[tailIdx] * (1 - blend) + channel[i] * blend;
    channel[i] = mixed;
    channel[tailIdx] = mixed;
  }
}

function createPinkNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * LOOP_BUFFER_SEC));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const out = buffer.getChannelData(ch);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;

    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.055;
      b6 = white * 0.115926;
      out[i] = Math.max(-1, Math.min(1, pink));
    }

    crossfadeLoopSeam(out);
  }

  return buffer;
}

function createBrownNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * LOOP_BUFFER_SEC));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const out = buffer.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      out[i] = Math.max(-1, Math.min(1, last * 2.8));
    }
    crossfadeLoopSeam(out);
  }

  return buffer;
}

function rampParam(
  param: AudioParam,
  target: number,
  now: number,
  durationSec = RAMP_SEC,
): void {
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(target, now + durationSec);
}

interface RainLayerNodes {
  source: AudioBufferSourceNode;
  bandpass: BiquadFilterNode;
  lowpass: BiquadFilterNode;
  modGain: GainNode;
  lfo: OscillatorNode;
  lfoDepth: GainNode;
  layerGain: GainNode;
}

interface HumLayerNodes {
  source: AudioBufferSourceNode;
  lowpass: BiquadFilterNode;
  layerGain: GainNode;
}

class AmbientAudioEngineImpl {
  private initializedPrefs = false;
  private ambientInteracted = false;
  private rainPlaying = false;
  private humPlaying = false;
  private savedRainPref = false;
  private savedHumPref = false;
  private mochiSfxEnabled: boolean = DEFAULT_AUDIO_PREFS.mochiSfxEnabled;
  private volume: number = DEFAULT_AUDIO_PREFS.volume;
  private unlocked = false;

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private pinkBuffer: AudioBuffer | null = null;
  private brownBuffer: AudioBuffer | null = null;
  private rainNodes: RainLayerNodes | null = null;
  private humNodes: HumLayerNodes | null = null;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private stopRainTimer: ReturnType<typeof setTimeout> | null = null;
  private stopHumTimer: ReturnType<typeof setTimeout> | null = null;
  private sfxBusyUntilMs = 0;

  private listeners = new Set<() => void>();
  private cachedSnapshot: AmbientAudioSnapshot = SERVER_SNAPSHOT;

  private ensurePrefsLoaded(): void {
    if (this.initializedPrefs || typeof window === 'undefined') return;
    this.initializedPrefs = true;
    const saved = readAudioPrefs();
    // Never auto-play audio on page load; keep live layers OFF until explicit user gesture
    this.rainPlaying = false;
    this.humPlaying = false;
    this.savedRainPref = saved.rainEnabled;
    this.savedHumPref = saved.humEnabled;
    this.mochiSfxEnabled = saved.mochiSfxEnabled;
    this.volume = saved.volume;
    this.rebuildSnapshot();
  }

  private rebuildSnapshot(): void {
    this.cachedSnapshot = Object.freeze({
      rainEnabled: this.rainPlaying,
      humEnabled: this.humPlaying,
      mochiSfxEnabled: this.mochiSfxEnabled,
      volume: this.volume,
      unlocked: this.unlocked,
      hasSavedAmbientPref:
        !this.ambientInteracted && (this.savedRainPref || this.savedHumPref),
    });
  }

  private emitChange(): void {
    this.rebuildSnapshot();
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private persist(): void {
    writeAudioPrefs({
      rainEnabled: this.ambientInteracted ? this.rainPlaying : this.savedRainPref,
      humEnabled: this.ambientInteracted ? this.humPlaying : this.savedHumPref,
      volume: this.volume,
      mochiSfxEnabled: this.mochiSfxEnabled,
    });
  }

  private ensureAudioContextFromGesture(): AudioContext | null {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;

    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.setValueAtTime(0, this.ctx.currentTime);
        this.masterGain.connect(this.ctx.destination);
      } catch {
        this.ctx = null;
        this.masterGain = null;
        return null;
      }
    }

    this.unlocked = true;
    return this.ctx;
  }

  private clearSuspendTimer(): void {
    if (this.suspendTimer !== null) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
  }

  private teardownRainNodes(): void {
    const nodes = this.rainNodes;
    if (!nodes) return;
    this.rainNodes = null;
    try {
      nodes.source.stop();
    } catch {
      // Ignore already stopped
    }
    try {
      nodes.lfo.stop();
    } catch {
      // Ignore already stopped
    }
    try {
      nodes.source.disconnect();
      nodes.bandpass.disconnect();
      nodes.lowpass.disconnect();
      nodes.lfo.disconnect();
      nodes.lfoDepth.disconnect();
      nodes.modGain.disconnect();
      nodes.layerGain.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }

  private teardownHumNodes(): void {
    const nodes = this.humNodes;
    if (!nodes) return;
    this.humNodes = null;
    try {
      nodes.source.stop();
    } catch {
      // Ignore already stopped
    }
    try {
      nodes.source.disconnect();
      nodes.lowpass.disconnect();
      nodes.layerGain.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }

  private startRainNodes(ctx: AudioContext): void {
    if (this.stopRainTimer !== null) {
      clearTimeout(this.stopRainTimer);
      this.stopRainTimer = null;
    }
    const master = this.masterGain;
    if (!master) return;

    const now = ctx.currentTime;
    if (!this.rainNodes) {
      if (!this.pinkBuffer) {
        this.pinkBuffer = createPinkNoiseBuffer(ctx);
      }
      const source = ctx.createBufferSource();
      source.buffer = this.pinkBuffer;
      source.loop = true;

      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.setValueAtTime(950, now);
      bandpass.Q.setValueAtTime(0.7, now);

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.setValueAtTime(2400, now);
      lowpass.Q.setValueAtTime(0.6, now);

      const modGain = ctx.createGain();
      modGain.gain.setValueAtTime(0.84, now);

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(0.08, now);

      const lfoDepth = ctx.createGain();
      lfoDepth.gain.setValueAtTime(0.12, now);

      const layerGain = ctx.createGain();
      layerGain.gain.setValueAtTime(0, now);

      source.connect(bandpass);
      bandpass.connect(lowpass);
      lowpass.connect(modGain);
      modGain.connect(layerGain);
      layerGain.connect(master);

      lfo.connect(lfoDepth);
      lfoDepth.connect(modGain.gain);

      source.start(now);
      lfo.start(now);

      this.rainNodes = {
        source,
        bandpass,
        lowpass,
        modGain,
        lfo,
        lfoDepth,
        layerGain,
      };
    }

    rampParam(this.rainNodes.layerGain.gain, RAIN_LAYER_GAIN, now, RAMP_SEC);
  }

  private stopRainNodesSmoothly(ctx: AudioContext): void {
    if (!this.rainNodes) return;
    if (this.stopRainTimer !== null) {
      clearTimeout(this.stopRainTimer);
    }
    const now = ctx.currentTime;
    rampParam(this.rainNodes.layerGain.gain, 0, now, RAMP_SEC);
    this.stopRainTimer = setTimeout(() => {
      this.stopRainTimer = null;
      if (!this.rainPlaying) {
        this.teardownRainNodes();
      }
    }, SUSPEND_DELAY_MS);
  }

  private startHumNodes(ctx: AudioContext): void {
    if (this.stopHumTimer !== null) {
      clearTimeout(this.stopHumTimer);
      this.stopHumTimer = null;
    }
    const master = this.masterGain;
    if (!master) return;

    const now = ctx.currentTime;
    if (!this.humNodes) {
      if (!this.brownBuffer) {
        this.brownBuffer = createBrownNoiseBuffer(ctx);
      }
      const source = ctx.createBufferSource();
      source.buffer = this.brownBuffer;
      source.loop = true;

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.setValueAtTime(180, now);
      lowpass.Q.setValueAtTime(0.7, now);

      const layerGain = ctx.createGain();
      layerGain.gain.setValueAtTime(0, now);

      source.connect(lowpass);
      lowpass.connect(layerGain);
      layerGain.connect(master);

      source.start(now);

      this.humNodes = { source, lowpass, layerGain };
    }

    rampParam(this.humNodes.layerGain.gain, HUM_LAYER_GAIN, now, RAMP_SEC);
  }

  private stopHumNodesSmoothly(ctx: AudioContext): void {
    if (!this.humNodes) return;
    if (this.stopHumTimer !== null) {
      clearTimeout(this.stopHumTimer);
    }
    const now = ctx.currentTime;
    rampParam(this.humNodes.layerGain.gain, 0, now, RAMP_SEC);
    this.stopHumTimer = setTimeout(() => {
      this.stopHumTimer = null;
      if (!this.humPlaying) {
        this.teardownHumNodes();
      }
    }, SUSPEND_DELAY_MS);
  }

  private scheduleSuspendIfIdle(delayMs = SUSPEND_DELAY_MS): void {
    this.clearSuspendTimer();
    if (this.rainPlaying || this.humPlaying || !this.ctx) return;

    this.suspendTimer = setTimeout(() => {
      this.suspendTimer = null;
      if (this.rainPlaying || this.humPlaying || !this.ctx) return;
      if (Date.now() < this.sfxBusyUntilMs) {
        const remaining = Math.max(80, this.sfxBusyUntilMs - Date.now() + 40);
        this.scheduleSuspendIfIdle(remaining);
        return;
      }
      if (this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
    }, delayMs);
  }

  private syncPlaybackFromGesture(): void {
    const anyAmbient = this.rainPlaying || this.humPlaying;
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (anyAmbient) {
      this.clearSuspendTimer();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      if (this.rainPlaying) {
        this.startRainNodes(ctx);
      } else {
        this.stopRainNodesSmoothly(ctx);
      }
      if (this.humPlaying) {
        this.startHumNodes(ctx);
      } else {
        this.stopHumNodesSmoothly(ctx);
      }
      rampParam(this.masterGain.gain, this.volume, now, RAMP_SEC);
    } else {
      this.stopRainNodesSmoothly(ctx);
      this.stopHumNodesSmoothly(ctx);
      rampParam(this.masterGain.gain, 0, now, RAMP_SEC);
      this.scheduleSuspendIfIdle(SUSPEND_DELAY_MS);
    }
  }

  public subscribe(listener: () => void): () => void {
    this.ensurePrefsLoaded();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getSnapshot(): Readonly<AmbientAudioSnapshot> {
    if (typeof window === 'undefined') return SERVER_SNAPSHOT;
    this.ensurePrefsLoaded();
    return this.cachedSnapshot;
  }

  public getServerSnapshot(): Readonly<AmbientAudioSnapshot> {
    return SERVER_SNAPSHOT;
  }

  public setRainEnabled(enabled: boolean): void {
    this.ensurePrefsLoaded();
    const ctx = this.ensureAudioContextFromGesture();
    this.ambientInteracted = true;
    this.rainPlaying = Boolean(enabled);
    this.savedRainPref = this.rainPlaying;
    if (!this.rainPlaying && !this.humPlaying) {
      this.savedHumPref = false;
    }
    if (ctx) {
      this.syncPlaybackFromGesture();
    }
    this.persist();
    this.emitChange();
  }

  public setHumEnabled(enabled: boolean): void {
    this.ensurePrefsLoaded();
    const ctx = this.ensureAudioContextFromGesture();
    this.ambientInteracted = true;
    this.humPlaying = Boolean(enabled);
    this.savedHumPref = this.humPlaying;
    if (!this.rainPlaying && !this.humPlaying) {
      this.savedRainPref = false;
    }
    if (ctx) {
      this.syncPlaybackFromGesture();
    }
    this.persist();
    this.emitChange();
  }

  public toggleRain(): boolean {
    this.ensurePrefsLoaded();
    const next = !this.rainPlaying;
    this.setRainEnabled(next);
    return next;
  }

  public resumeSavedAmbient(): void {
    this.ensurePrefsLoaded();
    const ctx = this.ensureAudioContextFromGesture();
    this.ambientInteracted = true;
    this.rainPlaying = this.savedRainPref;
    this.humPlaying = this.savedHumPref;
    if (ctx) {
      this.syncPlaybackFromGesture();
    }
    this.persist();
    this.emitChange();
  }

  public setMochiSfxEnabled(enabled: boolean): void {
    this.ensurePrefsLoaded();
    this.mochiSfxEnabled = Boolean(enabled);
    if (this.mochiSfxEnabled) {
      const ctx = this.ensureAudioContextFromGesture();
      if (ctx && !this.rainPlaying && !this.humPlaying) {
        // Keep context suspended until an actual SFX plays (0% idle CPU)
        this.scheduleSuspendIfIdle(60);
      }
    }
    this.persist();
    this.emitChange();
  }

  public setVolume(nextVolume: number): void {
    this.ensurePrefsLoaded();
    this.volume = clampVolume(nextVolume);
    if (this.rainPlaying || this.humPlaying) {
      const ctx = this.ensureAudioContextFromGesture();
      if (ctx && this.masterGain) {
        rampParam(this.masterGain.gain, this.volume, ctx.currentTime, RAMP_SEC);
      }
    }
    this.persist();
    this.emitChange();
  }

  /**
   * Unlocks the shared AudioContext during an explicit user gesture (such as
   * clicking Mochi) without starting ambient rain/hum layers.
   */
  public unlockFromGesture(): void {
    this.ensurePrefsLoaded();
    if (this.unlocked) return;
    const ctx = this.ensureAudioContextFromGesture();
    if (ctx && !this.rainPlaying && !this.humPlaying) {
      this.scheduleSuspendIfIdle(60);
    }
    this.emitChange();
  }

  /**
   * Returns the shared unlocked AudioContext for short Mochi SFX bursts,
   * automatically suspending it again when idle if ambient layers are off.
   */
  public requestSfxContext(
    durationMs = 360,
  ): { ctx: AudioContext; volume: number } | null {
    if (typeof window === 'undefined') return null;
    this.ensurePrefsLoaded();
    if (!this.mochiSfxEnabled || !this.unlocked || !this.ctx) {
      return null;
    }

    const safeDuration = Math.max(80, Math.min(2000, durationMs));
    this.sfxBusyUntilMs = Math.max(
      this.sfxBusyUntilMs,
      Date.now() + safeDuration + 80,
    );
    this.clearSuspendTimer();

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    if (!this.rainPlaying && !this.humPlaying) {
      this.scheduleSuspendIfIdle(safeDuration + 140);
    }

    return { ctx: this.ctx, volume: this.volume };
  }

  /**
   * Plays a quiet, warm 2-note nocturnal bell chime for study timer completion.
   * Safe when AudioContext is suspended/unavailable; never throws.
   */
  public playStudyTimerChime(): void {
    if (typeof window === 'undefined') return;
    this.ensurePrefsLoaded();
    const vol = clampVolume(this.volume);
    if (vol <= 0) return;

    try {
      const ctx = this.ctx ?? this.ensureAudioContextFromGesture();
      if (!ctx) return;

      this.sfxBusyUntilMs = Math.max(this.sfxBusyUntilMs, Date.now() + 1500);
      this.clearSuspendTimer();

      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      const peak = Math.min(0.12, 0.05 + 0.07 * vol);
      const t0 = ctx.currentTime + 0.02;

      const scheduleBellNote = (
        startTime: number,
        freq: number,
        durationSec: number,
        gainScale: number,
      ) => {
        const fundamental = ctx.createOscillator();
        const overtone = ctx.createOscillator();
        const fundGain = ctx.createGain();
        const overGain = ctx.createGain();

        fundamental.type = 'sine';
        fundamental.frequency.setValueAtTime(freq, startTime);

        overtone.type = 'triangle';
        overtone.frequency.setValueAtTime(freq * 2, startTime);

        const notePeak = peak * gainScale;
        fundGain.gain.setValueAtTime(0.0001, startTime);
        fundGain.gain.linearRampToValueAtTime(notePeak, startTime + 0.022);
        fundGain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

        overGain.gain.setValueAtTime(0.0001, startTime);
        overGain.gain.linearRampToValueAtTime(notePeak * 0.16, startTime + 0.018);
        overGain.gain.exponentialRampToValueAtTime(
          0.0001,
          startTime + durationSec * 0.55,
        );

        fundamental.connect(fundGain);
        overtone.connect(overGain);
        fundGain.connect(ctx.destination);
        overGain.connect(ctx.destination);

        fundamental.start(startTime);
        overtone.start(startTime);
        fundamental.stop(startTime + durationSec + 0.04);
        overtone.stop(startTime + durationSec * 0.55 + 0.04);
      };

      // Warm fifth interval (D5 -> A5) with gentle exponential decay
      scheduleBellNote(t0, 587.33, 0.85, 0.92);
      scheduleBellNote(t0 + 0.24, 880.0, 1.1, 1.0);

      if (!this.rainPlaying && !this.humPlaying) {
        this.scheduleSuspendIfIdle(1600);
      }
    } catch {
      // Never throw when audio playback is blocked or unavailable
    }
  }
}

const ambientAudioEngine = new AmbientAudioEngineImpl();

export function subscribeAmbientAudio(listener: () => void): () => void {
  return ambientAudioEngine.subscribe(listener);
}

export function getAmbientAudioSnapshot(): Readonly<AmbientAudioSnapshot> {
  return ambientAudioEngine.getSnapshot();
}

export function getAmbientAudioServerSnapshot(): Readonly<AmbientAudioSnapshot> {
  return ambientAudioEngine.getServerSnapshot();
}

export function setAmbientRainEnabled(enabled: boolean): void {
  ambientAudioEngine.setRainEnabled(enabled);
}

export function setAmbientHumEnabled(enabled: boolean): void {
  ambientAudioEngine.setHumEnabled(enabled);
}

export function toggleAmbientRain(): boolean {
  return ambientAudioEngine.toggleRain();
}

export function resumeSavedAmbientAudio(): void {
  ambientAudioEngine.resumeSavedAmbient();
}

export function setMochiSfxEnabled(enabled: boolean): void {
  ambientAudioEngine.setMochiSfxEnabled(enabled);
}

export function setAmbientVolume(volume: number): void {
  ambientAudioEngine.setVolume(volume);
}

export function unlockAudioFromGesture(): void {
  ambientAudioEngine.unlockFromGesture();
}

export function requestSfxAudioContext(
  durationMs = 360,
): { ctx: AudioContext; volume: number } | null {
  return ambientAudioEngine.requestSfxContext(durationMs);
}

export function playStudyTimerChime(): void {
  ambientAudioEngine.playStudyTimerChime();
}
