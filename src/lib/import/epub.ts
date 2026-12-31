import JSZip from 'jszip';
import {
  countWords,
  htmlToMarkdown,
  type SanitizerInstance,
} from '@/lib/import/sanitize';
import { cleanPlainText } from '@/lib/text/clean-markdown';

export interface EpubImportOptions {
  parseHtml?: (html: string) => Document;
  parseXml?: (xml: string) => Document;
  sanitizer?: SanitizerInstance;
}

export interface EpubImportResult {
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
  return name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Untitled book';
}

function defaultParseXml(xml: string): Document {
  if (typeof DOMParser === 'undefined') {
    throw new Error('parseXml must be provided outside the browser environment');
  }
  return new DOMParser().parseFromString(xml, 'application/xml');
}

function defaultParseHtml(html: string): Document {
  if (typeof DOMParser === 'undefined') {
    throw new Error('parseHtml must be provided outside the browser environment');
  }
  return new DOMParser().parseFromString(html, 'text/html');
}

function resolveZipPath(baseDir: string, rawHref: string): string | null {
  const withoutHash = rawHref.split('#')[0]?.split('?')[0] ?? '';
  let decoded = withoutHash;
  try {
    decoded = decodeURIComponent(withoutHash);
  } catch {
    decoded = withoutHash;
  }
  const combined = baseDir ? `${baseDir}/${decoded}` : decoded;
  const parts = combined.replace(/\\/g, '/').split('/');
  const resolved: string[] = [];

  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (resolved.length === 0) return null; // Reject traversal above zip root
      resolved.pop();
      continue;
    }
    resolved.push(part);
  }

  return resolved.length > 0 ? resolved.join('/') : null;
}

function findZipEntry(zip: JSZip, path: string): JSZip.JSZipObject | null {
  const exact = zip.file(path);
  if (exact) return exact;
  const lower = path.toLowerCase();
  const match = Object.keys(zip.files).find(
    (name) => !zip.files[name].dir && name.toLowerCase() === lower,
  );
  return match ? zip.file(match) : null;
}

function getElementsByLocalName(doc: Document, localName: string): Element[] {
  const all = Array.from(doc.getElementsByTagName('*'));
  const target = localName.toLowerCase();
  return all.filter((el) => {
    const name = (el.localName || el.tagName).toLowerCase();
    return name === target || name.endsWith(`:${target}`);
  });
}

function extractChapterHtml(rawXhtml: string, parseHtml: (html: string) => Document): {
  title: string | null;
  html: string;
} {
  const doc = parseHtml(rawXhtml);
  const titleEl =
    doc.querySelector('h1') ??
    doc.querySelector('h2') ??
    doc.querySelector('title');
  const title =
    cleanPlainText((titleEl?.textContent ?? '').replace(/\s+/g, ' ')) || null;

  const body = doc.body ?? doc.documentElement;
  if (!body) return { title, html: '' };
  const clone = body.cloneNode(true) as Element;
  clone.querySelectorAll('script, style, noscript, nav').forEach((n) => n.remove());
  return { title, html: clone.innerHTML };
}

export async function importEpubBuffer(
  arrayBuffer: ArrayBuffer,
  fileName: string,
  options?: EpubImportOptions,
): Promise<EpubImportResult> {
  const parseXml = options?.parseXml ?? defaultParseXml;
  const parseHtml = options?.parseHtml ?? defaultParseHtml;
  const zip = await JSZip.loadAsync(arrayBuffer);

  const containerFile = findZipEntry(zip, 'META-INF/container.xml');
  if (!containerFile) {
    throw new Error('EPUB is missing META-INF/container.xml.');
  }

  const containerXml = await containerFile.async('string');
  const containerDoc = parseXml(containerXml);
  const rootfile = getElementsByLocalName(containerDoc, 'rootfile')[0];
  const opfPath = rootfile?.getAttribute('full-path')?.trim();
  if (!opfPath) {
    throw new Error('EPUB container does not reference an OPF package file.');
  }

  const opfFile = findZipEntry(zip, opfPath);
  if (!opfFile) {
    throw new Error(`EPUB package file not found: ${opfPath}`);
  }

  const opfDir = opfPath.includes('/')
    ? opfPath.slice(0, opfPath.lastIndexOf('/'))
    : '';
  const opfXml = await opfFile.async('string');
  const opfDoc = parseXml(opfXml);

  const titleEl = getElementsByLocalName(opfDoc, 'title')[0];
  const creatorEls = getElementsByLocalName(opfDoc, 'creator');
  const descriptionEl = getElementsByLocalName(opfDoc, 'description')[0];
  const subjectEls = getElementsByLocalName(opfDoc, 'subject');

  const title =
    cleanPlainText((titleEl?.textContent ?? '').replace(/\s+/g, ' ')) ||
    cleanPlainText(stripExtension(fileName));
  const authors = creatorEls
    .map((el) => cleanPlainText(el.textContent ?? ''))
    .filter(Boolean);
  const author = authors.length > 0 ? Array.from(new Set(authors)).join(', ') : null;
  const summary =
    cleanPlainText((descriptionEl?.textContent ?? '').replace(/\s+/g, ' ')) || null;
  const tags = Array.from(
    new Set(
      subjectEls
        .map((el) => cleanPlainText(el.textContent ?? ''))
        .filter(Boolean),
    ),
  ).slice(0, 12);

  // Build manifest map: id -> { href, mediaType }
  const manifest = new Map<string, { href: string; mediaType: string }>();
  for (const item of getElementsByLocalName(opfDoc, 'item')) {
    const id = item.getAttribute('id')?.trim();
    const href = item.getAttribute('href')?.trim();
    const mediaType = (item.getAttribute('media-type') ?? '').toLowerCase();
    if (id && href) {
      manifest.set(id, { href, mediaType });
    }
  }

  const spineIds = getElementsByLocalName(opfDoc, 'itemref')
    .map((ref) => ref.getAttribute('idref')?.trim() ?? '')
    .filter(Boolean);

  const chapters: EpubImportResult['chapters'] = [];

  for (const idref of spineIds) {
    const entry = manifest.get(idref);
    if (!entry) continue;
    const isHtmlLike =
      entry.mediaType.includes('html') ||
      entry.mediaType.includes('xml') ||
      /\.(xhtml|html?|xml)$/i.test(entry.href);
    if (!isHtmlLike) continue;

    const resolved = resolveZipPath(opfDir, entry.href);
    if (!resolved) continue;
    const chapterFile = findZipEntry(zip, resolved);
    if (!chapterFile) continue;

    const rawXhtml = await chapterFile.async('string');
    const extracted = extractChapterHtml(rawXhtml, parseHtml);
    const md = htmlToMarkdown(extracted.html, options?.sanitizer);
    if (!md) continue;

    chapters.push({
      title: extracted.title || `Chapter ${chapters.length + 1}`,
      contentMarkdown: md,
      rawSnapshot: md,
      wordCount: countWords(md),
    });
  }

  return {
    title,
    author,
    summary,
    tags,
    chapters,
  };
}
