'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { usePauseLenis } from '@/components/shell/WorkspaceOverlayContext';

export interface ModalPortalProps {
  open: boolean;
  /** Pauses root Lenis smooth scroll while open. Default: true. */
  pauseScroll?: boolean;
  children: ReactNode;
}

const subscribeNoop = () => () => {};
const getClientTrue = () => true;
const getServerFalse = () => false;

export function ModalPortal({
  open,
  pauseScroll = true,
  children,
}: ModalPortalProps) {
  const isClient = useSyncExternalStore(
    subscribeNoop,
    getClientTrue,
    getServerFalse,
  );
  usePauseLenis(open && pauseScroll);

  if (!open || !isClient) return null;
  return createPortal(children, document.body);
}
