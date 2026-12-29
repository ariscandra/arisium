import mammoth from 'mammoth';
import {
  countWords,
  htmlToMarkdown,
  type SanitizerInstance,
} from '@/lib/import/sanitize';

export interface DocxImportResult {
  title: string;
  author: string | null;
  summary: string | null;
  tags: string[];
  chapters: Array<{
    title: string;
    contentMarkdown: string;
    rawSnapshot: string;
    wordCount: number;
  }>;
}

function stripExtension(name: string): string {
  return name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Untitled document';
}

export async function importDocxBuffer(
  arrayBuffer: ArrayBuffer,
  fileName: string,
  sanitizer?: SanitizerInstance,
): Promise<DocxImportResult> {
  const input: { arrayBuffer: ArrayBuffer } | { buffer: Buffer } =
    typeof Buffer !== 'undefined' && typeof window === 'undefined'
      ? { buffer: Buffer.from(arrayBuffer) }
      : { arrayBuffer };

  const result = await mammoth.convertToHtml(input as Parameters<typeof mammoth.convertToHtml>[0]);
  const md = htmlToMarkdown(result.value ?? '', sanitizer);
  const fallbackTitle = stripExtension(fileName);
  const headingMatch = md.match(/^#\s+(.+)$/m);
  const title = headingMatch?.[1]?.trim() || fallbackTitle;

  return {
    title,
    author: null,
    summary: null,
    tags: [],
    chapters: md
      ? [
          {
            title: 'Chapter 1',
            contentMarkdown: md,
            rawSnapshot: md,
            wordCount: countWords(md),
          },
        ]
      : [],
  };
}
