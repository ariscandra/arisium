import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { countWords } from '@/lib/import/sanitize';
import { cleanPlainText } from '@/lib/text/clean-markdown';
import type { Note, NoteKind } from '@/lib/types';

export const NOTE_KIND_OPTIONS: ReadonlyArray<{ id: NoteKind; label: string }> = [
  { id: 'learning', label: 'Learning' },
  { id: 'journal', label: 'Journal' },
  { id: 'scratch', label: 'Scratch' },
] as const;

export function getNoteKindLabel(kind: NoteKind): string {
  const match = NOTE_KIND_OPTIONS.find((item) => item.id === kind);
  return match ? match.label : 'Scratch';
}

export function extractNoteExcerpt(
  markdown: string,
  title?: string,
  maxChars = 160,
): string {
  const normalizedTitle = cleanPlainText(title ?? '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
  let source = markdown;

  if (normalizedTitle) {
    const lines = source.split(/\r?\n/);
    const firstIdx = lines.findIndex((line) => line.trim().length > 0);
    if (firstIdx !== -1) {
      const headingMatch = lines[firstIdx].trim().match(/^#{1,6}\s+(.+?)\s*#*$/);
      if (headingMatch) {
        const headingText = cleanPlainText(headingMatch[1])
          .replace(/\s+/g, ' ')
          .toLowerCase();
        if (headingText === normalizedTitle) {
          source = lines.slice(firstIdx + 1).join('\n');
        }
      }
    }
  }

  const stripped = cleanPlainText(
    source
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/^>\s?/gm, '')
      .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/^\s*\d+\.\s+/gm, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/(?<!\\)[*_~`]+/g, '')
      .replace(/\|/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .replace(/\\([&*_[\]!])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stripped) return 'Blank sheet';
  if (stripped.length <= maxChars) return stripped;
  return `${stripped.slice(0, maxChars).trimEnd()}...`;
}

export function hasAiMark(note: Pick<Note, 'previousTidyBackup' | 'lastBrainstormPrompt'>): boolean {
  return Boolean(note.previousTidyBackup || note.lastBrainstormPrompt);
}

export function slugifyFilename(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return base || 'untitled-note';
}

export function exportNoteMarkdown(note: Pick<Note, 'title' | 'kind' | 'tags' | 'contentMarkdown' | 'wordCount'>): void {
  const frontmatter: string[] = [
    '---',
    `title: "${(note.title || 'Untitled note').replace(/"/g, '\\"')}"`,
    `kind: ${note.kind}`,
  ];
  if (note.tags.length > 0) {
    frontmatter.push(
      `tags: [${note.tags.map((t) => `"${t.replace(/"/g, '\\"')}"`).join(', ')}]`,
    );
  }
  frontmatter.push(`words: ${note.wordCount}`, '---', '');

  const body = note.contentMarkdown.trim();
  const payload = `${frontmatter.join('\n')}${body}\n`;

  const blob = new Blob([payload], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${slugifyFilename(note.title)}.md`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function validateSafeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export async function createBlankNote(options?: {
  kind?: NoteKind;
  title?: string;
  contentMarkdown?: string;
  tags?: string[];
}): Promise<Note> {
  const id = crypto.randomUUID();
  const contentMarkdown = options?.contentMarkdown ?? '';
  const created = await mutateLocal('notes', id, (_prev, now) => ({
    id,
    title: options?.title ?? 'Untitled note',
    kind: options?.kind ?? 'learning',
    contentMarkdown,
    previousTidyBackup: null,
    tags: options?.tags ?? [],
    isPinned: false,
    wordCount: countWords(contentMarkdown),
    lastBrainstormPrompt: null,
    lastBrainstormAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  }));
  return created;
}

export async function findNextNoteId(excludedId: string): Promise<string | null> {
  const rows = await db.notes
    .orderBy('updatedAt')
    .reverse()
    .filter((note) => note.deletedAt === null && note.id !== excludedId)
    .toArray();
  if (rows.length === 0) return null;
  const pinned = rows.find((n) => n.isPinned);
  return (pinned ?? rows[0]).id;
}
