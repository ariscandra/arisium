'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Timer } from 'lucide-react';
import { SettingSwitch } from '@/components/settings/SettingSwitch';
import { AppTooltip } from '@/components/ui/Tooltip';
import {
  getAmbientAudioSnapshot,
  playStudyTimerChime,
  setAmbientRainEnabled,
  unlockAudioFromGesture,
} from '@/lib/audio/ambient-engine';
import { workspaceBus } from '@/lib/mochi/events';

export const STUDY_TIMER_STORAGE_KEY = 'arisium:study-timer';

const PRESET_MINUTES = [15, 25, 45] as const;
const MIN_CUSTOM_MINUTES = 1;
const MAX_CUSTOM_MINUTES = 180;
const DEFAULT_DURATION_SEC = 25 * 60;

export interface StudyTimerState {
  status: 'idle' | 'running' | 'paused';
  durationSec: number;
  endsAtMs: number | null;
  remainingSec: number;
  autoRain: boolean;
  startedRain: boolean;
}

const SERVER_SNAPSHOT: Readonly<StudyTimerState> = Object.freeze({
  status: 'idle',
  durationSec: DEFAULT_DURATION_SEC,
  endsAtMs: null,
  remainingSec: DEFAULT_DURATION_SEC,
  autoRain: false,
  startedRain: false,
});

function clampMinutes(value: number): number {
  if (!Number.isFinite(value)) return 25;
  return Math.min(MAX_CUSTOM_MINUTES, Math.max(MIN_CUSTOM_MINUTES, Math.round(value)));
}

function formatCountdown(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function parseStoredState(raw: string | null): StudyTimerState {
  if (!raw) return { ...SERVER_SNAPSHOT };
  try {
    const parsed = JSON.parse(raw) as Partial<StudyTimerState>;
    if (!parsed || typeof parsed !== 'object') return { ...SERVER_SNAPSHOT };
    const status =
      parsed.status === 'running' || parsed.status === 'paused'
        ? parsed.status
        : 'idle';
    const durationSec =
      typeof parsed.durationSec === 'number' && Number.isFinite(parsed.durationSec)
        ? clampMinutes(parsed.durationSec / 60) * 60
        : DEFAULT_DURATION_SEC;
    const endsAtMs =
      typeof parsed.endsAtMs === 'number' && Number.isFinite(parsed.endsAtMs)
        ? parsed.endsAtMs
        : null;
    const remainingSec =
      typeof parsed.remainingSec === 'number' && Number.isFinite(parsed.remainingSec)
        ? Math.max(0, Math.min(durationSec, Math.round(parsed.remainingSec)))
        : durationSec;
    return {
      status,
      durationSec,
      endsAtMs,
      remainingSec,
      autoRain: Boolean(parsed.autoRain),
      startedRain: Boolean(parsed.startedRain),
    };
  } catch {
    return { ...SERVER_SNAPSHOT };
  }
}

class StudyTimerStore {
  private hydrated = false;
  private state: StudyTimerState = SERVER_SNAPSHOT;
  private listeners = new Set<() => void>();
  private lastCompletedEndsAtMs = 0;

  private ensureHydrated(): void {
    if (this.hydrated || typeof window === 'undefined') return;
    this.hydrated = true;
    try {
      const loaded = parseStoredState(
        window.localStorage.getItem(STUDY_TIMER_STORAGE_KEY),
      );
      if (loaded.status === 'running') {
        const now = Date.now();
        if (!loaded.endsAtMs || loaded.endsAtMs <= now) {
          // Cold-boot expired session: reset cleanly without a stale startup chime
          this.state = Object.freeze({
            status: 'idle',
            durationSec: loaded.durationSec,
            endsAtMs: null,
            remainingSec: loaded.durationSec,
            autoRain: loaded.autoRain,
            startedRain: false,
          });
          this.persist(this.state);
        } else {
          this.state = Object.freeze({
            ...loaded,
            remainingSec: Math.max(1, Math.ceil((loaded.endsAtMs - now) / 1000)),
          });
        }
      } else {
        this.state = Object.freeze(loaded);
      }
    } catch {
      this.state = SERVER_SNAPSHOT;
    }
  }

  private persist(next: StudyTimerState): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STUDY_TIMER_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota or privacy restrictions
    }
  }

  private commit(next: StudyTimerState): void {
    this.state = Object.freeze(next);
    this.persist(this.state);
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  public subscribe(listener: () => void): () => void {
    this.ensureHydrated();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getSnapshot(): Readonly<StudyTimerState> {
    if (typeof window === 'undefined') return SERVER_SNAPSHOT;
    this.ensureHydrated();
    return this.state;
  }

  public getServerSnapshot(): Readonly<StudyTimerState> {
    return SERVER_SNAPSHOT;
  }

  public syncFromStorage(): void {
    if (typeof window === 'undefined') return;
    const loaded = parseStoredState(
      window.localStorage.getItem(STUDY_TIMER_STORAGE_KEY),
    );
    const now = Date.now();
    const next: StudyTimerState =
      loaded.status === 'running' && loaded.endsAtMs
        ? {
            ...loaded,
            remainingSec: Math.max(0, Math.ceil((loaded.endsAtMs - now) / 1000)),
          }
        : loaded;
    this.state = Object.freeze(next);
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  public selectPresetMinutes(minutes: number): void {
    this.ensureHydrated();
    const durationSec = clampMinutes(minutes) * 60;
    if (this.state.status !== 'idle') return;
    this.commit({
      ...this.state,
      durationSec,
      remainingSec: durationSec,
    });
  }

  public start(overrideMinutes?: number): void {
    this.ensureHydrated();
    unlockAudioFromGesture();
    const durationSec =
      overrideMinutes !== undefined
        ? clampMinutes(overrideMinutes) * 60
        : this.state.durationSec;
    const remainingSec =
      this.state.status === 'paused' && overrideMinutes === undefined
        ? Math.max(1, this.state.remainingSec)
        : durationSec;
    const endsAtMs = Date.now() + remainingSec * 1000;

    let startedRain = this.state.startedRain;
    if (this.state.autoRain && !getAmbientAudioSnapshot().rainEnabled) {
      setAmbientRainEnabled(true);
      startedRain = true;
    }

    this.commit({
      status: 'running',
      durationSec,
      endsAtMs,
      remainingSec,
      autoRain: this.state.autoRain,
      startedRain,
    });
  }

  public pause(): void {
    this.ensureHydrated();
    if (this.state.status !== 'running') return;
    const remainingSec = this.state.endsAtMs
      ? Math.max(1, Math.ceil((this.state.endsAtMs - Date.now()) / 1000))
      : this.state.remainingSec;
    this.commit({
      ...this.state,
      status: 'paused',
      endsAtMs: null,
      remainingSec,
    });
  }

  public reset(): void {
    this.ensureHydrated();
    if (this.state.startedRain && getAmbientAudioSnapshot().rainEnabled) {
      setAmbientRainEnabled(false);
    }
    this.commit({
      status: 'idle',
      durationSec: this.state.durationSec,
      endsAtMs: null,
      remainingSec: this.state.durationSec,
      autoRain: this.state.autoRain,
      startedRain: false,
    });
  }

  public setAutoRain(nextAutoRain: boolean): void {
    this.ensureHydrated();
    let startedRain = this.state.startedRain;
    if (this.state.status === 'running') {
      if (nextAutoRain && !getAmbientAudioSnapshot().rainEnabled) {
        setAmbientRainEnabled(true);
        startedRain = true;
      } else if (!nextAutoRain && startedRain) {
        if (getAmbientAudioSnapshot().rainEnabled) {
          setAmbientRainEnabled(false);
        }
        startedRain = false;
      }
    }
    this.commit({
      ...this.state,
      autoRain: nextAutoRain,
      startedRain,
    });
  }

  public tick(): void {
    this.ensureHydrated();
    if (this.state.status !== 'running' || !this.state.endsAtMs) return;

    const now = Date.now();
    const remainingMs = this.state.endsAtMs - now;

    if (remainingMs <= 0) {
      const targetEndsAt = this.state.endsAtMs;
      if (this.lastCompletedEndsAtMs === targetEndsAt) return;

      // Cross-tab single-fire guard: confirm another tab did not already complete this session
      if (typeof window !== 'undefined') {
        const latest = parseStoredState(
          window.localStorage.getItem(STUDY_TIMER_STORAGE_KEY),
        );
        if (latest.status !== 'running' || latest.endsAtMs !== targetEndsAt) {
          this.syncFromStorage();
          return;
        }
      }

      this.lastCompletedEndsAtMs = targetEndsAt;
      const shouldStopRain =
        this.state.startedRain && getAmbientAudioSnapshot().rainEnabled;

      this.commit({
        status: 'idle',
        durationSec: this.state.durationSec,
        endsAtMs: null,
        remainingSec: this.state.durationSec,
        autoRain: this.state.autoRain,
        startedRain: false,
      });

      if (shouldStopRain) {
        setAmbientRainEnabled(false);
      }

      playStudyTimerChime();
      workspaceBus.emit('ui:activity', { label: 'Completed study session' });
      workspaceBus.emit('mochi:reaction', {
        animation: 'jump_joy',
        bubbleText: 'Lamp session done, nya~ Time to stretch your paws.',
        durationMs: 4500,
      });
      return;
    }

    const nextRemainingSec = Math.max(1, Math.ceil(remainingMs / 1000));
    if (nextRemainingSec !== this.state.remainingSec) {
      this.state = Object.freeze({
        ...this.state,
        remainingSec: nextRemainingSec,
      });
      for (const listener of [...this.listeners]) {
        try {
          listener();
        } catch {
          // Isolate subscriber errors
        }
      }
    }
  }
}

const studyTimerStore = new StudyTimerStore();

const subscribeTimer = (listener: () => void) => studyTimerStore.subscribe(listener);
const getTimerSnapshot = () => studyTimerStore.getSnapshot();
const getTimerServerSnapshot = () => studyTimerStore.getServerSnapshot();

/**
 * Keeps wall-clock countdown + completion notifications active even while
 * TopUtilityStrip returns null on focused Reader and Notes Studio routes.
 */
export function useStudyTimerBackgroundTick(): void {
  const timer = useSyncExternalStore(
    subscribeTimer,
    getTimerSnapshot,
    getTimerServerSnapshot,
  );

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STUDY_TIMER_STORAGE_KEY) {
        studyTimerStore.syncFromStorage();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        studyTimerStore.tick();
      }
    };
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    if (timer.status !== 'running') return;
    studyTimerStore.tick();
    const id = window.setInterval(() => {
      studyTimerStore.tick();
    }, 500);
    return () => window.clearInterval(id);
  }, [timer.status, timer.endsAtMs]);
}

export function StudyTimerPopover() {
  const [open, setOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState('');
  const timer = useSyncExternalStore(
    subscribeTimer,
    getTimerSnapshot,
    getTimerServerSnapshot,
  );

  const isRunning = timer.status === 'running';
  const isPaused = timer.status === 'paused';
  const isActive = isRunning || isPaused;
  const selectedMinutes = Math.round(timer.durationSec / 60);
  const countdownText = formatCountdown(timer.remainingSec);

  const applyCustomAndStart = () => {
    const trimmed = customDraft.trim();
    if (trimmed.length > 0) {
      const parsed = Number.parseInt(trimmed, 10);
      if (Number.isFinite(parsed) && parsed >= MIN_CUSTOM_MINUTES) {
        const clamped = clampMinutes(parsed);
        setCustomDraft('');
        studyTimerStore.start(clamped);
        return;
      }
    }
    studyTimerStore.start();
  };

  const tooltipLabel = isRunning
    ? 'Study timer · Running'
    : isPaused
      ? 'Study timer · Paused'
      : 'Study timer';

  const triggerAriaLabel = isRunning
    ? `Study timer running, ${countdownText} remaining`
    : isPaused
      ? `Study timer paused, ${countdownText} remaining`
      : 'Study timer';

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <AppTooltip content={tooltipLabel} side="bottom" disabled={open}>
        <Popover.Trigger
          type="button"
          aria-label={triggerAriaLabel}
          className={`inline-flex h-7 cursor-pointer items-center justify-center rounded-md border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97] ${
            isRunning
              ? 'gap-1.5 border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] px-2 text-[var(--accent-lamp)]'
              : isPaused
                ? 'gap-1.5 border-[var(--border-default)] bg-[var(--bg-surface)] px-2 text-[rgba(242,184,102,0.75)] hover:border-[var(--border-warm)]'
                : 'w-7 border-transparent text-[var(--ink-secondary)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <Timer size={14} strokeWidth={1.75} aria-hidden="true" />
          {isActive ? (
            <span className="tnum font-mono text-[11.5px] leading-none font-medium">
              {countdownText}
            </span>
          ) : null}
        </Popover.Trigger>
      </AppTooltip>

      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="end"
          sideOffset={8}
          collisionPadding={8}
          className="z-[var(--z-popover)] outline-none"
        >
          <Popover.Popup
            aria-label="Study timer"
            data-lenis-prevent
            className="w-[256px] rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-3 shadow-[0_14px_34px_rgba(0,0,0,0.75)] backdrop-blur-xl transition-[opacity,transform] duration-[120ms] ease-[var(--ease-out-snappy)] data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="font-pixel text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
                STUDY TIMER
              </span>
              <span className="tnum font-mono text-[10.5px] text-[var(--ink-muted)]">
                {isRunning ? 'Running' : isPaused ? 'Paused' : 'Ready'}
              </span>
            </div>

            {isActive ? (
              <div className="mb-2.5 flex items-baseline justify-between border-t border-[var(--border-subtle)] pt-2.5">
                <span
                  className={`tnum font-mono text-[26px] leading-none font-medium tracking-[-0.02em] ${
                    isRunning
                      ? 'text-[var(--accent-lamp)]'
                      : 'text-[rgba(242,184,102,0.75)]'
                  }`}
                >
                  {countdownText}
                </span>
                <span className="tnum font-mono text-[11px] text-[var(--ink-muted)]">
                  {selectedMinutes}m session
                </span>
              </div>
            ) : null}

            <div className="border-t border-[var(--border-subtle)] pt-2.5">
              <div className="flex items-center gap-1.5">
                {PRESET_MINUTES.map((mins) => {
                  const selected =
                    !isActive && customDraft.trim() === '' && selectedMinutes === mins;
                  return (
                    <button
                      key={mins}
                      type="button"
                      disabled={isActive}
                      onClick={() => {
                        setCustomDraft('');
                        studyTimerStore.selectPresetMinutes(mins);
                      }}
                      className={`tnum inline-flex h-7 flex-1 cursor-pointer items-center justify-center rounded-[6px] border font-mono text-[11.5px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)] disabled:cursor-not-allowed disabled:opacity-45 ${
                        selected
                          ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {mins}m
                    </button>
                  );
                })}

                <input
                  type="number"
                  inputMode="numeric"
                  min={MIN_CUSTOM_MINUTES}
                  max={MAX_CUSTOM_MINUTES}
                  disabled={isActive}
                  value={customDraft}
                  onChange={(event) => setCustomDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      applyCustomAndStart();
                    }
                  }}
                  placeholder="Min"
                  aria-label="Custom minutes (1 to 180)"
                  className="tnum h-7 w-[58px] shrink-0 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 text-center font-mono text-[11.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-45"
                />
              </div>

              <div className="mt-2.5 flex items-center gap-1.5">
                {!isActive ? (
                  <button
                    type="button"
                    onClick={applyCustomAndStart}
                    className="inline-flex h-8 w-full cursor-pointer items-center justify-center rounded-[6px] bg-[var(--accent-lamp)] px-3 text-[12.5px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.98]"
                  >
                    Start
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        isRunning ? studyTimerStore.pause() : studyTimerStore.start()
                      }
                      className={`inline-flex h-8 flex-1 cursor-pointer items-center justify-center rounded-[6px] px-3 text-[12.5px] font-semibold transition-colors duration-150 active:scale-[0.98] ${
                        isPaused
                          ? 'bg-[var(--accent-lamp)] text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)]'
                          : 'border border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)] hover:bg-[rgba(242,184,102,0.22)]'
                      }`}
                    >
                      {isRunning ? 'Pause' : 'Resume'}
                    </button>
                    <button
                      type="button"
                      onClick={() => studyTimerStore.reset()}
                      className="inline-flex h-8 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.98]"
                    >
                      Reset
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="mt-2.5 border-t border-[var(--border-subtle)] pt-1.5">
              <SettingSwitch
                id="study-timer-auto-rain"
                label="Play rain during session"
                checked={timer.autoRain}
                onChange={(next) => studyTimerStore.setAutoRain(next)}
              />
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
