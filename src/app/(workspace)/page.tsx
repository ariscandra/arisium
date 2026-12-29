import { Suspense } from 'react';
import { DeskCanvas } from '@/components/desk/DeskCanvas';
import { RoomCanvas } from '@/components/shell/RoomCanvas';

export default function DeskPage() {
  return (
    <RoomCanvas>
      <Suspense fallback={null}>
        <DeskCanvas />
      </Suspense>
    </RoomCanvas>
  );
}
