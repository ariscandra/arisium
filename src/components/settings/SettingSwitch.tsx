'use client';

import type { ReactNode } from 'react';

interface SettingSwitchProps {
  id: string;
  label: string;
  labelAdornment?: ReactNode;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}

export function SettingSwitch({
  id,
  label,
  labelAdornment,
  description,
  checked,
  disabled = false,
  onChange,
}: SettingSwitchProps) {
  const labelId = `${id}-label`;

  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <div className="min-w-0 space-y-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            id={labelId}
            className={`truncate text-[13px] font-medium ${
              disabled ? 'text-[var(--ink-muted)]' : 'text-[var(--ink-primary)]'
            }`}
          >
            {label}
          </span>
          {labelAdornment ? (
            <span className="inline-flex shrink-0 items-center">
              {labelAdornment}
            </span>
          ) : null}
        </div>
        {description ? (
          <p className="text-[12px] leading-[1.35] text-[var(--ink-muted)]">
            {description}
          </p>
        ) : null}
      </div>

      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-[18px] w-[34px] shrink-0 cursor-pointer rounded-full border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] disabled:cursor-not-allowed disabled:opacity-45 ${
          checked
            ? 'border-[var(--accent-lamp)] bg-[var(--accent-lamp)]'
            : 'border-[var(--border-default)] bg-[var(--bg-inset)]'
        }`}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-[2px] left-0 h-[12px] w-[12px] rounded-full transition-transform duration-150 ${
            checked
              ? 'translate-x-[18px] bg-[var(--ink-on-lamp)]'
              : 'translate-x-[2px] bg-[var(--ink-secondary)]'
          }`}
        />
      </button>
    </div>
  );
}
