'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';

const RESERVED_MOD_KEYS = new Set(['t', 'w', 'n', 'l', 'tab']);
const NOOP_SUBSCRIBE = () => () => {};

function detectIsMac(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent;
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/**
 * SSR-safe OS modifier check (returns false during SSR and hydration,
 * then resolves the client platform with zero cascading effect renders).
 */
export function useIsMac(): boolean {
  return useSyncExternalStore(NOOP_SUBSCRIBE, detectIsMac, () => false);
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.closest('[contenteditable="true"]')) return true;
  if (target.closest('.ProseMirror')) return true;
  return false;
}

export function formatShortcut(combo: string, isMac: boolean): string {
  const parts = combo.split('+').map((part) => part.trim());
  const formatted = parts.map((part) => {
    const lower = part.toLowerCase();
    if (lower === 'mod') return isMac ? '⌘' : 'Ctrl';
    if (lower === 'ctrl') return isMac ? '⌃' : 'Ctrl';
    if (lower === 'alt') return isMac ? '⌥' : 'Alt';
    if (lower === 'shift') return isMac ? '⇧' : 'Shift';
    if (lower === 'escape' || lower === 'esc') return 'Esc';
    if (lower === 'enter' || lower === 'return') return '↵';
    if (lower === 'backspace') return isMac ? '⌫' : 'Backspace';
    if (lower === 'delete' || lower === 'del') return 'Del';
    if (lower === 'space') return 'Space';
    if (part.length === 1) return part.toUpperCase();
    return part;
  });

  return isMac ? formatted.join('') : formatted.join('+');
}

interface ParsedCombo {
  mod: boolean;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

function parseCombo(combo: string): ParsedCombo {
  const parsed: ParsedCombo = {
    mod: false,
    ctrl: false,
    meta: false,
    alt: false,
    shift: false,
    key: '',
  };

  for (const rawPart of combo.split('+')) {
    const part = rawPart.trim().toLowerCase();
    if (part === 'mod') parsed.mod = true;
    else if (part === 'ctrl') parsed.ctrl = true;
    else if (part === 'meta' || part === 'cmd') parsed.meta = true;
    else if (part === 'alt' || part === 'option') parsed.alt = true;
    else if (part === 'shift') parsed.shift = true;
    else if (part === 'esc') parsed.key = 'escape';
    else if (part === 'del') parsed.key = 'delete';
    else if (part === 'space') parsed.key = ' ';
    else if (part === 'plus') parsed.key = '+';
    else parsed.key = part;
  }

  return parsed;
}

function matchesCombo(event: KeyboardEvent, parsed: ParsedCombo): boolean {
  const isMac = detectIsMac();
  const key = event.key.toLowerCase();

  // Never override browser-reserved Mod shortcuts (Mod+T, Mod+W, Mod+N, Mod+L, Mod+Tab).
  if (parsed.mod && !parsed.alt && !parsed.shift && RESERVED_MOD_KEYS.has(parsed.key)) {
    return false;
  }

  const modRequired = parsed.mod;
  const modPressed = isMac ? event.metaKey : event.ctrlKey;
  if (modRequired !== modPressed) {
    return false;
  }

  if (!modRequired) {
    if (parsed.ctrl !== event.ctrlKey) return false;
    if (parsed.meta !== event.metaKey) return false;
  } else {
    // Disallow stray opposite primary modifier when Mod is used.
    if (isMac ? event.ctrlKey : event.metaKey) return false;
  }

  if (parsed.alt !== event.altKey) return false;

  // Characters like '?' naturally require Shift on US keyboards, so ignore shift mismatch for punctuation.
  const isShiftedSymbol = parsed.key === '?' || parsed.key === '+';
  if (!isShiftedSymbol && parsed.shift !== event.shiftKey) return false;

  if (parsed.key === '?') {
    return event.key === '?';
  }
  if (parsed.key === '=') {
    return key === '=' || key === '+';
  }
  return key === parsed.key;
}

export interface UseHotkeyOptions {
  enabled?: boolean;
  allowInInput?: boolean;
  preventDefault?: boolean;
}

export function useHotkey(
  combo: string,
  handler: (event: KeyboardEvent) => void,
  options?: UseHotkeyOptions,
) {
  const enabled = options?.enabled ?? true;
  const allowInInput = options?.allowInInput ?? false;
  const preventDefault = options?.preventDefault ?? true;

  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (!enabled) return;
    const parsed = parseCombo(combo);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (!allowInInput && isEditableTarget(event.target)) return;
      if (!matchesCombo(event, parsed)) return;

      if (preventDefault) {
        event.preventDefault();
      }
      handlerRef.current(event);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [combo, enabled, allowInInput, preventDefault]);
}

export interface UseChordHotkeyOptions {
  enabled?: boolean;
  timeoutMs?: number;
}

/**
 * Two-key editable-safe chord listener (e.g. G then D / L / N / B).
 */
export function useChordHotkey(
  firstKey: string,
  secondKeys: Record<string, () => void>,
  options?: UseChordHotkeyOptions,
) {
  const enabled = options?.enabled ?? true;
  const timeoutMs = options?.timeoutMs ?? 300;
  const secondKeysRef = useRef(secondKeys);
  useEffect(() => {
    secondKeysRef.current = secondKeys;
  });

  useEffect(() => {
    if (!enabled) return;
    const lead = firstKey.toLowerCase();
    let armed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const reset = () => {
      armed = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (isEditableTarget(event.target)) {
        reset();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
        reset();
        return;
      }

      const key = event.key.toLowerCase();
      if (!armed) {
        if (key === lead) {
          armed = true;
          timer = setTimeout(reset, timeoutMs);
        }
        return;
      }

      const action = secondKeysRef.current[key];
      reset();
      if (action) {
        event.preventDefault();
        action();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      reset();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [enabled, firstKey, timeoutMs]);
}
