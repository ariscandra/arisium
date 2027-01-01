import * as cheerio from 'cheerio';
import type { AnyNode, Element as DomElement } from 'domhandler';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import {
  COVER_ACCENTS,
  pickRandomCoverAccent,
} from '@/lib/library/cover-utils';
import {
  cleanPlainText,
  decodeTextEntities,
  normalizeProseMarkdown,
} from '@/lib/text/clean-markdown';

export interface ServerImportedChapter {
  title: string;
  contentMarkdown: string;
  rawSnapshot: string;
  wordCount: number;
}

export interface ParsedServerHtmlResult {
  isAo3: boolean;
  isLocked: boolean;
  isAdultConsent: boolean;
  title: string;
  author: string | null;
  summary: string | null;
  tags: string[];
  chapters: ServerImportedChapter[];
}

export const SERVER_COVER_ACCENTS = COVER_ACCENTS;

const ALLOWED_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'blockquote',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'code',
  'pre',
  'a',
  'img',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'figure',
  'figcaption',
  'div',
  'span',
]);

const FORBIDDEN_TAG_SELECTOR =
  'script, style, noscript, iframe, object, embed, svg, form, button, input, select, textarea';

const AO3_CHROME_SELECTOR = [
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
  'h3.landmark.heading#work',
  '#work.landmark',
  FORBIDDEN_TAG_SELECTOR,
].join(', ');

const GENERIC_CHROME_SELECTOR = [
  'nav',
  'header',
  'footer',
  'aside',
  FORBIDDEN_TAG_SELECTOR,
].join(', ');

const MOJIBAKE_MAP: ReadonlyArray<readonly [string, string]> = [
  ['\u00e2\u20ac\u0153', '\u201c'],
  ['\u00e2\u20ac\u009d', '\u201d'],
  ['\u00e2\u20ac ', '\u201d '],
  ['\u00e2\u20ac\u2122', '\u2019'],
  ['\u00e2\u20ac\u02dc', '\u2018'],
  ['\u00e2\u20ac\u201d', '\u2014'],
  ['\u00e2\u20ac\u201c', '\u2013'],
  ['\u00e2\u20ac\u00a6', '\u2026'],
];

function repairMojibake(text: string): string {
  let out = text;
  for (const [bad, good] of MOJIBAKE_MAP) {
    if (out.includes(bad)) {
      out = out.split(bad).join(good);
    }
  }
  return out;
}

function normalizeText(text: string): string {
  const normalized = text
    .replace(/[\u200B\u200C\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\r\n?/g, '\n');
  return repairMojibake(normalized);
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function pickCoverAccent(
  recentAccents?: readonly string[],
  rng?: () => number,
): string {
  return pickRandomCoverAccent(recentAccents, rng);
}

const AO3_WORK_PATH_RE = /^\/works\/(\d+)(?:\/chapters\/\d+|\/navigate)?\/?$/;
const AO3_CHAPTER_LINK_RE = /^\/works\/(\d+)\/chapters\/(\d+)(?:$|[/?#])/;

export function isExactAo3Hostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'archiveofourown.org' || lower === 'www.archiveofourown.org';
}

export function extractAo3WorkId(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }
  if (!isExactAo3Hostname(parsed.hostname)) {
    return null;
  }
  const match = parsed.pathname.match(AO3_WORK_PATH_RE);
  return match ? match[1] : null;
}

export interface Ao3ChaptersMeta {
  published: number;
  expected: number | null;
  isComplete: boolean;
}

export function parseAo3ChaptersMeta(html: string): Ao3ChaptersMeta | null {
  const $ = cheerio.load(html);
  const rawText = $('dd.chapters').first().text().replace(/\s+/g, ' ').trim();
  if (!rawText) return null;
  const match = rawText.match(/^(\d+)\s*\/\s*(\d+|\?)$/);
  if (!match) return null;
  const published = Number.parseInt(match[1], 10);
  if (!Number.isFinite(published) || published < 1) return null;
  if (match[2] === '?') {
    return { published, expected: null, isComplete: false };
  }
  const expected = Number.parseInt(match[2], 10);
  if (!Number.isFinite(expected) || expected < 1) {
    return { published, expected: null, isComplete: false };
  }
  return {
    published,
    expected,
    isComplete: published >= expected,
  };
}

export interface Ao3NavigateChapterLink {
  chapterId: string;
  title: string;
}

export function parseAo3NavigateLinks(
  html: string,
  workId: string,
): Ao3NavigateChapterLink[] {
  const $ = cheerio.load(html);
  const links: Ao3NavigateChapterLink[] = [];
  const seen = new Set<string>();

  $('ol.chapter.index.group li a[href*="/chapters/"]').each((_idx, el) => {
    const rawHref = ($(el).attr('href') ?? '').trim();
    if (!rawHref) return;

    let pathPart = rawHref;
    if (/^https?:\/\//i.test(rawHref)) {
      try {
        const parsed = new URL(rawHref);
        if (!isExactAo3Hostname(parsed.hostname)) return;
        pathPart = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      } catch {
        return;
      }
    }

    const match = pathPart.match(AO3_CHAPTER_LINK_RE);
    if (!match || match[1] !== workId) return;
    const chapterId = match[2];
    if (seen.has(chapterId)) return;
    seen.add(chapterId);

    const rawTitle = cleanPlainText($(el).text().replace(/\s+/g, ' '));
    links.push({
      chapterId,
      title: rawTitle || `Chapter ${links.length + 1}`,
    });
  });

  return links;
}

function cleanTitle(raw: string | null | undefined, fallback: string): string {
  const cleaned = cleanPlainText(raw ?? '')
    .replace(/\s+/g, ' ')
    .replace(/:\s*$/, '')
    .trim();
  return cleaned || cleanPlainText(fallback) || fallback;
}

function isSafeUrl(raw: string, allowMailto: boolean): boolean {
  const stripped = raw.replace(/[\u0000-\u0020]+/g, '').trim();
  if (!stripped) return false;

  if (
    stripped.startsWith('#') ||
    stripped.startsWith('/') ||
    stripped.startsWith('./') ||
    stripped.startsWith('../')
  ) {
    // Reject protocol-relative URLs starting with //
    if (stripped.startsWith('//')) return false;
    return true;
  }

  const lower = stripped.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:')
  ) {
    return false;
  }

  const schemeMatch = lower.match(/^([a-z][a-z0-9+.-]*):/);
  if (!schemeMatch) {
    // Relative path without scheme
    return true;
  }

  const scheme = schemeMatch[1];
  if (scheme === 'http' || scheme === 'https') return true;
  if (allowMailto && scheme === 'mailto') return true;
  return false;
}

export function normalizeAo3Url(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return rawUrl;
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'archiveofourown.org' && host !== 'www.archiveofourown.org') {
    return rawUrl;
  }

  const match = parsed.pathname.match(/^\/works\/(\d+)(?:\/chapters\/\d+)?\/?$/);
  if (!match) {
    return rawUrl;
  }

  const workId = match[1];
  const canonical = new URL(`https://archiveofourown.org/works/${workId}`);

  // Preserve non-conflicting safe params while enforcing full-work & adult flags.
  parsed.searchParams.forEach((value, key) => {
    const lowerKey = key.toLowerCase();
    if (lowerKey === 'view_full_work' || lowerKey === 'view_adult') return;
    canonical.searchParams.append(key, value);
  });
  canonical.searchParams.set('view_full_work', 'true');
  canonical.searchParams.set('view_adult', 'true');

  return canonical.toString();
}

export function isCloudflareChallenge(html: string): boolean {
  const lower = html.toLowerCase();
  return (
    lower.includes('cf-browser-verification') ||
    lower.includes('just a moment...') ||
    lower.includes('checking your browser before accessing') ||
    lower.includes('attention required! | cloudflare') ||
    lower.includes('enable javascript and cookies to continue')
  );
}

export function sanitizeServerHtml(dirtyHtml: string): string {
  const $ = cheerio.load(dirtyHtml, null, false);

  // Drop dangerous / non-content tags completely along with their subtrees.
  $(FORBIDDEN_TAG_SELECTOR).remove();

  // Strip HTML comments.
  $('*')
    .contents()
    .each((_idx, node) => {
      if (node.type === 'comment') {
        $(node).remove();
      }
    });

  // Collect elements in bottom-up order so unwrapping non-allowlisted tags never invalidates children.
  const allElements = $('*').toArray().reverse();
  for (const el of allElements) {
    if (el.type !== 'tag') continue;
    const domEl = el as DomElement;
    const tagName = domEl.tagName.toLowerCase();

    if (!ALLOWED_TAGS.has(tagName)) {
      $(domEl).replaceWith($(domEl).contents());
      continue;
    }

    const attrs = domEl.attribs ?? {};
    for (const attrName of Object.keys(attrs)) {
      const lowerAttr = attrName.toLowerCase();
      if (lowerAttr.startsWith('on') || lowerAttr === 'style') {
        $(domEl).removeAttr(attrName);
        continue;
      }

      if (tagName === 'a' && lowerAttr === 'href') {
        const val = attrs[attrName] ?? '';
        if (!isSafeUrl(val, true)) {
          $(domEl).removeAttr(attrName);
        }
        continue;
      }

      if (tagName === 'img' && lowerAttr === 'src') {
        const val = attrs[attrName] ?? '';
        if (!isSafeUrl(val, false)) {
          $(domEl).removeAttr(attrName);
        }
        continue;
      }

      if (tagName === 'img' && lowerAttr === 'alt') {
        continue;
      }

      $(domEl).removeAttr(attrName);
    }
  }

  return $.html();
}

const EMPHASIS_TAGS = new Set(['EM', 'I']);
const STRONG_TAGS = new Set(['STRONG', 'B']);

interface MinimalDomNode {
  nodeType: number;
  nodeName: string;
  nodeValue: string | null;
  textContent: string | null;
  previousSibling: MinimalDomNode | null;
  nextSibling: MinimalDomNode | null;
  flankingWhitespace?: { leading: string; trailing: string };
}

function findAdjacentSameGroup(
  node: MinimalDomNode,
  group: ReadonlySet<string>,
  direction: 'prev' | 'next',
): MinimalDomNode | null {
  let cursor = direction === 'prev' ? node.previousSibling : node.nextSibling;
  while (cursor) {
    if (cursor.nodeType === 8) {
      cursor = direction === 'prev' ? cursor.previousSibling : cursor.nextSibling;
      continue;
    }
    if (cursor.nodeType === 3) {
      if ((cursor.nodeValue ?? '') === '') {
        cursor = direction === 'prev' ? cursor.previousSibling : cursor.nextSibling;
        continue;
      }
      return null;
    }
    if (cursor.nodeType === 1) {
      const tag = cursor.nodeName.toUpperCase();
      if (group.has(tag)) {
        if ((cursor.textContent ?? '').trim() === '') {
          cursor = direction === 'prev' ? cursor.previousSibling : cursor.nextSibling;
          continue;
        }
        return cursor;
      }
      return null;
    }
    return null;
  }
  return null;
}

function formatInlineDelimiter(
  content: string,
  node: unknown,
  delimiter: string,
  group: ReadonlySet<string>,
): string {
  const leadingRaw = content.match(/^[ \t\r\n\u00A0\u3000]+/)?.[0] ?? '';
  const trailingRaw = content.match(/[ \t\r\n\u00A0\u3000]+$/)?.[0] ?? '';
  const core = content.slice(leadingRaw.length, content.length - trailingRaw.length);
  if (!core) return '';

  const leading = leadingRaw.replace(/\u00A0/g, ' ');
  const trailing = trailingRaw.replace(/\u00A0/g, ' ');

  const domNode = node as MinimalDomNode;
  const prevSame = findAdjacentSameGroup(domNode, group, 'prev');
  const nextSame = findAdjacentSameGroup(domNode, group, 'next');

  const selfStartsWithWs = Boolean(
    leading ||
      domNode.flankingWhitespace?.leading ||
      /^[ \t\r\n\u00A0\u3000]/.test(domNode.textContent ?? ''),
  );
  const selfEndsWithWs = Boolean(
    trailing ||
      domNode.flankingWhitespace?.trailing ||
      /[ \t\r\n\u00A0\u3000]$/.test(domNode.textContent ?? ''),
  );

  const prevEndsWithWs = prevSame
    ? /[ \t\r\n\u00A0\u3000]$/.test(prevSame.textContent ?? '')
    : false;
  const nextStartsWithWs = nextSame
    ? /^[ \t\r\n\u00A0\u3000]/.test(nextSame.textContent ?? '')
    : false;

  const mergeWithPrev = Boolean(prevSame) && !selfStartsWithWs && !prevEndsWithWs;
  const mergeWithNext = Boolean(nextSame) && !selfEndsWithWs && !nextStartsWithWs;

  if (core.includes('\n\n')) {
    const parts = core.split(/(\n{2,})/);
    const lastNonSepIdx = parts.length - 1;
    const wrapped = parts
      .map((part, idx) => {
        if (/^\n{2,}$/.test(part)) return part;
        const trimmedPart = part.trim();
        if (!trimmedPart) return '';
        const open = idx === 0 && mergeWithPrev ? '' : delimiter;
        const close = idx === lastNonSepIdx && mergeWithNext ? '' : delimiter;
        return `${open}${trimmedPart}${close}`;
      })
      .join('');
    return `${leading}${wrapped}${trailing}`;
  }

  const open = mergeWithPrev ? '' : delimiter;
  const close = mergeWithNext ? '' : delimiter;
  return `${leading}${open}${core}${close}${trailing}`;
}

function createTurndown(): TurndownService {
  const service = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
  });
  service.use(gfm);
  service.addRule('proseParagraph', {
    filter: 'p',
    replacement(content) {
      const cleaned = content.replace(/(^|\n)[ \t\u00A0\u3000]+/g, '$1');
      return `\n\n${cleaned}\n\n`;
    },
  });
  service.addRule('proseEmphasis', {
    filter: ['em', 'i'],
    replacement(content, node, options) {
      return formatInlineDelimiter(
        content,
        node,
        options.emDelimiter ?? '*',
        EMPHASIS_TAGS,
      );
    },
  });
  service.addRule('proseStrong', {
    filter: ['strong', 'b'],
    replacement(content, node, options) {
      return formatInlineDelimiter(
        content,
        node,
        options.strongDelimiter ?? '**',
        STRONG_TAGS,
      );
    },
  });
  service.remove([
    'script',
    'style',
    'noscript',
    'iframe',
    'object',
    'embed',
    'form',
    'input',
    'select',
    'textarea',
    'button',
  ]);
  return service;
}

function serverHtmlToMarkdown(dirtyHtml: string): string {
  const safeHtml = sanitizeServerHtml(dirtyHtml);
  try {
    const td = createTurndown();
    const md = td.turndown(safeHtml);
    const decoded = decodeTextEntities(normalizeText(md), { mode: 'markdown' });
    return normalizeProseMarkdown(decoded)
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } catch {
    const $ = cheerio.load(safeHtml, null, false);
    const fallback = decodeTextEntities(normalizeText($.text()), { mode: 'markdown' });
    return normalizeProseMarkdown(fallback)
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
}

function cleanElementHtml(
  $: cheerio.CheerioAPI,
  node: AnyNode,
  chromeSelector: string,
): string {
  const clone = $(node).clone();
  clone.find(chromeSelector).remove();
  return clone.html() ?? '';
}

function buildChapter(
  title: string,
  dirtyHtml: string,
): ServerImportedChapter | null {
  const md = serverHtmlToMarkdown(dirtyHtml);
  if (!md) return null;
  return {
    title: cleanTitle(title, 'Chapter'),
    contentMarkdown: md,
    rawSnapshot: md,
    wordCount: countWords(md),
  };
}

function getFallbackTitle(finalUrl: string): string {
  try {
    return new URL(finalUrl).hostname.replace(/^www\./, '') || 'Imported article';
  } catch {
    return 'Imported article';
  }
}

function isAo3Page($: cheerio.CheerioAPI, finalUrl: string): boolean {
  try {
    const host = new URL(finalUrl).hostname.toLowerCase();
    if (host === 'archiveofourown.org' || host.endsWith('.archiveofourown.org')) {
      return true;
    }
  } catch {
    // Fall back to markup inspection
  }

  return (
    $('#chapters.userstuff, #chapters .userstuff, #workskin').length > 0 ||
    $('div.chapter[id^="chapter-"]').length > 0 ||
    $('dl.work.meta, .preface.group h2.title').length > 0
  );
}

function extractAo3Metadata(
  $: cheerio.CheerioAPI,
  fallbackTitle: string,
): { title: string; author: string | null; summary: string | null; tags: string[] } {
  const titleText =
    $('.preface.group h2.title').first().text() ||
    $('h2.title.heading').first().text() ||
    $('#preface h1').first().text() ||
    $('title').first().text();
  const title = cleanTitle(titleText, fallbackTitle);

  const authorSet = new Set<string>();
  $('.preface.group h3.byline a[rel="author"], h3.byline a, .byline a').each((_i, el) => {
    const text = cleanPlainText($(el).text());
    if (text) authorSet.add(text);
  });
  const author =
    authorSet.size > 0
      ? Array.from(authorSet).join(', ')
      : cleanPlainText($('.byline').first().text().replace(/^by\s+/i, '')) || null;

  const summaryRaw = $(
    '.preface.group .summary blockquote.userstuff, .summary blockquote, .summary .userstuff',
  )
    .first()
    .text();
  const summary = cleanPlainText(summaryRaw.replace(/\s+/g, ' ')) || null;

  const tagSet = new Set<string>();
  $('dd.freeform.tags a.tag, dd.freeform a').each((_i, el) => {
    const text = cleanPlainText($(el).text());
    if (text) tagSet.add(text);
  });
  if (tagSet.size === 0) {
    $('dd.character.tags a.tag, dd.character a').each((_i, el) => {
      const text = cleanPlainText($(el).text());
      if (text) tagSet.add(text);
    });
  }
  const tags = Array.from(tagSet).slice(0, 12);

  return { title, author, summary, tags };
}

export function extractAo3Chapters($: cheerio.CheerioAPI): ServerImportedChapter[] {
  const chapters: ServerImportedChapter[] = [];

  // Strategy 1: view_full_work div.chapter[id^="chapter-"]
  const chapterDivs = $('div.chapter[id^="chapter-"]').toArray();
  if (chapterDivs.length > 0) {
    chapterDivs.forEach((div, idx) => {
      const el = $(div);
      const headingText =
        el.find('h3.title a').first().text() ||
        el.find('h3.title').first().text() ||
        `Chapter ${idx + 1}`;
      const bodyNode = el.find('div.userstuff.module').first().get(0)
        ?? el.find('div.userstuff').first().get(0);
      if (!bodyNode) return;
      const html = cleanElementHtml($, bodyNode, AO3_CHROME_SELECTOR);
      const chapter = buildChapter(headingText, html);
      if (chapter) chapters.push(chapter);
    });
    if (chapters.length > 0) return chapters;
  }

  // Strategy 2: AO3 exported HTML (#chapters direct children .meta.group + .userstuff sibling)
  const chaptersRoot = $('#chapters.userstuff, #chapters').first();
  if (chaptersRoot.length > 0) {
    const children = chaptersRoot.children().toArray();
    for (let i = 0; i < children.length; i += 1) {
      const child = $(children[i]);
      if (!child.is('.meta.group')) continue;
      const heading = child.find('h2.heading').first();
      if (heading.length === 0) continue;

      let j = i + 1;
      let sibling = children[j] ? $(children[j]) : null;
      while (sibling && !sibling.is('.userstuff')) {
        if (sibling.is('.meta.group')) {
          sibling = null;
          break;
        }
        j += 1;
        sibling = children[j] ? $(children[j]) : null;
      }

      if (sibling && sibling.get(0)) {
        const html = cleanElementHtml($, sibling.get(0)!, AO3_CHROME_SELECTOR);
        const chapter = buildChapter(
          heading.text() || `Chapter ${chapters.length + 1}`,
          html,
        );
        if (chapter) chapters.push(chapter);
        i = j;
      }
    }
    if (chapters.length > 0) return chapters;
  }

  // Strategy 3: heading-pair fallback matching /^chapter\b/i
  const headings = $('h2.heading, h3.title')
    .toArray()
    .filter((h) => /^chapter\b/i.test($(h).text().trim()));
  for (const heading of headings) {
    const hEl = $(heading);
    let cursor = hEl.next();
    if (cursor.length === 0 && hEl.parent().length > 0) {
      cursor = hEl.parent().next();
    }
    let steps = 0;
    let bodyNode: AnyNode | null = null;
    while (cursor.length > 0 && steps < 6) {
      if (cursor.is('.userstuff')) {
        bodyNode = cursor.get(0) ?? null;
        break;
      }
      const nested = cursor.find('.userstuff').first();
      if (nested.length > 0) {
        bodyNode = nested.get(0) ?? null;
        break;
      }
      cursor = cursor.next();
      steps += 1;
    }
    if (bodyNode) {
      const html = cleanElementHtml($, bodyNode, AO3_CHROME_SELECTOR);
      const chapter = buildChapter(
        hEl.text() || `Chapter ${chapters.length + 1}`,
        html,
      );
      if (chapter) chapters.push(chapter);
    }
  }
  if (chapters.length > 0) return chapters;

  // Single-chapter fallback
  const singleNode =
    $('#chapters .userstuff').first().get(0) ??
    $('#chapters.userstuff').first().get(0) ??
    $('div.userstuff').first().get(0);
  if (singleNode) {
    const html = cleanElementHtml($, singleNode, AO3_CHROME_SELECTOR);
    const chapter = buildChapter('Chapter 1', html);
    if (chapter) chapters.push(chapter);
  }

  return chapters;
}

export function parseServerHtml(
  html: string,
  finalUrl: string,
): ParsedServerHtmlResult {
  const $ = cheerio.load(html);
  const fallbackTitle = getFallbackTitle(finalUrl);
  const ao3 = isAo3Page($, finalUrl);

  if (ao3) {
    const hasChapterContent =
      $('div#chapters .userstuff, #chapters.userstuff, div.chapter[id^="chapter-"] .userstuff, div.userstuff').length > 0;
    const bodyLower = $('body').text().toLowerCase();

    const isLocked =
      !hasChapterContent &&
      ($('.locked').length > 0 ||
        bodyLower.includes('this work is only available to registered users') ||
        bodyLower.includes('locked work'));

    const isAdultConsent =
      !hasChapterContent &&
      !isLocked &&
      ($('p.caution').length > 0 ||
        $('a[href*="view_adult=true"]').length > 0 ||
        bodyLower.includes('this work could have adult content'));

    const meta = extractAo3Metadata($, fallbackTitle);

    if (isLocked) {
      return {
        isAo3: true,
        isLocked: true,
        isAdultConsent: false,
        ...meta,
        chapters: [],
      };
    }

    if (isAdultConsent) {
      return {
        isAo3: true,
        isLocked: false,
        isAdultConsent: true,
        ...meta,
        chapters: [],
      };
    }

    const chapters = extractAo3Chapters($);
    if (chapters.length > 0) {
      return {
        isAo3: true,
        isLocked: false,
        isAdultConsent: false,
        ...meta,
        chapters,
      };
    }
  }

  // Generic article extraction
  const ogTitle = $('meta[property="og:title"]').attr('content');
  const h1Title = $('h1').first().text();
  const docTitle = $('title').first().text();
  const title = cleanTitle(ogTitle || h1Title || docTitle, fallbackTitle);

  const author =
    cleanPlainText(
      $('meta[name="author"]').attr('content') ||
        $('meta[property="article:author"]').attr('content') ||
        '',
    ) || null;

  const summary =
    cleanPlainText(
      $('meta[property="og:description"]').attr('content') ||
        $('meta[name="description"]').attr('content') ||
        '',
    ) || null;

  const rootNode =
    $('article').first().get(0) ??
    $('main').first().get(0) ??
    $('[role="main"]').first().get(0) ??
    $('body').first().get(0) ??
    $.root().get(0);

  const cleanedHtml = rootNode ? cleanElementHtml($, rootNode, GENERIC_CHROME_SELECTOR) : '';
  const md = serverHtmlToMarkdown(cleanedHtml);
  const finalMd =
    md ||
    decodeTextEntities(normalizeText($(rootNode ?? '').text()), {
      mode: 'markdown',
    }).trim();

  return {
    isAo3: ao3,
    isLocked: false,
    isAdultConsent: false,
    title,
    author,
    summary,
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
  };
}
