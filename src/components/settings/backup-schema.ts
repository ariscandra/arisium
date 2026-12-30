import { z } from 'zod';
import { ENTITY_SCHEMAS } from '@/lib/sync/schemas';

/**
 * Strict backup archive schema reusing ENTITY_SCHEMAS so `pins[].url`,
 * `pins[].iconUrl`, and `documents[].sourceUrl` enforce `http:`/`https:`-only
 * protocols and reject `javascript:` or `data:` payloads during import.
 */
export const workspaceBackupSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  exportedAt: z.number().int().nonnegative(),
  data: z.object({
    pins: z.array(ENTITY_SCHEMAS.pins),
    documents: z.array(ENTITY_SCHEMAS.documents),
    documentChapters: z.array(ENTITY_SCHEMAS.documentChapters),
    notes: z.array(ENTITY_SCHEMAS.notes),
    tasks: z.array(ENTITY_SCHEMAS.tasks),
    mochiState: z.array(ENTITY_SCHEMAS.mochiState),
    mochiThreads: z.array(ENTITY_SCHEMAS.mochiThreads),
  }),
});

export type WorkspaceBackup = z.infer<typeof workspaceBackupSchema>;

export function summarizeBackupCounts(backup: WorkspaceBackup) {
  return {
    pins: backup.data.pins.filter((item) => item.deletedAt === null).length,
    documents: backup.data.documents.filter((item) => item.deletedAt === null)
      .length,
    chapters: backup.data.documentChapters.filter(
      (item) => item.deletedAt === null,
    ).length,
    notes: backup.data.notes.filter((item) => item.deletedAt === null).length,
    tasks: backup.data.tasks.filter((item) => item.deletedAt === null).length,
    threads: backup.data.mochiThreads.filter((item) => item.deletedAt === null)
      .length,
  };
}

export function formatBackupValidationError(error: z.ZodError): string {
  const first = error.issues[0];
  if (!first) return 'Backup file format is invalid.';
  const path = first.path.length > 0 ? first.path.join('.') : 'file';
  return `Invalid backup (${path}): ${first.message}`;
}
