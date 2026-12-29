'use client';

import { useCallback } from 'react';
import { useSync, type ToastItem } from '@/components/shell/SyncProvider';

interface RegisteredUndo {
  id: string;
  onUndo: () => void | Promise<void>;
  dismiss: (id: string) => void;
}

let undoStack: RegisteredUndo[] = [];

export function unregisterUndoToast(id: string) {
  undoStack = undoStack.filter((entry) => entry.id !== id);
}

/**
 * Triggers the most recent active Undo toast when Mod+Z is pressed outside text inputs.
 */
export function triggerLastUndoToast(): boolean {
  const latest = undoStack[undoStack.length - 1];
  if (!latest) return false;
  undoStack = undoStack.filter((entry) => entry.id !== latest.id);
  latest.dismiss(latest.id);
  void latest.onUndo();
  return true;
}

export function useToast() {
  const { pushToast, dismissToast } = useSync();

  const toast = useCallback(
    (options: Omit<ToastItem, 'id'> & { id?: string }) => {
      return pushToast(options);
    },
    [pushToast],
  );

  const undoToast = useCallback(
    (
      message: string,
      onUndo: () => void | Promise<void>,
      options?: { id?: string; durationMs?: number; actionLabel?: string },
    ) => {
      const id = options?.id ?? crypto.randomUUID();
      const wrappedUndo = async () => {
        unregisterUndoToast(id);
        await onUndo();
      };
      undoStack = [
        ...undoStack.filter((entry) => entry.id !== id),
        { id, onUndo, dismiss: dismissToast },
      ];
      return pushToast({
        id,
        message,
        tone: 'default',
        durationMs: options?.durationMs ?? 5000,
        actionLabel: options?.actionLabel ?? 'Undo',
        onAction: wrappedUndo,
      });
    },
    [pushToast, dismissToast],
  );

  const dismiss = useCallback(
    (id: string) => {
      unregisterUndoToast(id);
      dismissToast(id);
    },
    [dismissToast],
  );

  return { toast, undoToast, dismiss };
}
