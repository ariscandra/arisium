import { Suspense } from 'react';
import { ReaderView } from '@/components/library/ReaderView';
import { RoomCanvas } from '@/components/shell/RoomCanvas';

export default async function ReaderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <RoomCanvas>
      <Suspense fallback={null}>
        <ReaderView documentId={id} />
      </Suspense>
    </RoomCanvas>
  );
}
