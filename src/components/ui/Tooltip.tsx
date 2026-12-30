'use client';

import type { ReactElement, ReactNode } from 'react';
import { Tooltip } from '@base-ui/react/tooltip';

export interface TooltipGroupProps {
  children: ReactNode;
  delay?: number;
  closeDelay?: number;
  timeout?: number;
}

export function TooltipGroup({
  children,
  delay = 300,
  closeDelay = 80,
  timeout = 400,
}: TooltipGroupProps) {
  return (
    <Tooltip.Provider delay={delay} closeDelay={closeDelay} timeout={timeout}>
      {children}
    </Tooltip.Provider>
  );
}

export interface AppTooltipProps {
  content: ReactNode;
  shortcut?: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  disabled?: boolean;
  children: ReactElement;
}

const TOOLTIP_COLLISION_PADDING = {
  top: 8,
  right: 8,
  bottom: 56,
  left: 8,
};

export function AppTooltip({
  content,
  shortcut,
  side = 'top',
  align = 'center',
  sideOffset = 6,
  disabled = false,
  children,
}: AppTooltipProps) {
  if (disabled || content === null || content === undefined || content === '') {
    return children;
  }

  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={TOOLTIP_COLLISION_PADDING}
          className="pointer-events-none z-[var(--z-popover)] outline-none"
        >
          <Tooltip.Popup className="rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 py-1 text-[12px] font-medium whitespace-nowrap text-[var(--ink-primary)] shadow-[0_8px_24px_rgba(0,0,0,0.65)] transition-[opacity,transform] duration-[120ms] ease-[var(--ease-out-snappy)] data-[instant]:duration-0 data-[starting-style]:scale-[0.96] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.96] data-[ending-style]:opacity-0">
            <span className="inline-flex items-center">
              <span>{content}</span>
              {shortcut ? (
                <kbd className="tnum ml-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-1 py-0.5 font-mono text-[10.5px] font-normal text-[var(--ink-muted)]">
                  {shortcut}
                </kbd>
              ) : null}
            </span>
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
