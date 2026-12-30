import { Suspense, type ReactNode } from 'react';
import { RoomCanvas } from '@/components/shell/RoomCanvas';
import { NotesStudioShell } from '@/components/notes/NotesStudioShell';

export default function NotesLayout({ children }: { children: ReactNode }) {
  return (
    <RoomCanvas>
      <Suspense fallback={null}>
        <NotesStudioShell>{children}</NotesStudioShell>
      </Suspense>
    </RoomCanvas>
  );
}
