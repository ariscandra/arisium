'use client';

import { Download, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  formatBackupValidationError,
  summarizeBackupCounts,
  workspaceBackupSchema,
  type WorkspaceBackup,
} from '@/components/settings/backup-schema';
import { db } from '@/lib/db/dexie';
import { useToast } from '@/lib/hooks/use-toast';
import { syncEngine } from '@/lib/sync/engine';
import type { SyncEntityName, SyncEntityPayload } from '@/lib/types';

function formatBackupFilename(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `arisium-backup-${y}-${m}-${d}.json`;
}

export function BackupExportCard() {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingBackup, setPendingBackup] = useState<WorkspaceBackup | null>(
    null,
  );
  const [importError, setImportError] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);

  async function handleExport() {
    const [
      pins,
      documents,
      documentChapters,
      notes,
      tasks,
      mochiState,
      mochiThreads,
    ] = await Promise.all([
      db.pins.toArray(),
      db.documents.toArray(),
      db.documentChapters.toArray(),
      db.notes.toArray(),
      db.tasks.toArray(),
      db.mochiState.toArray(),
      db.mochiThreads.toArray(),
    ]);

    const payload: WorkspaceBackup = {
      version: 1,
      exportedAt: Date.now(),
      data: {
        pins,
        documents,
        documentChapters,
        notes,
        tasks,
        mochiState,
        mochiThreads,
      },
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = formatBackupFilename();
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    toast({ message: 'Backup exported.', tone: 'success', durationMs: 3500 });
  }

  async function handleFileSelected(file: File | null) {
    setImportError(null);
    setPendingBackup(null);
    if (!file) return;

    let parsedJson: unknown;
    try {
      const text = await file.text();
      parsedJson = JSON.parse(text);
    } catch {
      setImportError('File is not valid JSON.');
      return;
    }

    const result = workspaceBackupSchema.safeParse(parsedJson);
    if (!result.success) {
      setImportError(formatBackupValidationError(result.error));
      return;
    }

    setPendingBackup(result.data);
  }

  async function handleCommitImport() {
    if (!pendingBackup) return;
    setCommitting(true);
    setImportError(null);

    try {
      const now = Date.now();
      const entities: Array<{
        entity: SyncEntityName;
        rows: SyncEntityPayload[];
      }> = [
        { entity: 'pins', rows: pendingBackup.data.pins },
        { entity: 'documents', rows: pendingBackup.data.documents },
        {
          entity: 'documentChapters',
          rows: pendingBackup.data.documentChapters,
        },
        { entity: 'notes', rows: pendingBackup.data.notes },
        { entity: 'tasks', rows: pendingBackup.data.tasks },
        { entity: 'mochiState', rows: pendingBackup.data.mochiState },
        { entity: 'mochiThreads', rows: pendingBackup.data.mochiThreads },
      ];

      await db.transaction(
        'rw',
        [
          db.pins,
          db.documents,
          db.documentChapters,
          db.notes,
          db.tasks,
          db.mochiState,
          db.mochiThreads,
          db._outbox,
        ],
        async () => {
          if (pendingBackup.data.pins.length > 0) {
            await db.pins.bulkPut(pendingBackup.data.pins);
          }
          if (pendingBackup.data.documents.length > 0) {
            await db.documents.bulkPut(pendingBackup.data.documents);
          }
          if (pendingBackup.data.documentChapters.length > 0) {
            await db.documentChapters.bulkPut(
              pendingBackup.data.documentChapters,
            );
          }
          if (pendingBackup.data.notes.length > 0) {
            await db.notes.bulkPut(pendingBackup.data.notes);
          }
          if (pendingBackup.data.tasks.length > 0) {
            await db.tasks.bulkPut(pendingBackup.data.tasks);
          }
          if (pendingBackup.data.mochiState.length > 0) {
            await db.mochiState.bulkPut(pendingBackup.data.mochiState);
          }
          if (pendingBackup.data.mochiThreads.length > 0) {
            await db.mochiThreads.bulkPut(pendingBackup.data.mochiThreads);
          }

          for (const group of entities) {
            for (const row of group.rows) {
              const existingOutbox = await db._outbox
                .where('[entity+entityId]')
                .equals([group.entity, row.id])
                .first();

              await db._outbox.put({
                id: existingOutbox?.id ?? crypto.randomUUID(),
                entity: group.entity,
                entityId: row.id,
                op: row.deletedAt !== null ? 'delete' : 'upsert',
                payload: row,
                previousSnapshot: existingOutbox?.previousSnapshot ?? null,
                attempts: 0,
                nextRetryAt: 0,
                createdAt: existingOutbox?.createdAt ?? now,
                updatedAt: now,
              });
            }
          }
        },
      );

      syncEngine.schedulePush(150);

      const counts = summarizeBackupCounts(pendingBackup);
      setPendingBackup(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      toast({
        message: `Restored ${counts.documents} books, ${counts.notes} notes, and ${counts.tasks} tasks.`,
        tone: 'success',
        durationMs: 4500,
      });
    } catch {
      setImportError('Could not write backup into local storage.');
    } finally {
      setCommitting(false);
    }
  }

  const previewCounts = pendingBackup
    ? summarizeBackupCounts(pendingBackup)
    : null;

  return (
    <section
      id="backup"
      className="space-y-4 rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-6 py-5"
    >
      <div className="space-y-1">
        <h2 className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
          DATA BACKUP
        </h2>
        <p className="text-[13px] leading-[1.45] text-[var(--ink-secondary)]">
          Export your workspace directly from local storage as a JSON archive, or restore a validated backup.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => void handleExport()}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] bg-[var(--accent-lamp)] px-3 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
        >
          <Download size={14} strokeWidth={1.85} aria-hidden="true" />
          <span>Export backup</span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          aria-label="Import backup JSON file"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            void handleFileSelected(file);
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 text-[13px] font-medium text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)] active:scale-[0.97]"
        >
          <Upload size={14} strokeWidth={1.85} aria-hidden="true" />
          <span>Import backup</span>
        </button>
      </div>

      {importError ? (
        <p
          role="alert"
          className="rounded-[7px] border border-[rgba(232,131,131,0.35)] bg-[var(--state-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--state-danger)]"
        >
          {importError}
        </p>
      ) : null}

      {pendingBackup && previewCounts ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--border-warm)] bg-[var(--bg-inset)] px-3.5 py-3">
          <p className="tnum font-mono text-[12px] text-[var(--ink-primary)]">
            {previewCounts.documents} books · {previewCounts.notes} notes ·{' '}
            {previewCounts.tasks} tasks
          </p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setPendingBackup(null);
                if (fileInputRef.current) fileInputRef.current.value = '';
              }}
              className="h-7 cursor-pointer rounded-[6px] border border-[var(--border-default)] bg-transparent px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={committing}
              onClick={() => void handleCommitImport()}
              className="h-7 cursor-pointer rounded-[6px] bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97] disabled:opacity-60"
            >
              Restore backup
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
