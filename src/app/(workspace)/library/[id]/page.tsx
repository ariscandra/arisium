import { Suspense } from 'react';
import { BookIndexView } from '@/components/library/BookIndexView';
import { RoomCanvas } from '@/components/shell/RoomCanvas';

export default async function BookIndexPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <RoomCanvas>
      <Suspense fallback={null}>
        <BookIndexView documentId={id} />
      </Suspense>
    </RoomCanvas>
  );
}
