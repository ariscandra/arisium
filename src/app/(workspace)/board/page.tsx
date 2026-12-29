import { Suspense } from 'react';
import { KanbanBoard } from '@/components/board/KanbanBoard';
import { RoomCanvas } from '@/components/shell/RoomCanvas';

export default function BoardPage() {
  return (
    <RoomCanvas>
      <Suspense fallback={null}>
        <KanbanBoard />
      </Suspense>
    </RoomCanvas>
  );
}
