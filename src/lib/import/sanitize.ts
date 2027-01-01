import DOMPurify from 'dompurify';
import { Marked } from 'marked';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import {
  COVER_ACCENTS,
  COVER_ACCENT_HEX,
  getCoverColors,
  type CoverAccent,
} from '@/lib/library/cover-utils';
import {
  decodeTextEntities,
  normalizeProseMarkdown,
} from '@/lib/text/clean-markdown';
import type { DocumentChapter, LibraryItem } from '@/lib/types';

export { COVER_ACCENTS, COVER_ACCENT_HEX, getCoverColors, type CoverAccent };

export interface SanitizerInstance {
  sanitize: (dirty: string, config?: Record<string, unknown>) => string;
}

const FORBID_TAGS = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'form',
  'input',
  'textarea',
  'button',
];

const FORBID_ATTR = [
  'onerror',
  'onload',
  'onclick',
  'onmouseover',
  'onfocus',
  'onblur',
];

const SANITIZE_CONFIG: Record<string, unknown> = {
  FORBID_TAGS,
  FORBID_ATTR,
  ALLOW_UNKNOWN_PROTOCOLS: false,
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
};

/**
 * Exact multi-byte mojibake sequences only.
 * Never strips standalone accented Latin characters (valid French, Portuguese, Vietnamese UTF-8).
 */
const MOJIBAKE_MAP: ReadonlyArray<readonly [string, string]> = [
  ['\u00e2\u20ac\u0153', '\u201c'], // â€œ -> “
  ['\u00e2\u20ac\u009d', '\u201d'], // â€ -> ”
  ['\u00e2\u20ac ', '\u201d '],     // â€  -> ” 
  ['\u00e2\u20ac\u2122', '\u2019'], // â€™ -> ’
  ['\u00e2\u20ac\u02dc', '\u2018'], // â€˜ -> ‘
  ['\u00e2\u20ac\u201d', '\u2014'], // â€” -> —
  ['\u00e2\u20ac\u201c', '\u2013'], // â€“ -> –
  ['\u00e2\u20ac\u00a6', '\u2026'], // â€¦ -> …
];

export function repairMojibake(text: string): string {
  let out = text;
  for (const [bad, good] of MOJIBAKE_MAP) {
    if (out.includes(bad)) {
      out = out.split(bad).join(good);
    }
  }
  return out;
}

export function normalizeText(text: string): string {
  const normalized = text
    .replace(/[\u200B\u200C\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\r\n?/g, '\n');
  return repairMojibake(normalized);
}

function resolveSanitizer(sanitizer?: SanitizerInstance): SanitizerInstance | null {
  if (sanitizer) return sanitizer;
  if (typeof window !== 'undefined') {
    return DOMPurify as unknown as SanitizerInstance;
  }
  return null;
}

function stripDangerousProtocolAttrs(html: string): string {
  return html.replace(
    /\s(href|src|xlink:href|formaction)\s*=\s*(?:"\s*(?:javascript|vbscript|data):[^"]*"|'\s*(?:javascript|vbscript|data):[^']*'|(?:javascript|vbscript|data):[^\s>]+)/gi,
    '',
  );
}

function stripTagsPlainFallback(html: string): string {
  return html
    .replace(/<(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function sanitizeHtml(
  dirtyHtml: string,
  sanitizer?: SanitizerInstance,
): string {
  const active = resolveSanitizer(sanitizer);
  if (!active) {
    throw new Error(
      'sanitizeHtml requires a DOMPurify instance when running outside the browser',
    );
  }
  const cleaned = active.sanitize(dirtyHtml, SANITIZE_CONFIG);
  return stripDangerousProtocolAttrs(String(cleaned));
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
  service.remove(['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'textarea', 'button']);
  return service;
}

export function htmlToMarkdown(
  dirtyHtml: string,
  sanitizer?: SanitizerInstance,
): string {
  const safeHtml = sanitizeHtml(dirtyHtml, sanitizer);
  try {
    const td = createTurndown();
    const md = td.turndown(safeHtml);
    const decoded = decodeTextEntities(normalizeText(md), { mode: 'markdown' });
    return normalizeProseMarkdown(decoded)
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } catch {
    const fallback = decodeTextEntities(
      normalizeText(stripTagsPlainFallback(safeHtml)),
      { mode: 'markdown' },
    );
    return normalizeProseMarkdown(fallback).trim();
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isSafeRenderHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    );
  } catch {
    return false;
  }
}

function createSafeMarked(): Marked {
  const instance = new Marked({
    gfm: true,
    breaks: false,
  });

  instance.use({
    tokenizer: {
      // Disable CommonMark 4-space/tab indented code blocks so indented book prose
      // never renders inside <pre><code>; fenced code blocks (``` / ~~~) remain intact.
      code() {
        return undefined;
      },
    },
    renderer: {
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        const rawHref = href ?? '';
        if (!isSafeRenderHref(rawHref)) {
          return text;
        }
        const isExternal = /^https?:\/\//i.test(rawHref.trim());
        const titleAttr = title ? ` title="${escapeHtmlAttr(title)}"` : '';
        const extAttrs = isExternal
          ? ' target="_blank" rel="noopener noreferrer"'
          : '';
        return `<a href="${escapeHtmlAttr(rawHref)}"${titleAttr}${extAttrs}>${text}</a>`;
      },
      image({ href, title, text }) {
        const rawHref = href ?? '';
        if (!isSafeRenderHref(rawHref) || !/^https?:\/\//i.test(rawHref.trim())) {
          return escapeHtmlAttr(text ?? '');
        }
        const titleAttr = title ? ` title="${escapeHtmlAttr(title)}"` : '';
        return `<img src="${escapeHtmlAttr(rawHref)}" alt="${escapeHtmlAttr(text ?? '')}"${titleAttr} loading="lazy" />`;
      },
    },
  });

  return instance;
}

const markedInstance = createSafeMarked();

export function renderMarkdownToSafeHtml(
  markdown: string,
  sanitizer?: SanitizerInstance,
): string {
  const normalized = normalizeProseMarkdown(markdown ?? '');
  const rendered = markedInstance.parse(normalized, { async: false });
  const sanitized = sanitizeHtml(typeof rendered === 'string' ? rendered : '', sanitizer);

  // Enforce rel="noopener noreferrer" target="_blank" on any external link that survived raw HTML inside Markdown
  return sanitized.replace(/<a\b([^>]*)>/gi, (match, attrs: string) => {
    const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const href = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? '').trim();
    if (!isSafeRenderHref(href)) {
      return '<a>';
    }
    if (!/^https?:\/\//i.test(href)) {
      return match;
    }
    let nextAttrs = attrs
      .replace(/\s*\btarget\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s*\brel\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    nextAttrs = `${nextAttrs} target="_blank" rel="noopener noreferrer"`;
    return `<a${nextAttrs}>`;
  });
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function formatWordCount(words: number): string {
  const n = Math.max(0, Math.round(words));
  if (n >= 1000) {
    const k = n / 1000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}k words`;
  }
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'word' : 'words'}`;
}

export function formatReadingTime(
  wordCount: number,
  remainingRatio = 1,
  wpm = 240,
): string {
  const safeWords = Math.max(0, Number.isFinite(wordCount) ? wordCount : 0);
  const safeRatio = Math.min(
    1,
    Math.max(0, Number.isFinite(remainingRatio) ? remainingRatio : 1),
  );
  const safeWpm = Number.isFinite(wpm) && wpm > 0 ? wpm : 240;
  const effectiveWords = safeWords * safeRatio;
  if (effectiveWords <= 0) return '0 min';
  const totalMinutes = Math.max(1, Math.round(effectiveWords / safeWpm));
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

export function buildMarkdownExport(
  doc: Pick<LibraryItem, 'title' | 'author' | 'tags' | 'sourceUrl' | 'wordCount'>,
  chapters: Array<Pick<DocumentChapter, 'chapterIndex' | 'title' | 'contentMarkdown'>>,
): string {
  const lines: string[] = ['---'];
  lines.push(`title: "${doc.title.replace(/"/g, '\\"')}"`);
  if (doc.author) lines.push(`author: "${doc.author.replace(/"/g, '\\"')}"`);
  if (doc.sourceUrl) lines.push(`source: "${doc.sourceUrl.replace(/"/g, '\\"')}"`);
  if (doc.tags.length > 0) {
    lines.push(`tags: [${doc.tags.map((t) => `"${t.replace(/"/g, '\\"')}"`).join(', ')}]`);
  }
  lines.push(`words: ${doc.wordCount}`);
  lines.push('---', '');

  const ordered = [...chapters].sort((a, b) => a.chapterIndex - b.chapterIndex);
  if (ordered.length === 1) {
    lines.push(`# ${doc.title}`, '', ordered[0].contentMarkdown.trim(), '');
    return lines.join('\n');
  }

  lines.push(`# ${doc.title}`);
  if (doc.author) lines.push('', `*by ${doc.author}*`);
  lines.push('');

  for (const ch of ordered) {
    lines.push('---', '', `## ${ch.title}`, '', ch.contentMarkdown.trim(), '');
  }

  return lines.join('\n');
}
