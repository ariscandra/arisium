import { Suspense } from 'react';
import { NotesWorkspaceIndex } from '@/components/notes/NotesWorkspaceIndex';

export default function NotesPage() {
  return (
    <Suspense fallback={null}>
      <NotesWorkspaceIndex />
    </Suspense>
  );
}
