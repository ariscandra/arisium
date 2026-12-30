'use client';

import { useSyncExternalStore, type CSSProperties } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { RotateCcw } from 'lucide-react';
import { SettingSwitch } from '@/components/settings/SettingSwitch';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import {
  getAmbientAudioServerSnapshot,
  getAmbientAudioSnapshot,
  setMochiSfxEnabled,
  subscribeAmbientAudio,
} from '@/lib/audio/ambient-engine';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { useToast } from '@/lib/hooks/use-toast';
import {
  createDefaultMochiState,
  type MochiActivityLevel,
  type MochiState,
} from '@/lib/types';

const ACTIVITY_OPTIONS: ReadonlyArray<{
  id: MochiActivityLevel;
  label: string;
}> = [
  { id: 'lazy', label: 'Lazy' },
  { id: 'normal', label: 'Normal' },
  { id: 'hyper', label: 'Hyper' },
] as const;

const REFILL_INTERVAL_OPTIONS = [15, 30, 45, 60, 120] as const;

export function MochiPrefsCard() {
  const { toast } = useToast();
  const mochi = useLiveQuery(() => db.mochiState.get('singleton'), [], undefined);
  const audioPrefs = useSyncExternalStore(
    subscribeAmbientAudio,
    getAmbientAudioSnapshot,
    getAmbientAudioServerSnapshot,
  );

  const activityLevel = mochi?.activityLevel ?? 'normal';
  const stayHere = mochi?.stayHere ?? false;
  const quietStudyMode = !(mochi?.proactiveNudgesEnabled ?? true);
  const proactiveBubbles = mochi?.mochiProactiveBubbles ?? true;
  const showAmbientGreetings = mochi?.showAmbientGreetings ?? true;
  const bowlAutoRefillMins = mochi?.bowlAutoRefillMins ?? 45;

  const updateMochi = (
    patch: Partial<
      Pick<
        MochiState,
        | 'activityLevel'
        | 'stayHere'
        | 'proactiveNudgesEnabled'
        | 'mochiProactiveBubbles'
        | 'showAmbientGreetings'
        | 'bowlAutoRefillMins'
        | 'bowlXRatio'
      >
    >,
  ) => {
    void mutateLocal('mochiState', 'singleton', (prev, now) => {
      const base = prev ?? createDefaultMochiState(now);
      return { ...base, ...patch, updatedAt: now };
    });
  };

  function handleResetBowlPosition() {
    updateMochi({ bowlXRatio: 0.78 });
    toast({ message: 'Bowl returned to the right edge.', durationMs: 3000 });
  }

  return (
    <section
      id="mochi"
      data-reveal-card
      style={{ '--reveal-radius': '10px' } as CSSProperties}
      className="reveal-card space-y-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-glass)] p-4 backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-pixel text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
          MOCHI COMPANION
        </h2>

        <div
          role="group"
          aria-label="Mochi activity level"
          className="flex items-center gap-0.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
        >
          {ACTIVITY_OPTIONS.map((option) => {
            const active = activityLevel === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => updateMochi({ activityLevel: option.id })}
                className={`h-6 cursor-pointer rounded-[5px] px-2.5 text-[12px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97] ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
        <SettingSwitch
          id="mochi-stay-here"
          label="Stay on perch"
          description="Keep Mochi resting in place without patrolling the ledge."
          checked={stayHere}
          onChange={(next) => updateMochi({ stayHere: next })}
        />

        <SettingSwitch
          id="mochi-quiet-mode"
          label="Quiet study mode"
          description="Mute proactive study nudges while keeping petting and chat active."
          checked={quietStudyMode}
          onChange={(next) => updateMochi({ proactiveNudgesEnabled: !next })}
        />

        <SettingSwitch
          id="mochi-proactive-bubbles"
          label="Proactive speech bubbles"
          description="Allow short reminders above Mochi when not in quiet study mode."
          checked={proactiveBubbles}
          disabled={quietStudyMode}
          onChange={(next) => updateMochi({ mochiProactiveBubbles: next })}
        />

        <SettingSwitch
          id="mochi-greetings"
          label="Ambient greetings"
          description="Display short wake bubbles when returning after an absence."
          checked={showAmbientGreetings}
          onChange={(next) => updateMochi({ showAmbientGreetings: next })}
        />

        <SettingSwitch
          id="mochi-sfx"
          label="Mochi sound effects"
          description="Play soft synthesized sounds when petting or feeding Mochi."
          checked={audioPrefs.mochiSfxEnabled}
          onChange={(next) => setMochiSfxEnabled(next)}
        />

        <div className="flex items-center justify-between gap-3 py-1.5 pt-2.5">
          <label
            htmlFor="mochi-bowl-refill"
            className="text-[13px] font-medium text-[var(--ink-primary)]"
          >
            Bowl auto-refill
          </label>

          <div className="flex items-center gap-1.5">
            <select
              id="mochi-bowl-refill"
              value={bowlAutoRefillMins}
              onChange={(event) => {
                const parsed = Number(event.target.value);
                if (Number.isFinite(parsed)) {
                  updateMochi({ bowlAutoRefillMins: parsed });
                }
              }}
              className="tnum h-7 cursor-pointer rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2 font-mono text-[12px] text-[var(--ink-primary)] focus-visible:border-[var(--border-focus)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            >
              {REFILL_INTERVAL_OPTIONS.map((mins) => (
                <option key={mins} value={mins}>
                  {mins}m
                </option>
              ))}
            </select>

            <TooltipGroup>
              <AppTooltip content="Reset bowl position">
                <button
                  type="button"
                  aria-label="Reset bowl position"
                  onClick={handleResetBowlPosition}
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.96]"
                >
                  <RotateCcw size={13.5} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </AppTooltip>
            </TooltipGroup>
          </div>
        </div>
      </div>
    </section>
  );
}
