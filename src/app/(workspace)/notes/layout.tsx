import type { ReactNode } from 'react';
import { NotesStudioShell } from '@/components/notes/NotesStudioShell';

export default function NotesLayout({ children }: { children: ReactNode }) {
  return <NotesStudioShell>{children}</NotesStudioShell>;
}
