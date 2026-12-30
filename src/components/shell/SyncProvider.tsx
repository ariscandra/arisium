'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  syncEngine,
  type SyncNotice,
  type SyncSnapshot,
} from '@/lib/sync/engine';

export interface ToastAction {
  label: string;
  href?: string;
  onClick?: () => void | Promise<void>;
  primary?: boolean;
}

export interface ToastItem {
  id: string;
  message: string;
  tone?: 'default' | 'warn' | 'danger' | 'success';
  durationMs?: number;
  actions?: ToastAction[];
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void | Promise<void>;
  draftText?: string | null;
}

interface SyncContextValue {
  sync: SyncSnapshot;
  triggerSync: () => Promise<void>;
  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, 'id'> & { id?: string }) => string;
  dismissToast: (id: string) => void;
}

const SyncContext = createContext<SyncContextValue | null>(null);

export function SyncProvider({ children }: { children: ReactNode }) {
  const [sync, setSync] = useState<SyncSnapshot>(() =>
    syncEngine.getSnapshot(),
  );
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'> & { id?: string }) => {
      const id = toast.id ?? crypto.randomUUID();
      setToasts((prev) => {
        const filtered = prev.filter((item) => item.id !== id);
        return [...filtered.slice(-3), { ...toast, id }];
      });
      return id;
    },
    [],
  );

  useEffect(() => {
    const unsubSnap = syncEngine.subscribe(setSync);
    const unsubNotice = syncEngine.subscribeNotices((notice: SyncNotice) => {
      if (notice.kind === 'auth_expired') {
        pushToast({
          id: 'sync-auth-expired',
          message: notice.message,
          tone: 'warn',
          durationMs: 0,
          actionLabel: 'Sign in',
          actionHref: '/login',
        });
      } else if (notice.kind === 'rejected_rollback') {
        pushToast({
          id: notice.id,
          message: notice.message,
          tone: 'danger',
          durationMs: 9000,
          draftText: notice.draftText,
        });
      }
    });

    void syncEngine.start();

    return () => {
      unsubSnap();
      unsubNotice();
      syncEngine.stop();
    };
  }, [pushToast]);

  const triggerSync = useCallback(async () => {
    await syncEngine.pushOnce();
    await syncEngine.pullOnce();
  }, []);

  const value = useMemo(
    () => ({
      sync,
      triggerSync,
      toasts,
      pushToast,
      dismissToast,
    }),
    [sync, triggerSync, toasts, pushToast, dismissToast],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncContextValue {
  const ctx = useContext(SyncContext);
  if (!ctx) {
    throw new Error('useSync must be used within SyncProvider');
  }
  return ctx;
}
