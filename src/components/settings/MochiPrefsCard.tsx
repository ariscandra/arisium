'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import {
  DEFAULT_READER_PREFS,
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

function buildBaseMochiState(now: number): MochiState {
  return {
    id: 'singleton',
    energy: 88,
    boredom: 18,
    affection: 76,
    lastTickAt: now,
    lastFedAt: null,
    posXRatio: 0.55,
    activityLevel: 'normal',
    stayHere: false,
    sfxEnabled: false,
    proactiveNudgesEnabled: true,
    showAmbientGreetings: true,
    readerPrefs: { ...DEFAULT_READER_PREFS },
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

function SettingSwitch({
  id,
  label,
  description,
  checked,
  disabled,
  badge,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  badge?: string;
  onChange?: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <div className="min-w-0 space-y-0.5">
        <div className="flex items-center gap-2">
          <label
            htmlFor={id}
            className={`text-[13.5px] font-medium ${
              disabled
                ? 'text-[var(--ink-muted)]'
                : 'cursor-pointer text-[var(--ink-primary)]'
            }`}
          >
            {label}
          </label>
          {badge ? (
            <span className="rounded-[4px] bg-[var(--bg-inset)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--ink-muted)]">
              {badge}
            </span>
          ) : null}
        </div>
        <p className="text-[12.5px] leading-[1.4] text-[var(--ink-muted)]">
          {description}
        </p>
      </div>

      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange?.(event.target.checked)}
        className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent-lamp)] disabled:cursor-not-allowed disabled:opacity-50"
      />
    </div>
  );
}

export function MochiPrefsCard() {
  const mochi = useLiveQuery(() => db.mochiState.get('singleton'), [], undefined);

  const activityLevel = mochi?.activityLevel ?? 'normal';
  const stayHere = mochi?.stayHere ?? false;
  const quietStudyMode = !(mochi?.proactiveNudgesEnabled ?? true);
  const showAmbientGreetings = mochi?.showAmbientGreetings ?? true;

  const updateMochi = (
    patch: Partial<
      Pick<
        MochiState,
        | 'activityLevel'
        | 'stayHere'
        | 'proactiveNudgesEnabled'
        | 'showAmbientGreetings'
      >
    >,
  ) => {
    void mutateLocal('mochiState', 'singleton', (prev, now) => {
      const base = prev ?? buildBaseMochiState(now);
      return { ...base, ...patch, updatedAt: now };
    });
  };

  return (
    <section
      id="mochi"
      className="space-y-4 rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-6 py-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
          MOCHI COMPANION
        </h2>

        <div
          role="group"
          aria-label="Mochi activity level"
          className="flex items-center gap-1 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
        >
          {ACTIVITY_OPTIONS.map((option) => {
            const active = activityLevel === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => updateMochi({ activityLevel: option.id })}
                className={`h-6 cursor-pointer rounded-[5px] px-2.5 text-[12px] font-medium transition-colors duration-150 active:scale-[0.97] ${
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
          label="Stay on current perch"
          description="Keep Mochi resting in place along the desk ledge without patrolling."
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
          id="mochi-greetings"
          label="Show ambient greetings"
          description="Display short wake bubbles when returning after an absence."
          checked={showAmbientGreetings}
          onChange={(next) => updateMochi({ showAmbientGreetings: next })}
        />

        <SettingSwitch
          id="mochi-sfx"
          label="Sound effects"
          description="Optional synthesized purr and trill cues."
          checked={false}
          disabled
          badge="Planned for post-v1"
        />
      </div>
    </section>
  );
}
