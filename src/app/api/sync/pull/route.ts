import { and, eq, gt } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getDb } from '@/db';
import {
  documentChapters,
  libraryItems,
  mochiState,
  mochiThreads,
  notes,
  pinnedSites,
  tasks,
} from '@/db/schema';
import { requireOwnerSession } from '@/lib/auth';

function stripUserId<T extends { userId?: string }>(row: T): Omit<T, 'userId'> {
  const copy = { ...row };
  delete copy.userId;
  return copy;
}

export async function GET(request: Request) {
  const { session, error } = await requireOwnerSession();
  if (error) return error;

  const url = new URL(request.url);
  const rawSince = url.searchParams.get('since') ?? '0';
  const since = Number(rawSince);
  if (!Number.isFinite(since) || since < 0) {
    return NextResponse.json(
      { error: 'Invalid since cursor' },
      { status: 400 },
    );
  }

  const userId = session.user.id;
  const db = getDb();
  const serverTime = Date.now();

  const [
    pinRows,
    docRows,
    chapterRows,
    noteRows,
    taskRows,
    mochiRows,
    threadRows,
  ] = await Promise.all([
    db
      .select()
      .from(pinnedSites)
      .where(and(eq(pinnedSites.userId, userId), gt(pinnedSites.updatedAt, since))),
    db
      .select()
      .from(libraryItems)
      .where(and(eq(libraryItems.userId, userId), gt(libraryItems.updatedAt, since))),
    db
      .select()
      .from(documentChapters)
      .where(
        and(
          eq(documentChapters.userId, userId),
          gt(documentChapters.updatedAt, since),
        ),
      ),
    db
      .select()
      .from(notes)
      .where(and(eq(notes.userId, userId), gt(notes.updatedAt, since))),
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.userId, userId), gt(tasks.updatedAt, since))),
    db
      .select()
      .from(mochiState)
      .where(and(eq(mochiState.userId, userId), gt(mochiState.updatedAt, since))),
    db
      .select()
      .from(mochiThreads)
      .where(
        and(eq(mochiThreads.userId, userId), gt(mochiThreads.updatedAt, since)),
      ),
  ]);

  return NextResponse.json({
    data: {
      pins: pinRows.map(stripUserId),
      documents: docRows.map(stripUserId),
      documentChapters: chapterRows.map(stripUserId),
      notes: noteRows.map(stripUserId),
      tasks: taskRows.map(stripUserId),
      mochiState: mochiRows.map(stripUserId),
      mochiThreads: threadRows.map(stripUserId),
    },
    serverTime,
  });
}
