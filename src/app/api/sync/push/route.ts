import { and, eq, lte } from 'drizzle-orm';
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
import {
  ENTITY_SCHEMAS,
  syncPushBatchSchema,
} from '@/lib/sync/schemas';
import {
  SYNC_PUSH_ORDER,
  type SyncEntityName,
  type SyncEntityPayload,
} from '@/lib/types';

function stripUserId<T extends { userId?: string }>(row: T): Omit<T, 'userId'> {
  const copy = { ...row };
  delete copy.userId;
  return copy;
}

function isPostgresUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === '23505' || candidate.cause?.code === '23505';
}

export async function POST(request: Request) {
  const { session, error } = await requireOwnerSession();
  if (error) return error;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const batchResult = syncPushBatchSchema.safeParse(rawBody);
  if (!batchResult.success) {
    return NextResponse.json(
      { error: 'Invalid sync batch format' },
      { status: 400 },
    );
  }

  const userId = session.user.id;
  const db = getDb();
  const operations = [...batchResult.data.operations].sort(
    (a, b) => SYNC_PUSH_ORDER[a.entity] - SYNC_PUSH_ORDER[b.entity],
  );

  const acceptedIds: string[] = [];
  const conflicts: Array<{
    entity: SyncEntityName;
    entityId: string;
    serverRecord: SyncEntityPayload;
  }> = [];
  const rejected: Array<{
    outboxId: string;
    entity: SyncEntityName;
    entityId: string;
    reason: string;
  }> = [];

  for (const op of operations) {
    const schema = ENTITY_SCHEMAS[op.entity];
    const parsed = schema.safeParse(op.payload);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      rejected.push({
        outboxId: op.outboxId,
        entity: op.entity,
        entityId: op.entityId,
        reason: firstIssue?.message ?? 'Validation failed',
      });
      continue;
    }

    const data = parsed.data;
    if (data.id !== op.entityId) {
      rejected.push({
        outboxId: op.outboxId,
        entity: op.entity,
        entityId: op.entityId,
        reason: 'Payload ID mismatch',
      });
      continue;
    }

    try {
      const outcome = await upsertEntityLww(db, userId, op.entity, data);
      if (outcome.status === 'accepted') {
        acceptedIds.push(op.outboxId);
      } else if (outcome.status === 'conflict') {
        acceptedIds.push(op.outboxId);
        conflicts.push({
          entity: op.entity,
          entityId: op.entityId,
          serverRecord: outcome.serverRecord,
        });
      } else {
        rejected.push({
          outboxId: op.outboxId,
          entity: op.entity,
          entityId: op.entityId,
          reason: outcome.reason,
        });
      }
    } catch {
      return NextResponse.json(
        { error: 'Database write failed' },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({
    acceptedIds,
    conflicts,
    rejected,
    serverTime: Date.now(),
  });
}

type UpsertOutcome =
  | { status: 'accepted' }
  | { status: 'conflict'; serverRecord: SyncEntityPayload }
  | { status: 'rejected'; reason: string };

async function upsertEntityLww(
  db: ReturnType<typeof getDb>,
  userId: string,
  entity: SyncEntityName,
  payload: SyncEntityPayload,
): Promise<UpsertOutcome> {
  switch (entity) {
    case 'pins': {
      const item = payload as Extract<SyncEntityPayload, { url: string }>;
      const [existing] = await db
        .select()
        .from(pinnedSites)
        .where(eq(pinnedSites.id, item.id))
        .limit(1);

      if (existing && existing.userId !== userId) {
        return { status: 'rejected', reason: 'Record belongs to another user' };
      }
      if (existing && existing.updatedAt > item.updatedAt) {
        return {
          status: 'conflict',
          serverRecord: stripUserId(existing) as unknown as SyncEntityPayload,
        };
      }

      await db
        .insert(pinnedSites)
        .values({ ...item, userId })
        .onConflictDoUpdate({
          target: pinnedSites.id,
          set: {
            title: item.title,
            url: item.url,
            category: item.category,
            visualType: item.visualType,
            accentColor: item.accentColor,
            shellColor: item.shellColor,
            iconUrl: item.iconUrl,
            description: item.description,
            sortOrder: item.sortOrder,
            playedDate: item.playedDate,
            lastVisitedAt: item.lastVisitedAt,
            updatedAt: item.updatedAt,
            deletedAt: item.deletedAt,
          },
          setWhere: and(
            eq(pinnedSites.userId, userId),
            lte(pinnedSites.updatedAt, item.updatedAt),
          ),
        });
      return { status: 'accepted' };
    }

    case 'documents': {
      const item = payload as Extract<SyncEntityPayload, { sourceType: string }>;
      const [existing] = await db
        .select()
        .from(libraryItems)
        .where(eq(libraryItems.id, item.id))
        .limit(1);

      if (existing && existing.userId !== userId) {
        return { status: 'rejected', reason: 'Record belongs to another user' };
      }
      if (existing && existing.updatedAt > item.updatedAt) {
        return {
          status: 'conflict',
          serverRecord: stripUserId(existing) as unknown as SyncEntityPayload,
        };
      }

      await db
        .insert(libraryItems)
        .values({ ...item, userId })
        .onConflictDoUpdate({
          target: libraryItems.id,
          set: {
            title: item.title,
            author: item.author,
            sourceType: item.sourceType,
            sourceUrl: item.sourceUrl,
            summary: item.summary,
            tags: item.tags,
            coverAccent: item.coverAccent,
            wordCount: item.wordCount,
            chapterCount: item.chapterCount,
            isBookmarked: item.isBookmarked,
            currentChapterIndex: item.currentChapterIndex,
            scrollProgress: item.scrollProgress,
            lastReadAt: item.lastReadAt,
            updatedAt: item.updatedAt,
            deletedAt: item.deletedAt,
          },
          setWhere: and(
            eq(libraryItems.userId, userId),
            lte(libraryItems.updatedAt, item.updatedAt),
          ),
        });
      return { status: 'accepted' };
    }

    case 'documentChapters': {
      const item = payload as Extract<SyncEntityPayload, { documentId: string }>;
      const [parentDoc] = await db
        .select({ id: libraryItems.id, userId: libraryItems.userId })
        .from(libraryItems)
        .where(eq(libraryItems.id, item.documentId))
        .limit(1);

      if (!parentDoc || parentDoc.userId !== userId) {
        return {
          status: 'rejected',
          reason: 'Parent library item does not exist',
        };
      }

      const [existing] = await db
        .select()
        .from(documentChapters)
        .where(eq(documentChapters.id, item.id))
        .limit(1);

      if (existing && existing.userId !== userId) {
        return { status: 'rejected', reason: 'Record belongs to another user' };
      }
      if (existing && existing.updatedAt > item.updatedAt) {
        return {
          status: 'conflict',
          serverRecord: stripUserId(existing) as unknown as SyncEntityPayload,
        };
      }

      const resolveExistingByDocIdx = async (): Promise<UpsertOutcome | null> => {
        const [existingByDocIdx] = await db
          .select()
          .from(documentChapters)
          .where(
            and(
              eq(documentChapters.documentId, item.documentId),
              eq(documentChapters.chapterIndex, item.chapterIndex),
            ),
          )
          .limit(1);

        if (!existingByDocIdx) return null;
        if (existingByDocIdx.userId !== userId) {
          return { status: 'rejected', reason: 'Record belongs to another user' };
        }
        if (existingByDocIdx.updatedAt < item.updatedAt) {
          const [updated] = await db
            .update(documentChapters)
            .set({
              title: item.title,
              contentMarkdown: item.contentMarkdown,
              rawSnapshot: item.rawSnapshot,
              wordCount: item.wordCount,
              scrollOffsetPx: item.scrollOffsetPx,
              updatedAt: item.updatedAt,
              deletedAt: item.deletedAt,
            })
            .where(
              and(
                eq(documentChapters.id, existingByDocIdx.id),
                eq(documentChapters.userId, userId),
              ),
            )
            .returning();
          return {
            status: 'conflict',
            serverRecord: stripUserId(
              updated ?? existingByDocIdx,
            ) as unknown as SyncEntityPayload,
          };
        }
        return {
          status: 'conflict',
          serverRecord: stripUserId(existingByDocIdx) as unknown as SyncEntityPayload,
        };
      };

      if (!existing) {
        const docIdxOutcome = await resolveExistingByDocIdx();
        if (docIdxOutcome) return docIdxOutcome;
      }

      try {
        await db
          .insert(documentChapters)
          .values({ ...item, userId })
          .onConflictDoUpdate({
            target: documentChapters.id,
            set: {
              chapterIndex: item.chapterIndex,
              title: item.title,
              contentMarkdown: item.contentMarkdown,
              rawSnapshot: item.rawSnapshot,
              wordCount: item.wordCount,
              scrollOffsetPx: item.scrollOffsetPx,
              updatedAt: item.updatedAt,
              deletedAt: item.deletedAt,
            },
            setWhere: and(
              eq(documentChapters.userId, userId),
              lte(documentChapters.updatedAt, item.updatedAt),
            ),
          });
        return { status: 'accepted' };
      } catch (err) {
        if (isPostgresUniqueViolation(err)) {
          const racedOutcome = await resolveExistingByDocIdx();
          if (racedOutcome) return racedOutcome;
        }
        throw err;
      }
    }

    case 'notes': {
      const item = payload as Extract<SyncEntityPayload, { kind: string }>;
      const [existing] = await db
        .select()
        .from(notes)
        .where(eq(notes.id, item.id))
        .limit(1);

      if (existing && existing.userId !== userId) {
        return { status: 'rejected', reason: 'Record belongs to another user' };
      }
      if (existing && existing.updatedAt > item.updatedAt) {
        return {
          status: 'conflict',
          serverRecord: stripUserId(existing) as unknown as SyncEntityPayload,
        };
      }

      await db
        .insert(notes)
        .values({ ...item, userId })
        .onConflictDoUpdate({
          target: notes.id,
          set: {
            title: item.title,
            kind: item.kind,
            contentMarkdown: item.contentMarkdown,
            previousTidyBackup: item.previousTidyBackup,
            tags: item.tags,
            isPinned: item.isPinned,
            wordCount: item.wordCount,
            lastBrainstormPrompt: item.lastBrainstormPrompt,
            lastBrainstormAt: item.lastBrainstormAt,
            updatedAt: item.updatedAt,
            deletedAt: item.deletedAt,
          },
          setWhere: and(
            eq(notes.userId, userId),
            lte(notes.updatedAt, item.updatedAt),
          ),
        });
      return { status: 'accepted' };
    }

    case 'tasks': {
      const item = payload as Extract<SyncEntityPayload, { columnId: string }>;
      const [existing] = await db
        .select()
        .from(tasks)
        .where(eq(tasks.id, item.id))
        .limit(1);

      if (existing && existing.userId !== userId) {
        return { status: 'rejected', reason: 'Record belongs to another user' };
      }
      if (existing && existing.updatedAt > item.updatedAt) {
        return {
          status: 'conflict',
          serverRecord: stripUserId(existing) as unknown as SyncEntityPayload,
        };
      }

      await db
        .insert(tasks)
        .values({ ...item, userId })
        .onConflictDoUpdate({
          target: tasks.id,
          set: {
            title: item.title,
            description: item.description,
            columnId: item.columnId,
            sortOrder: item.sortOrder,
            priority: item.priority,
            tags: item.tags,
            dueAt: item.dueAt,
            isAllDay: item.isAllDay,
            syncToCalendar: item.syncToCalendar,
            gcalEventId: item.gcalEventId,
            gcalSyncStatus: item.gcalSyncStatus,
            gcalLastError: item.gcalLastError,
            completedAt: item.completedAt,
            updatedAt: item.updatedAt,
            deletedAt: item.deletedAt,
          },
          setWhere: and(
            eq(tasks.userId, userId),
            lte(tasks.updatedAt, item.updatedAt),
          ),
        });
      return { status: 'accepted' };
    }

    case 'mochiState': {
      const item = payload as Extract<SyncEntityPayload, { readerPrefs: unknown }>;
      const [existing] = await db
        .select()
        .from(mochiState)
        .where(eq(mochiState.userId, userId))
        .limit(1);

      if (existing && existing.updatedAt > item.updatedAt) {
        return {
          status: 'conflict',
          serverRecord: stripUserId(existing) as unknown as SyncEntityPayload,
        };
      }

      await db
        .insert(mochiState)
        .values({ ...item, id: 'singleton', userId })
        .onConflictDoUpdate({
          target: mochiState.userId,
          set: {
            energy: item.energy,
            boredom: item.boredom,
            affection: item.affection,
            lastTickAt: item.lastTickAt,
            lastFedAt: item.lastFedAt,
            posXRatio: item.posXRatio,
            activityLevel: item.activityLevel,
            stayHere: item.stayHere,
            sfxEnabled: item.sfxEnabled,
            proactiveNudgesEnabled: item.proactiveNudgesEnabled,
            showAmbientGreetings: item.showAmbientGreetings,
            readerPrefs: item.readerPrefs,
            searchEngine: item.searchEngine,
            searchCustomUrl: item.searchCustomUrl,
            searchOpenInNewTab: item.searchOpenInNewTab,
            mochiProactiveBubbles: item.mochiProactiveBubbles,
            bowlXRatio: item.bowlXRatio,
            bowlFoodLevel: item.bowlFoodLevel,
            bowlLastRefillAt: item.bowlLastRefillAt,
            bowlAutoRefillMins: item.bowlAutoRefillMins,
            updatedAt: item.updatedAt,
            deletedAt: item.deletedAt,
          },
          setWhere: lte(mochiState.updatedAt, item.updatedAt),
        });
      return { status: 'accepted' };
    }

    case 'mochiThreads': {
      const item = payload as Extract<SyncEntityPayload, { messagesJson: unknown[] }>;
      const [existing] = await db
        .select()
        .from(mochiThreads)
        .where(eq(mochiThreads.id, item.id))
        .limit(1);

      if (existing && existing.userId !== userId) {
        return { status: 'rejected', reason: 'Record belongs to another user' };
      }
      if (existing && existing.updatedAt > item.updatedAt) {
        return {
          status: 'conflict',
          serverRecord: stripUserId(existing) as unknown as SyncEntityPayload,
        };
      }

      await db
        .insert(mochiThreads)
        .values({ ...item, userId })
        .onConflictDoUpdate({
          target: mochiThreads.id,
          set: {
            title: item.title,
            routeContext: item.routeContext,
            messagesJson: item.messagesJson,
            updatedAt: item.updatedAt,
            deletedAt: item.deletedAt,
          },
          setWhere: and(
            eq(mochiThreads.userId, userId),
            lte(mochiThreads.updatedAt, item.updatedAt),
          ),
        });
      return { status: 'accepted' };
    }
  }
}
