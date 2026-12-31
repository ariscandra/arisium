import {
  countWords,
  htmlToMarkdown,
  normalizeText,
  type SanitizerInstance,
} from '@/lib/import/sanitize';
import { cleanPlainText, decodeTextEntities } from '@/lib/text/clean-markdown';

export interface ParsedHtmlChapter {
  title: string;
  contentMarkdown: string;
  rawSnapshot: string;
  wordCount: number;
}

export interface ParsedHtmlResult {
  title: string;
  author: string | null;
  summary: string | null;
  tags: string[];
  chapters: ParsedHtmlChapter[];
  isAo3: boolean;
  isLocked: boolean;
}

export interface ParseHtmlOptions {
  fallbackTitle?: string;
  parseHtml?: (html: string) => Document;
  sanitizer?: SanitizerInstance;
}

const AO3_CHROME_SELECTORS = [
  '.navigation',
  '.actions',
  '.meta.group',
  '.preface.group',
  '.notes.module',
  '.end.notes.module',
  '.kudos',
  '.comments',
  '.share',
  '.bookmark',
  '.download',
  '.landmark',
  'script',
  'style',
  'noscript',
];

const GENERIC_CHROME_SELECTORS = [
  'nav',
  'header',
  'footer',
  'script',
  'style',
  'noscript',
];

function defaultParseHtml(html: string): Document {
  if (typeof DOMParser === 'undefined') {
    throw new Error('parseHtml must be provided outside the browser environment');
  }
  return new DOMParser().parseFromString(html, 'text/html');
}

function cleanNodeHtml(el: Element, selectors: string[]): string {
  const clone = el.cloneNode(true) as Element;
  for (const selector of selectors) {
    clone.querySelectorAll(selector).forEach((node) => node.remove());
  }
  // Remove hidden AO3 landmark headings specifically
  clone.querySelectorAll('h3.landmark.heading#work, #work.landmark').forEach((n) => n.remove());
  return clone.innerHTML;
}

function cleanTitle(raw: string | null | undefined, fallback: string): string {
  const cleaned = cleanPlainText(raw ?? '')
    .replace(/\s+/g, ' ')
    .replace(/:\s*$/, '')
    .trim();
  return cleaned || cleanPlainText(fallback) || fallback;
}

export function isAo3Markup(doc: Document): boolean {
  if (doc.querySelector('#chapters.userstuff, #chapters .userstuff, #workskin')) {
    return true;
  }
  if (doc.querySelector('div.chapter[id^="chapter-"]')) {
    return true;
  }
  const hasMeta = Boolean(doc.querySelector('dl.work.meta, .preface.group h2.title'));
  return hasMeta;
}

export function isAo3WorkLocked(doc: Document): boolean {
  const hasContent = Boolean(doc.querySelector('div#chapters, div.userstuff'));
  if (hasContent) return false;
  const text = (doc.body?.textContent ?? '').toLowerCase();
  return (
    text.includes('this work is only available to registered users') ||
    text.includes('locked work')
  );
}

function extractAo3Meta(doc: Document, fallbackTitle: string): {
  title: string;
  author: string | null;
  summary: string | null;
  tags: string[];
} {
  const titleEl =
    doc.querySelector('.preface.group h2.title') ??
    doc.querySelector('h2.title.heading') ??
    doc.querySelector('#preface h1') ??
    doc.querySelector('title');
  const title = cleanTitle(titleEl?.textContent, fallbackTitle);

  const authorLinks = Array.from(
    doc.querySelectorAll('.preface.group h3.byline a[rel="author"], h3.byline a, .byline a'),
  )
    .map((el) => cleanPlainText(el.textContent ?? ''))
    .filter(Boolean);
  const author =
    authorLinks.length > 0
      ? Array.from(new Set(authorLinks)).join(', ')
      : cleanPlainText(
          doc.querySelector('.byline')?.textContent?.replace(/^by\s+/i, '') ?? '',
        ) || null;

  const summaryEl = doc.querySelector(
    '.preface.group .summary blockquote.userstuff, .summary blockquote, .summary .userstuff',
  );
  const summary =
    cleanPlainText((summaryEl?.textContent ?? '').replace(/\s+/g, ' ')) || null;

  const freeform = Array.from(
    doc.querySelectorAll('dd.freeform.tags a.tag, dd.freeform a'),
  )
    .map((a) => cleanPlainText(a.textContent ?? ''))
    .filter(Boolean);
  const characters =
    freeform.length > 0
      ? []
      : Array.from(doc.querySelectorAll('dd.character.tags a.tag, dd.character a'))
          .map((a) => cleanPlainText(a.textContent ?? ''))
          .filter(Boolean);

  const tags = Array.from(new Set([...freeform, ...characters])).slice(0, 12);

  return { title, author, summary, tags };
}

function buildChapter(
  title: string,
  html: string,
  sanitizer?: SanitizerInstance,
): ParsedHtmlChapter | null {
  const md = htmlToMarkdown(html, sanitizer);
  if (!md) return null;
  return {
    title: cleanTitle(title, 'Chapter'),
    contentMarkdown: md,
    rawSnapshot: md,
    wordCount: countWords(md),
  };
}

function extractAo3Chapters(
  doc: Document,
  sanitizer?: SanitizerInstance,
): ParsedHtmlChapter[] {
  const chapters: ParsedHtmlChapter[] = [];

  // Strategy 1: view_full_work div.chapter[id^="chapter-"]
  const chapterDivs = Array.from(doc.querySelectorAll('div.chapter[id^="chapter-"]'));
  if (chapterDivs.length > 0) {
    chapterDivs.forEach((div, idx) => {
      const headingEl = div.querySelector('h3.title a') ?? div.querySelector('h3.title');
      const bodyEl =
        div.querySelector('div.userstuff.module') ?? div.querySelector('div.userstuff');
      if (!bodyEl) return;
      const html = cleanNodeHtml(bodyEl, AO3_CHROME_SELECTORS);
      const chapter = buildChapter(
        headingEl?.textContent ?? `Chapter ${idx + 1}`,
        html,
        sanitizer,
      );
      if (chapter) chapters.push(chapter);
    });
    if (chapters.length > 0) return chapters;
  }

  // Strategy 2: AO3 downloaded HTML (#chapters.userstuff direct children .meta.group h2.heading + .userstuff sibling)
  const chaptersRoot = doc.querySelector('#chapters.userstuff, #chapters');
  if (chaptersRoot) {
    const children = Array.from(chaptersRoot.children);
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (!child.matches('.meta.group')) continue;
      const heading = child.querySelector('h2.heading');
      if (!heading) continue;

      let sibling: Element | null = children[i + 1] ?? null;
      let j = i + 1;
      while (sibling && !sibling.matches('.userstuff')) {
        if (sibling.matches('.meta.group')) {
          sibling = null;
          break;
        }
        j += 1;
        sibling = children[j] ?? null;
      }

      if (sibling) {
        const html = cleanNodeHtml(sibling, AO3_CHROME_SELECTORS);
        const chapter = buildChapter(
          heading.textContent ?? `Chapter ${chapters.length + 1}`,
          html,
          sanitizer,
        );
        if (chapter) chapters.push(chapter);
        i = j;
      }
    }
    if (chapters.length > 0) return chapters;
  }

  // Strategy 3: heading-pair fallback matching /^chapter\b/i + single-chapter #chapters .userstuff fallback
  const candidateHeadings = Array.from(doc.querySelectorAll('h2.heading, h3.title')).filter(
    (h) => /^chapter\b/i.test((h.textContent ?? '').trim()),
  );
  for (const heading of candidateHeadings) {
    let cursor: Element | null = heading.nextElementSibling;
    if (!cursor && heading.parentElement) {
      cursor = heading.parentElement.nextElementSibling;
    }
    let steps = 0;
    while (cursor && steps < 6) {
      if (cursor.matches('.userstuff')) break;
      const nested = cursor.querySelector('.userstuff');
      if (nested) {
        cursor = nested;
        break;
      }
      cursor = cursor.nextElementSibling;
      steps += 1;
    }
    if (cursor && cursor.matches('.userstuff')) {
      const html = cleanNodeHtml(cursor, AO3_CHROME_SELECTORS);
      const chapter = buildChapter(
        heading.textContent ?? `Chapter ${chapters.length + 1}`,
        html,
        sanitizer,
      );
      if (chapter) chapters.push(chapter);
    }
  }
  if (chapters.length > 0) return chapters;

  const singleUserstuff =
    doc.querySelector('#chapters .userstuff') ??
    doc.querySelector('#chapters.userstuff') ??
    doc.querySelector('div.userstuff');
  if (singleUserstuff) {
    const html = cleanNodeHtml(singleUserstuff, AO3_CHROME_SELECTORS);
    const chapter = buildChapter('Chapter 1', html, sanitizer);
    if (chapter) chapters.push(chapter);
  }

  return chapters;
}

export function parseHtmlDocument(
  rawHtml: string,
  options?: ParseHtmlOptions,
): ParsedHtmlResult {
  const parser = options?.parseHtml ?? defaultParseHtml;
  const fallbackTitle = cleanTitle(options?.fallbackTitle, 'Untitled import');
  const doc = parser(rawHtml);
  const ao3 = isAo3Markup(doc);

  if (ao3) {
    const locked = isAo3WorkLocked(doc);
    const meta = extractAo3Meta(doc, fallbackTitle);
    const chapters = locked ? [] : extractAo3Chapters(doc, options?.sanitizer);
    if (chapters.length > 0) {
      return {
        ...meta,
        chapters,
        isAo3: true,
        isLocked: false,
      };
    }
    if (locked) {
      return {
        ...meta,
        chapters: [],
        isAo3: true,
        isLocked: true,
      };
    }
  }

  // Non-AO3 HTML cleanup
  const titleEl = doc.querySelector('h1') ?? doc.querySelector('title');
  const title = cleanTitle(titleEl?.textContent, fallbackTitle);
  const authorMeta = cleanPlainText(
    doc.querySelector('meta[name="author"]')?.getAttribute('content') ?? '',
  );

  const rootEl =
    doc.querySelector('article') ?? doc.querySelector('main') ?? doc.body ?? doc.documentElement;
  const cleanedHtml = rootEl ? cleanNodeHtml(rootEl, GENERIC_CHROME_SELECTORS) : '';
  const md = htmlToMarkdown(cleanedHtml, options?.sanitizer);
  const finalMd =
    md ||
    decodeTextEntities(normalizeText(rootEl?.textContent ?? ''), {
      mode: 'markdown',
    }).trim();

  return {
    title,
    author: authorMeta || null,
    summary: null,
    tags: [],
    chapters: finalMd
      ? [
          {
            title: 'Chapter 1',
            contentMarkdown: finalMd,
            rawSnapshot: finalMd,
            wordCount: countWords(finalMd),
          },
        ]
      : [],
    isAo3: ao3,
    isLocked: false,
  };
}
