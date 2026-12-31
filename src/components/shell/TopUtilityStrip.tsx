'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Popover } from '@base-ui/react/popover';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CalendarSync,
  CloudCheck,
  CloudOff,
  CloudRain,
  RefreshCw,
  Search,
  Settings,
  VolumeX,
} from 'lucide-react';
import {
  StudyTimerPopover,
  useStudyTimerBackgroundTick,
} from '@/components/shell/StudyTimerPopover';
import { useSync } from '@/components/shell/SyncProvider';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import {
  getAmbientAudioServerSnapshot,
  getAmbientAudioSnapshot,
  resumeSavedAmbientAudio,
  setAmbientHumEnabled,
  setAmbientRainEnabled,
  setAmbientVolume,
  setMochiSfxEnabled,
  subscribeAmbientAudio,
} from '@/lib/audio/ambient-engine';
import { authClient } from '@/lib/auth-client';
import { db } from '@/lib/db/dexie';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';
import { useBackgroundImports } from '@/lib/import/background-import';
import {
  isNotesStudioRoute,
  isReaderRoute,
} from '@/lib/library/route-predicates';

function isFocusedStudioRoute(pathname: string): boolean {
  return isReaderRoute(pathname) || isNotesStudioRoute(pathname);
}

export function TopUtilityStrip() {
  const pathname = usePathname();
  const { sync, triggerSync } = useSync();
  const { openCommandPalette } = useWorkspaceOverlays();
  const isMac = useIsMac();
  const activeImports = useBackgroundImports();
  const [audioOpen, setAudioOpen] = useState(false);
  const audio = useSyncExternalStore(
    subscribeAmbientAudio,
    getAmbientAudioSnapshot,
    getAmbientAudioServerSnapshot,
  );
  const calendarStatusMeta = useLiveQuery(
    () => db._syncMeta.get('calendarStatus'),
    [],
  );
  const calendarNeedsReconnect =
    calendarStatusMeta?.value === 'reconnect_needed';

  useStudyTimerBackgroundTick();

  if (isFocusedStudioRoute(pathname)) {
    return null;
  }

  const hasActiveImports = activeImports.length > 0;
  const importHosts = activeImports.map((job) => job.hostLabel).join(', ');

  const syncVisual = (() => {
    switch (sync.status) {
      case 'offline':
        return {
          dotClass: 'bg-[var(--state-warn)]',
          shortLabel: 'Offline',
          tooltip: hasActiveImports
            ? 'Offline · Import paused'
            : 'Offline · changes saved locally',
          ariaLabel: hasActiveImports
            ? 'Sync status: Offline. Import paused'
            : 'Sync status: Offline. Check sync now',
          degraded: true,
          Icon: CloudOff,
        };
      case 'auth_expired':
        return {
          dotClass: hasActiveImports
            ? 'bg-[var(--state-warn)] animate-pulse'
            : 'bg-[var(--state-warn)]',
          shortLabel: 'Sign in',
          tooltip: hasActiveImports
            ? `Session expired · Importing ${importHosts}`
            : 'Session expired · Sign in to resume sync',
          ariaLabel: hasActiveImports
            ? `Session expired while importing ${importHosts}. Sign in`
            : 'Session expired. Sign in',
          degraded: true,
          Icon: CloudOff,
        };
      case 'error':
        return {
          dotClass: hasActiveImports
            ? 'bg-[var(--accent-lamp)] animate-pulse'
            : 'bg-[var(--state-danger)]',
          shortLabel: 'Sync retry',
          tooltip: hasActiveImports
            ? `Sync failed · Importing ${importHosts}`
            : 'Sync failed · Click to retry',
          ariaLabel: hasActiveImports
            ? `Sync failed while importing ${importHosts}. Retry sync now`
            : 'Sync status: Sync retry. Retry sync now',
          degraded: true,
          Icon: RefreshCw,
        };
      case 'syncing':
        return {
          dotClass: hasActiveImports
            ? 'bg-[var(--accent-lamp)] animate-pulse'
            : 'bg-[var(--accent-lamp)]',
          shortLabel: 'Syncing',
          tooltip: hasActiveImports
            ? activeImports.length === 1
              ? `Importing ${activeImports[0].hostLabel} · Click to open library`
              : `Importing ${activeImports.length} works (${importHosts}) · Click to open library`
            : 'Syncing local changes',
          ariaLabel: hasActiveImports
            ? `Importing ${importHosts}. Open library`
            : 'Sync status: Syncing',
          degraded: false,
          Icon: RefreshCw,
        };
      default:
        return {
          dotClass: hasActiveImports
            ? 'bg-[var(--accent-lamp)] animate-pulse'
            : 'bg-[var(--state-success)]',
          shortLabel: 'Synced',
          tooltip: hasActiveImports
            ? activeImports.length === 1
              ? `Importing ${activeImports[0].hostLabel} · Click to open library`
              : `Importing ${activeImports.length} works (${importHosts}) · Click to open library`
            : sync.pendingCount > 0
              ? `Saved locally · ${sync.pendingCount} pending · Click to sync`
              : 'Synced · Click to sync now',
          ariaLabel: hasActiveImports
            ? `Importing ${importHosts}. Open library`
            : sync.pendingCount > 0
              ? `Sync status: Saved locally, ${sync.pendingCount} pending. Sync now`
              : 'Sync status: Synced. Check sync now',
          degraded: false,
          Icon: CloudCheck,
        };
    }
  })();

  const SyncIcon = syncVisual.Icon;
  const ambientActive = audio.rainEnabled || audio.humEnabled;
  const volumePercent = Math.round(audio.volume * 100);

  return (
    <header
      className="top-utility-strip sticky top-0 z-[var(--z-sticky)] h-[44px] w-full border-b border-[var(--border-subtle)] bg-[var(--bg-glass-bar)] px-4 backdrop-blur-md lg:px-6"
      aria-label="Workspace utility bar"
    >
      <div className="mx-auto flex h-full w-full max-w-[1040px] items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center rounded py-1 focus-visible:outline-2"
          aria-label="arisium study desk"
        >
          <picture>
            <source srcSet="/brand/logo-full.webp" type="image/webp" />
            <img
              src="/brand/logo-full.png"
              alt="arisium"
              width={86}
              height={24}
              className="pixel-art h-[24px] w-auto select-none"
              fetchPriority="high"
            />
          </picture>
        </Link>

        <TooltipGroup delay={300} closeDelay={80}>
          <div className="flex items-center gap-2">
            <AppTooltip
              content="Command palette"
              shortcut={formatShortcut('Mod+K', isMac)}
              side="bottom"
            >
              <button
                type="button"
                onClick={openCommandPalette}
                aria-label="Open command palette"
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-desk)] px-2 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-default)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
              >
                <Search size={14} strokeWidth={1.75} aria-hidden="true" />
                <kbd className="tnum rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-1 py-0.5 font-mono text-[10.5px] font-normal text-[var(--ink-muted)]">
                  {formatShortcut('Mod+K', isMac)}
                </kbd>
              </button>
            </AppTooltip>

            {calendarNeedsReconnect ? (
              <AppTooltip content="Reconnect Google Calendar" side="bottom">
                <button
                  type="button"
                  onClick={() =>
                    void authClient.signIn.social({
                      provider: 'google',
                      callbackURL: '/board?reconnected=1',
                    })
                  }
                  aria-label="Reconnect Google Calendar"
                  className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--border-warm)] bg-[var(--state-warn-bg)] px-2.5 text-[12px] font-medium whitespace-nowrap text-[var(--accent-lamp)] transition-colors duration-150 hover:bg-[rgba(242,184,102,0.22)] active:scale-[0.97]"
                >
                  <CalendarSync size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>Reconnect</span>
                </button>
              </AppTooltip>
            ) : null}

            {sync.status === 'auth_expired' ? (
              <AppTooltip content={syncVisual.tooltip} side="bottom">
                <Link
                  href="/login"
                  aria-label={syncVisual.ariaLabel}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--border-warm)] bg-[var(--state-warn-bg)] px-2.5 text-[12px] font-medium text-[var(--accent-lamp)]"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${syncVisual.dotClass}`}
                    aria-hidden="true"
                  />
                  <span>Sign in</span>
                </Link>
              </AppTooltip>
            ) : syncVisual.degraded ? (
              <AppTooltip content={syncVisual.tooltip} side="bottom">
                <button
                  type="button"
                  onClick={() => void triggerSync()}
                  aria-label={syncVisual.ariaLabel}
                  className={`tnum inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-150 active:scale-[0.97] ${
                    sync.status === 'error'
                      ? 'border-[var(--state-danger)] bg-[var(--state-danger-bg)] text-[var(--state-danger)]'
                      : 'border-[var(--border-warm)] bg-[var(--state-warn-bg)] text-[var(--accent-lamp)]'
                  }`}
                >
                  <SyncIcon size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>{syncVisual.shortLabel}</span>
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${syncVisual.dotClass}`}
                    aria-hidden="true"
                  />
                </button>
              </AppTooltip>
            ) : hasActiveImports ? (
              <AppTooltip content={syncVisual.tooltip} side="bottom">
                <Link
                  href="/library"
                  aria-label={syncVisual.ariaLabel}
                  className="relative inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)] transition-colors duration-150 hover:bg-[rgba(242,184,102,0.2)] active:scale-[0.97]"
                >
                  <SyncIcon size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span
                    className={`absolute right-1 bottom-1 h-[6px] w-[6px] rounded-full ${syncVisual.dotClass}`}
                    aria-hidden="true"
                  />
                </Link>
              </AppTooltip>
            ) : (
              <AppTooltip content={syncVisual.tooltip} side="bottom">
                <button
                  type="button"
                  onClick={() => void triggerSync()}
                  aria-label={syncVisual.ariaLabel}
                  className="relative inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                >
                  <SyncIcon size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span
                    className={`absolute right-1 bottom-1 h-[6px] w-[6px] rounded-full ${syncVisual.dotClass}`}
                    aria-hidden="true"
                  />
                </button>
              </AppTooltip>
            )}

            <StudyTimerPopover />

            <Popover.Root open={audioOpen} onOpenChange={setAudioOpen}>
              <AppTooltip
                content={ambientActive ? 'Desk audio · Playing' : 'Desk audio'}
                shortcut={formatShortcut('Alt+R', isMac)}
                side="bottom"
                disabled={audioOpen}
              >
                <Popover.Trigger
                  type="button"
                  aria-label={
                    ambientActive
                      ? 'Desk audio controls, soundscape playing'
                      : 'Desk audio controls, muted'
                  }
                  className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97] ${
                    ambientActive
                      ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                      : 'border-transparent text-[var(--ink-secondary)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {ambientActive ? (
                    <CloudRain size={15} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <VolumeX size={15} strokeWidth={1.75} aria-hidden="true" />
                  )}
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
                    aria-label="Desk audio"
                    className="w-[224px] rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-3 shadow-[0_14px_34px_rgba(0,0,0,0.75)] backdrop-blur-xl transition-[opacity,transform] duration-[120ms] ease-[var(--ease-out-snappy)] data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0"
                  >
                    <div className="mb-2 flex items-center justify-between">
                      <span className="font-pixel text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
                        DESK AUDIO
                      </span>
                      <span className="tnum font-mono text-[10.5px] text-[var(--ink-muted)]">
                        {ambientActive ? 'On' : 'Off'}
                      </span>
                    </div>

                    {audio.hasSavedAmbientPref && !ambientActive ? (
                      <button
                        type="button"
                        onClick={() => resumeSavedAmbientAudio()}
                        className="mb-2.5 flex h-7 w-full cursor-pointer items-center justify-center rounded-[6px] border border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] px-2 text-[11.5px] font-medium text-[var(--accent-lamp)] transition-colors duration-150 hover:bg-[rgba(242,184,102,0.22)] active:scale-[0.98]"
                      >
                        Resume last soundscape
                      </button>
                    ) : null}

                    <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          id="audio-rain-label"
                          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--ink-primary)]"
                        >
                          <span>Rain on window</span>
                          <kbd className="tnum rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-1 py-0.5 font-mono text-[10px] font-normal text-[var(--ink-muted)]">
                            {formatShortcut('Alt+R', isMac)}
                          </kbd>
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={audio.rainEnabled}
                          aria-labelledby="audio-rain-label"
                          onClick={() => setAmbientRainEnabled(!audio.rainEnabled)}
                          className={`relative h-[18px] w-[34px] shrink-0 cursor-pointer rounded-full border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] ${
                            audio.rainEnabled
                              ? 'border-[var(--accent-lamp)] bg-[var(--accent-lamp)]'
                              : 'border-[var(--border-default)] bg-[var(--bg-inset)]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`pointer-events-none absolute top-[2px] left-0 h-[12px] w-[12px] rounded-full transition-transform duration-150 ${
                              audio.rainEnabled
                                ? 'translate-x-[18px] bg-[var(--ink-on-lamp)]'
                                : 'translate-x-[2px] bg-[var(--ink-secondary)]'
                            }`}
                          />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span
                          id="audio-hum-label"
                          className="text-[12.5px] font-medium text-[var(--ink-primary)]"
                        >
                          Warm desk hum
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={audio.humEnabled}
                          aria-labelledby="audio-hum-label"
                          onClick={() => setAmbientHumEnabled(!audio.humEnabled)}
                          className={`relative h-[18px] w-[34px] shrink-0 cursor-pointer rounded-full border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] ${
                            audio.humEnabled
                              ? 'border-[var(--accent-lamp)] bg-[var(--accent-lamp)]'
                              : 'border-[var(--border-default)] bg-[var(--bg-inset)]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`pointer-events-none absolute top-[2px] left-0 h-[12px] w-[12px] rounded-full transition-transform duration-150 ${
                              audio.humEnabled
                                ? 'translate-x-[18px] bg-[var(--ink-on-lamp)]'
                                : 'translate-x-[2px] bg-[var(--ink-secondary)]'
                            }`}
                          />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span
                          id="audio-mochi-label"
                          className="text-[12.5px] font-medium text-[var(--ink-primary)]"
                        >
                          Mochi sounds
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={audio.mochiSfxEnabled}
                          aria-labelledby="audio-mochi-label"
                          onClick={() => setMochiSfxEnabled(!audio.mochiSfxEnabled)}
                          className={`relative h-[18px] w-[34px] shrink-0 cursor-pointer rounded-full border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] ${
                            audio.mochiSfxEnabled
                              ? 'border-[var(--accent-lamp)] bg-[var(--accent-lamp)]'
                              : 'border-[var(--border-default)] bg-[var(--bg-inset)]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`pointer-events-none absolute top-[2px] left-0 h-[12px] w-[12px] rounded-full transition-transform duration-150 ${
                              audio.mochiSfxEnabled
                                ? 'translate-x-[18px] bg-[var(--ink-on-lamp)]'
                                : 'translate-x-[2px] bg-[var(--ink-secondary)]'
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 border-t border-[var(--border-subtle)] pt-2.5">
                      <div className="mb-1 flex items-center justify-between">
                        <label
                          htmlFor="desk-audio-volume"
                          className="text-[12px] font-medium text-[var(--ink-secondary)]"
                        >
                          Volume
                        </label>
                        <span className="tnum font-mono text-[11px] text-[var(--ink-muted)]">
                          {volumePercent}%
                        </span>
                      </div>
                      <input
                        id="desk-audio-volume"
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={volumePercent}
                        onChange={(event) => {
                          const next = Number(event.target.value);
                          if (Number.isFinite(next)) {
                            setAmbientVolume(next / 100);
                          }
                        }}
                        className="h-1.5 w-full cursor-pointer accent-[var(--accent-lamp)]"
                      />
                    </div>
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>

            <AppTooltip
              content="Desk settings"
              shortcut={formatShortcut('Mod+,', isMac)}
              side="bottom"
            >
              <Link
                href="/settings"
                aria-label="Desk settings"
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors duration-150 active:scale-[0.97] ${
                  pathname === '/settings'
                    ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                    : 'border-transparent text-[var(--ink-secondary)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Settings size={15} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </AppTooltip>
          </div>
        </TooltipGroup>
      </div>
    </header>
  );
}
