import { Suspense } from 'react';
import { NoteStudioView } from '@/components/notes/NoteStudioView';
import { RoomCanvas } from '@/components/shell/RoomCanvas';

export default async function NoteDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <RoomCanvas>
      <Suspense fallback={null}>
        <NoteStudioView noteId={id} />
      </Suspense>
    </RoomCanvas>
  );
}
