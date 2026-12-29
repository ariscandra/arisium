import { Suspense } from 'react';
import { NotesWorkspaceIndex } from '@/components/notes/NotesWorkspaceIndex';
import { RoomCanvas } from '@/components/shell/RoomCanvas';

export default function NotesPage() {
  return (
    <RoomCanvas>
      <Suspense fallback={null}>
        <NotesWorkspaceIndex />
      </Suspense>
    </RoomCanvas>
  );
}
