import type { ReactNode } from 'react';
import { LenisMotionProvider } from '@/components/shell/LenisMotionProvider';
import { SyncProvider } from '@/components/shell/SyncProvider';
import { WorkspaceOverlayProvider } from '@/components/shell/WorkspaceOverlayContext';
import { WorkspaceShell } from '@/components/shell/WorkspaceShell';

/**
 * Permanent Workspace Shell:
 * Never replaced by a template.tsx so SyncProvider, LenisMotionProvider, DeskLedge,
 * overlays, MochiPetHost, and MochiChatDrawer stay mounted across every workspace route.
 */
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <SyncProvider>
      <WorkspaceOverlayProvider>
        <LenisMotionProvider>
          <WorkspaceShell>{children}</WorkspaceShell>
        </LenisMotionProvider>
      </WorkspaceOverlayProvider>
    </SyncProvider>
  );
}
