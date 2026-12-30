import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { parseHtmlDocument } from '@/lib/import/ao3-html';
import { importDocxBuffer } from '@/lib/import/docx';
import { importEpubBuffer } from '@/lib/import/epub';
import {
  buildMarkdownExport,
  countWords,
  htmlToMarkdown,
  normalizeText,
  type SanitizerInstance,
} from '@/lib/import/sanitize';
import { pickRandomCoverAccent } from '@/lib/library/cover-utils';
import { isSafeHttpUrl } from '@/lib/sync/schemas';
import type {
  DocumentChapter,
  LibraryItem,
  LibrarySourceType,
} from '@/lib/types';

export interface ImportedChapter {
  title: string;
  contentMarkdown: string;
  rawSnapshot: string;
  wordCount: number;
}

export interface ImportedBook {
  title: string;
  author: string | null;
  sourceType: LibrarySourceType;
  sourceUrl: string | null;
  summary: string | null;
  tags: string[];
  chapters: ImportedChapter[];
  totalWordCount: number;
  coverAccent: string;
}

export interface SaveBookOverrides {
  title?: string;
  author?: string | null;
  tags?: string[];
  coverAccent?: string;
  sourceUrl?: string | null;
  summary?: string | null;
}

const TXT_SPLIT_THRESHOLD = 25_000;
const TXT_CHUNK_TARGET = 15_000;
const CHAPTER_HEADING_RE = /^(?:chapter|part|prologue|epilogue|interlude)\b[^\n]{0,80}$/i;
const MD_HEADING_RE = /^#{1,2}\s+.+$/;

function stripExtension(name: string): string {
  return name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Untitled import';
}

function pickAccent(): string {
  return pickRandomCoverAccent();
}

export async function getRecentCoverAccents(limit = 3): Promise<string[]> {
  try {
    const docs = await db.documents.toArray();
    return docs
      .filter((d) => d.deletedAt === null)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
      .map((d) => d.coverAccent)
      .filter(Boolean);
  } catch {
    return [];
  }
}

function extractYamlFrontmatter(text: string): {
  body: string;
  title?: string;
  author?: string;
  tags?: string[];
  summary?: string;
} {
  if (!text.startsWith('---\n')) return { body: text };
  const closeIdx = text.indexOf('\n---\n', 4);
  const closeEndIdx = closeIdx === -1 ? text.indexOf('\n---', 4) : closeIdx;
  if (closeEndIdx === -1) return { body: text };
  const fmBlock = text.slice(4, closeEndIdx);
  const afterClose = text.slice(closeEndIdx + 4);
  const body = afterClose.replace(/^\n+/, '');

  const meta: {
    title?: string;
    author?: string;
    tags?: string[];
    summary?: string;
  } = {};

  for (const line of fmBlock.split('\n')) {
    const match = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const rawVal = match[2].trim();
    const unquoted = rawVal.replace(/^["']|["']$/g, '').trim();

    if (key === 'title' && unquoted) meta.title = unquoted;
    else if (key === 'author' && unquoted) meta.author = unquoted;
    else if (key === 'summary' && unquoted) meta.summary = unquoted;
    else if (key === 'tags' && rawVal) {
      const bracketMatch = rawVal.match(/^\[(.*)\]$/);
      if (bracketMatch) {
        meta.tags = bracketMatch[1]
          .split(',')
          .map((t) => t.trim().replace(/^["']|["']$/g, '').trim())
          .filter(Boolean);
      } else {
        meta.tags = rawVal
          .split(',')
          .map((t) => t.trim().replace(/^["']|["']$/g, '').trim())
          .filter(Boolean);
      }
    }
  }

  return { body, ...meta };
}

function finalizeBook(input: {
  title: string;
  author?: string | null;
  sourceType: LibrarySourceType;
  sourceUrl?: string | null;
  summary?: string | null;
  tags?: string[];
  chapters: ImportedChapter[];
  coverAccent?: string;
}): ImportedBook {
  const safeChapters = input.chapters
    .map((ch, idx) => ({
      title: (ch.title || '').trim().slice(0, 300) || `Chapter ${idx + 1}`,
      contentMarkdown: ch.contentMarkdown,
      rawSnapshot: ch.rawSnapshot ?? ch.contentMarkdown,
      wordCount: ch.wordCount ?? countWords(ch.contentMarkdown),
    }))
    .filter((ch) => ch.contentMarkdown.trim().length > 0);

  if (safeChapters.length === 0) {
    throw new Error('No readable text found in this source.');
  }

  const totalWordCount = safeChapters.reduce((sum, ch) => sum + ch.wordCount, 0);
  const title = (input.title || '').trim().slice(0, 300) || 'Untitled import';
  const safeUrl =
    input.sourceUrl && isSafeHttpUrl(input.sourceUrl) ? input.sourceUrl.trim() : null;

  return {
    title,
    author: input.author?.trim() || null,
    sourceType: input.sourceType,
    sourceUrl: safeUrl,
    summary: input.summary?.trim() || null,
    tags: Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean))).slice(
      0,
      32,
    ),
    chapters: safeChapters,
    totalWordCount,
    coverAccent: input.coverAccent ?? pickAccent(),
  };
}

export function parseMarkdownImport(
  rawText: string,
  fallbackTitle = 'Untitled note',
): ImportedBook {
  const normalized = normalizeText(rawText).trim();
  const { body, title: fmTitle, author, tags, summary } =
    extractYamlFrontmatter(normalized);

  const leadingH1 = body.match(/^#\s+([^\n]+)(?:\n|$)/);
  const title = fmTitle || leadingH1?.[1]?.trim() || fallbackTitle;
  const content = body.trim();

  return finalizeBook({
    title,
    author: author ?? null,
    sourceType: 'md',
    summary: summary ?? null,
    tags: tags ?? [],
    chapters: [
      {
        title: 'Chapter 1',
        contentMarkdown: content,
        rawSnapshot: content,
        wordCount: countWords(content),
      },
    ],
  });
}

function splitLongTextIntoChapters(text: string): ImportedChapter[] {
  if (text.length <= TXT_SPLIT_THRESHOLD) {
    return [
      {
        title: 'Chapter 1',
        contentMarkdown: text,
        rawSnapshot: text,
        wordCount: countWords(text),
      },
    ];
  }

  const paragraphs = text.split(/\n{2,}/);
  const headingIndices: number[] = [];

  for (let i = 0; i < paragraphs.length; i += 1) {
    const firstLine = paragraphs[i].trim().split('\n')[0]?.trim() ?? '';
    if (
      firstLine.length > 0 &&
      firstLine.length <= 90 &&
      (CHAPTER_HEADING_RE.test(firstLine) || MD_HEADING_RE.test(firstLine))
    ) {
      headingIndices.push(i);
    }
  }

  // Split by detected chapter headings when at least 2 headings are present
  if (headingIndices.length >= 2) {
    const chapters: ImportedChapter[] = [];
    if (headingIndices[0] > 0) {
      const preface = paragraphs.slice(0, headingIndices[0]).join('\n\n').trim();
      if (preface.length > 40) {
        chapters.push({
          title: 'Opening',
          contentMarkdown: preface,
          rawSnapshot: preface,
          wordCount: countWords(preface),
        });
      }
    }

    for (let h = 0; h < headingIndices.length; h += 1) {
      const start = headingIndices[h];
      const end = headingIndices[h + 1] ?? paragraphs.length;
      const chunkParas = paragraphs.slice(start, end);
      const headingLine = chunkParas[0].trim().split('\n')[0]?.replace(/^#+\s*/, '').trim();
      const body = chunkParas.join('\n\n').trim();
      if (!body) continue;
      chapters.push({
        title: headingLine || `Chapter ${chapters.length + 1}`,
        contentMarkdown: body,
        rawSnapshot: body,
        wordCount: countWords(body),
      });
    }

    if (chapters.length >= 2) return chapters;
  }

  // Fallback: split cleanly on paragraph breaks around ~15,000 chars
  const chunks: ImportedChapter[] = [];
  let buffer: string[] = [];
  let bufferLen = 0;

  const flush = () => {
    const body = buffer.join('\n\n').trim();
    if (!body) return;
    const partNum = chunks.length + 1;
    chunks.push({
      title: `Part ${partNum}`,
      contentMarkdown: body,
      rawSnapshot: body,
      wordCount: countWords(body),
    });
    buffer = [];
    bufferLen = 0;
  };

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    if (bufferLen > 0 && bufferLen + trimmed.length > TXT_CHUNK_TARGET) {
      flush();
    }
    buffer.push(trimmed);
    bufferLen += trimmed.length + 2;
  }
  flush();

  return chunks;
}

export function parseTextImport(
  rawText: string,
  fallbackTitle = 'Untitled text',
): ImportedBook {
  const normalized = normalizeText(rawText).trim();
  const chapters = splitLongTextIntoChapters(normalized);

  return finalizeBook({
    title: fallbackTitle,
    sourceType: 'txt',
    chapters,
  });
}

export function parsePasteImport(
  html: string,
  plainText: string,
  fallbackTitle = 'Pasted reading',
  sanitizer?: SanitizerInstance,
): ImportedBook {
  const hasHtml = html.trim().length > 0 && /<[a-z][\s\S]*>/i.test(html);
  const content = hasHtml
    ? htmlToMarkdown(html, sanitizer) || normalizeText(plainText).trim()
    : normalizeText(plainText).trim();

  if (!content) {
    throw new Error('Clipboard is empty. Paste text or HTML first.');
  }

  const leadingH1 = content.match(/^#\s+([^\n]+)(?:\n|$)/);
  const firstLine = content.split('\n').find((l) => l.trim().length > 0)?.trim() ?? '';
  const inferredTitle =
    leadingH1?.[1]?.trim() ||
    (firstLine.length > 0 && firstLine.length <= 72 ? firstLine.replace(/^#+\s*/, '') : fallbackTitle);

  const chapters = hasHtml
    ? [
        {
          title: 'Chapter 1',
          contentMarkdown: content,
          rawSnapshot: content,
          wordCount: countWords(content),
        },
      ]
    : splitLongTextIntoChapters(content);

  return finalizeBook({
    title: inferredTitle,
    sourceType: 'paste',
    chapters,
  });
}

export async function importFile(
  file: File,
  options?: {
    parseHtml?: (html: string) => Document;
    parseXml?: (xml: string) => Document;
    sanitizer?: SanitizerInstance;
  },
): Promise<ImportedBook> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const fallbackTitle = stripExtension(file.name);

  if (ext === 'md' || ext === 'markdown') {
    const text = await file.text();
    return parseMarkdownImport(text, fallbackTitle);
  }

  if (ext === 'txt') {
    const text = await file.text();
    return parseTextImport(text, fallbackTitle);
  }

  if (ext === 'docx') {
    const buffer = await file.arrayBuffer();
    const parsed = await importDocxBuffer(buffer, file.name, options?.sanitizer);
    return finalizeBook({
      ...parsed,
      sourceType: 'docx',
    });
  }

  if (ext === 'epub') {
    const buffer = await file.arrayBuffer();
    const parsed = await importEpubBuffer(buffer, file.name, options);
    return finalizeBook({
      ...parsed,
      sourceType: 'epub',
    });
  }

  if (ext === 'html' || ext === 'htm') {
    const html = await file.text();
    const parsed = parseHtmlDocument(html, {
      fallbackTitle,
      parseHtml: options?.parseHtml,
      sanitizer: options?.sanitizer,
    });
    if (parsed.isLocked) {
      throw new Error('This AO3 HTML file appears locked and contains no chapter text.');
    }
    return finalizeBook({
      title: parsed.title,
      author: parsed.author,
      summary: parsed.summary,
      tags: parsed.tags,
      sourceType: 'html',
      chapters: parsed.chapters,
    });
  }

  throw new Error(
    `Unsupported file type ".${ext || 'unknown'}". Drop an .epub, .docx, .html, .md, or .txt file.`,
  );
}

/**
 * Commits an imported book to Dexie in strict FK sync order:
 * `documents` (`library_items`) FIRST, then each `documentChapters` row.
 */
export async function saveImportedBook(
  imported: ImportedBook,
  overrides?: SaveBookOverrides,
): Promise<LibraryItem> {
  const docId = crypto.randomUUID();
  const title = (overrides?.title ?? imported.title).trim().slice(0, 300) || 'Untitled import';
  const author =
    overrides?.author !== undefined
      ? overrides.author?.trim() || null
      : imported.author;
  const tags = Array.from(
    new Set((overrides?.tags ?? imported.tags).map((t) => t.trim()).filter(Boolean)),
  ).slice(0, 32);
  const coverAccent = overrides?.coverAccent?.trim()
    ? overrides.coverAccent.trim()
    : pickRandomCoverAccent(await getRecentCoverAccents(3));
  const candidateUrl =
    overrides?.sourceUrl !== undefined ? overrides.sourceUrl : imported.sourceUrl;
  const sourceUrl = candidateUrl && isSafeHttpUrl(candidateUrl) ? candidateUrl.trim() : null;
  const summary =
    overrides?.summary !== undefined
      ? overrides.summary?.trim() || null
      : imported.summary;

  const chapters = imported.chapters.map((ch, idx) => ({
    title: ch.title.trim().slice(0, 300) || `Chapter ${idx + 1}`,
    contentMarkdown: ch.contentMarkdown,
    rawSnapshot: ch.rawSnapshot ?? ch.contentMarkdown,
    wordCount: Math.max(0, Math.round(ch.wordCount)),
  }));

  const wordCount = Math.max(
    0,
    Math.round(chapters.reduce((sum, ch) => sum + ch.wordCount, 0)),
  );
  const chapterCount = Math.max(1, chapters.length);

  // 1. Write parent LibraryItem FIRST so outbox FK order holds.
  const savedDoc = await mutateLocal('documents', docId, (_prev, now): LibraryItem => ({
    id: docId,
    title,
    author,
    sourceType: imported.sourceType,
    sourceUrl,
    summary,
    tags,
    coverAccent,
    wordCount,
    chapterCount,
    isBookmarked: false,
    currentChapterIndex: 0,
    scrollProgress: 0,
    lastReadAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  }));

  // 2. Write each chapter row with rawSnapshot preserved.
  for (let idx = 0; idx < chapters.length; idx += 1) {
    const ch = chapters[idx];
    const chapterId = crypto.randomUUID();
    await mutateLocal(
      'documentChapters',
      chapterId,
      (_prev, now): DocumentChapter => ({
        id: chapterId,
        documentId: docId,
        chapterIndex: idx,
        title: ch.title,
        contentMarkdown: ch.contentMarkdown,
        rawSnapshot: ch.rawSnapshot,
        wordCount: ch.wordCount,
        scrollOffsetPx: 0,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }),
    );
  }

  return savedDoc;
}

export async function exportBookMarkdown(doc: LibraryItem): Promise<void> {
  const chapters = await db.documentChapters
    .where('documentId')
    .equals(doc.id)
    .toArray();
  const activeChapters = chapters
    .filter((ch) => ch.deletedAt === null)
    .sort((a, b) => a.chapterIndex - b.chapterIndex);

  const md = buildMarkdownExport(doc, activeChapters);
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const slug =
    doc.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'arisium-book';

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${slug}.md`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
