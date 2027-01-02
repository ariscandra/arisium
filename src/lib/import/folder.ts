import { countWords, normalizeText } from '@/lib/import/sanitize';
import { pickRandomCoverAccent } from '@/lib/library/cover-utils';
import {
  cleanPlainText,
  normalizeProseMarkdown,
} from '@/lib/text/clean-markdown';
import type { ImportedBook, ImportedChapter } from '@/lib/import';

export interface FolderFileInput {
  relativePath: string;
  name: string;
  content: string;
}

export interface ClassifiedFolderFile {
  relativePath: string;
  name: string;
  includedByDefault: boolean;
  skipReason: string | null;
  chapterTitle: string;
  bodyMarkdown: string;
  wordCount: number;
  sortRank: number;
  sortSubNumber: number;
}

export interface FolderImportPreview {
  rootFolderName: string | null;
  title: string;
  author: string | null;
  summary: string | null;
  tags: string[];
  metadataSourcePath: string | null;
  projectId: string | null;
  manifestDetected: boolean;
  files: ClassifiedFolderFile[];
  includedFiles: ClassifiedFolderFile[];
  skippedFiles: ClassifiedFolderFile[];
  totalWordCount: number;
}

const READABLE_TEXT_EXT_RE = /\.(?:md|markdown|txt)$/i;
const WORKSPACE_RULE_EXT_RE = /\.mdc$/i;
const MANIFEST_FILENAME = 'fic-manifest.json';
const TRAVERSAL_IGNORE_DIRS = new Set(['.git', 'node_modules', '.next', '.turbo']);

const CHAPTER_DIR_NAMES = new Set(['chapters', 'chapter', 'ch', 'parts', 'part']);
const WORKSPACE_DIR_NAMES = new Set([
  'outline',
  'outlines',
  'references',
  'reference',
  'notes',
  'planning',
  'rules',
  'docs',
  'prompts',
  'tools',
]);

const METADATA_STEMS = new Set(['brief', 'book']);
const NON_CHAPTER_FILENAMES = new Set(['agents.md']);
const SKIP_STEMS = new Set([
  'agents',
  'brief',
  'book',
  'readme',
  'outline',
  'master-outline',
  'story-bible',
  'style-guide',
  'continuity-ledger',
  'continuity-auditor',
  'template',
  'rules',
  'notes',
  'characters',
  'timeline',
  'prompt',
  'initial-prompt',
  'changelog',
]);

const PROLOGUE_RE = /(?:^|[\s._-])(?:prologue|prelude|overture|foreword)(?:$|[\s._:-])/i;
const EPILOGUE_RE = /(?:^|[\s._-])(?:epilogue|coda)(?:$|[\s._:-])/i;
const AFTERWORD_RE = /(?:^|[\s._-])(?:afterword|postscript)(?:$|[\s._:-])/i;
const EXPLICIT_CHAPTER_NUM_RE =
  /(?:^|[\s._-])(?:chapter|chap|ch|part|pt|episode|ep|act)[\s._-]*0*(\d+(?:\.\d+)?)(?:$|[\s._:-])/i;
const LEADING_NUM_RE = /^0*(\d+(?:\.\d+)?)(?:[\s._:-]|$)/;
const ANY_NUM_RE = /(?:^|\D)0*(\d+(?:\.\d+)?)(?:\D|$)/;

const RANK_PROLOGUE = 0;
const RANK_NUMBERED = 1;
const RANK_UNNUMBERED = 2;
const RANK_EPILOGUE = Number.MAX_SAFE_INTEGER - 1;
const RANK_AFTERWORD = Number.MAX_SAFE_INTEGER;

function normalizeRelPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').trim();
}

function getFileStem(fileName: string): string {
  return fileName.replace(/\.[^/.]+$/, '');
}

function humanizeSlug(raw: string): string {
  const cleaned = cleanPlainText(raw)
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned;
}

function humanizeChapterStem(stem: string): string {
  if (PROLOGUE_RE.test(stem)) {
    const after = stem.replace(/^[\d._\s-]*prologue[\s._:-]*/i, '').trim();
    return after ? `Prologue: ${humanizeSlug(after)}` : 'Prologue';
  }
  if (EPILOGUE_RE.test(stem)) {
    const after = stem.replace(/^[\d._\s-]*epilogue[\s._:-]*/i, '').trim();
    return after ? `Epilogue: ${humanizeSlug(after)}` : 'Epilogue';
  }
  if (AFTERWORD_RE.test(stem)) {
    const after = stem.replace(/^[\d._\s-]*afterword[\s._:-]*/i, '').trim();
    return after ? `Afterword: ${humanizeSlug(after)}` : 'Afterword';
  }

  const chMatch = stem.match(
    /^(?:chapter|chap|ch)[\s._-]*0*(\d+(?:\.\d+)?)(?:[\s._:-]+(.+))?$/i,
  );
  if (chMatch) {
    const num = chMatch[1];
    const subtitle = chMatch[2] ? humanizeSlug(chMatch[2]) : '';
    return subtitle ? `Chapter ${num}: ${subtitle}` : `Chapter ${num}`;
  }

  const partMatch = stem.match(
    /^(?:part|pt)[\s._-]*0*(\d+(?:\.\d+)?)(?:[\s._:-]+(.+))?$/i,
  );
  if (partMatch) {
    const num = partMatch[1];
    const subtitle = partMatch[2] ? humanizeSlug(partMatch[2]) : '';
    return subtitle ? `Part ${num}: ${subtitle}` : `Part ${num}`;
  }

  const humanized = humanizeSlug(stem);
  if (!humanized) return 'Untitled chapter';
  return humanized.charAt(0).toUpperCase() + humanized.slice(1);
}

interface ParsedMetadata {
  body: string;
  title?: string;
  author?: string;
  summary?: string;
  tags: string[];
}

function splitTagValues(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const inner = trimmed.startsWith('[') && trimmed.endsWith(']')
    ? trimmed.slice(1, -1)
    : trimmed;
  return inner
    .split(/[,;]+/)
    .map((part) => cleanPlainText(part.replace(/^["'`]|["'`]$/g, '')))
    .filter(Boolean);
}

function parseYamlFrontmatter(text: string): ParsedMetadata {
  const tags: string[] = [];
  if (!text.startsWith('---\n')) {
    return { body: text, tags };
  }
  const closeIdx = text.indexOf('\n---\n', 4);
  const closeEndIdx = closeIdx === -1 ? text.indexOf('\n---', 4) : closeIdx;
  if (closeEndIdx === -1) {
    return { body: text, tags };
  }

  const fmBlock = text.slice(4, closeEndIdx);
  const body = text.slice(closeEndIdx + 4).replace(/^\n+/, '');
  const meta: ParsedMetadata = { body, tags };

  const lines = fmBlock.split('\n');
  let activeListKey: 'tags' | 'fandom' | null = null;

  for (const line of lines) {
    const listItemMatch = line.match(/^[ \t]+-[ \t]+(.+)$/);
    if (listItemMatch && activeListKey) {
      const val = cleanPlainText(listItemMatch[1].replace(/^["']|["']$/g, ''));
      if (val) meta.tags.push(val);
      continue;
    }

    const kvMatch = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!kvMatch) {
      activeListKey = null;
      continue;
    }

    const key = kvMatch[1].toLowerCase();
    const rawVal = kvMatch[2].trim();
    const unquoted = cleanPlainText(rawVal.replace(/^["']|["']$/g, ''));

    if (key === 'title' && unquoted) {
      meta.title = unquoted;
      activeListKey = null;
    } else if (key === 'author' && unquoted) {
      meta.author = unquoted;
      activeListKey = null;
    } else if ((key === 'summary' || key === 'description' || key === 'premise') && unquoted) {
      meta.summary = unquoted;
      activeListKey = null;
    } else if (key === 'tags' || key === 'fandom' || key === 'fandoms' || key === 'genres') {
      if (rawVal) {
        meta.tags.push(...splitTagValues(rawVal));
        activeListKey = null;
      } else {
        activeListKey = key === 'fandom' || key === 'fandoms' ? 'fandom' : 'tags';
      }
    } else {
      activeListKey = null;
    }
  }

  return meta;
}

function extractBriefMetadata(content: string): {
  title?: string;
  author?: string;
  summary?: string;
  tags: string[];
} {
  const normalized = normalizeText(content).trim();
  const parsed = parseYamlFrontmatter(normalized);
  const tagSet = new Set<string>(parsed.tags);
  let title = parsed.title;
  let author = parsed.author;
  let summary = parsed.summary;

  const lines = parsed.body.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    // Key-value metadata headers like `**Title:** ...`, `- Author: ...`, `Fandom: ...`
    const kvMatch = trimmed.match(
      /^(?:[-*]\s+)?(?:\*\*|__)?(title|author|by|fandom|fandoms|tags|genre|genres|summary|premise|logline)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?(.+?)(?:\*\*|__)?$/i,
    );
    if (kvMatch) {
      const key = kvMatch[1].toLowerCase();
      const value = cleanPlainText(kvMatch[2].replace(/^["']|["']$/g, ''));
      if (!value) continue;

      if (key === 'title' && !title) {
        title = value;
      } else if ((key === 'author' || key === 'by') && !author) {
        author = value;
      } else if ((key === 'summary' || key === 'premise' || key === 'logline') && !summary) {
        summary = value;
      } else if (
        key === 'tags' ||
        key === 'fandom' ||
        key === 'fandoms' ||
        key === 'genre' ||
        key === 'genres'
      ) {
        for (const t of splitTagValues(value)) {
          tagSet.add(t);
        }
      }
      continue;
    }

    if (!title) {
      const h1Match = trimmed.match(/^#\s+(.+)$/);
      if (h1Match) {
        const candidate = cleanPlainText(h1Match[1]);
        if (candidate && !/^(?:project\s+brief|brief|story\s+brief|readme)$/i.test(candidate)) {
          title = candidate;
        }
      }
    }

    if (!summary && /^##\s+(?:summary|premise|synopsis|logline)\s*$/i.test(trimmed)) {
      const paraLines: string[] = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        const nextLine = lines[j].trim();
        if (!nextLine) {
          if (paraLines.length > 0) break;
          continue;
        }
        if (/^#{1,6}\s+/.test(nextLine)) break;
        paraLines.push(nextLine);
      }
      const joined = cleanPlainText(paraLines.join(' '));
      if (joined) summary = joined;
    }
  }

  return {
    title,
    author,
    summary,
    tags: Array.from(tagSet).slice(0, 32),
  };
}

function computeChapterSortKey(
  fileName: string,
  chapterTitle: string,
): { sortRank: number; sortSubNumber: number } {
  const stem = getFileStem(fileName);
  const probe = `${stem} ${chapterTitle}`;

  if (PROLOGUE_RE.test(stem) || PROLOGUE_RE.test(chapterTitle)) {
    return { sortRank: RANK_PROLOGUE, sortSubNumber: 0 };
  }
  if (AFTERWORD_RE.test(stem) || AFTERWORD_RE.test(chapterTitle)) {
    return { sortRank: RANK_AFTERWORD, sortSubNumber: 0 };
  }
  if (EPILOGUE_RE.test(stem) || EPILOGUE_RE.test(chapterTitle)) {
    return { sortRank: RANK_EPILOGUE, sortSubNumber: 0 };
  }

  const explicitStem = stem.match(EXPLICIT_CHAPTER_NUM_RE);
  if (explicitStem) {
    return {
      sortRank: RANK_NUMBERED,
      sortSubNumber: Number.parseFloat(explicitStem[1]),
    };
  }

  const leadingStem = stem.match(LEADING_NUM_RE);
  if (leadingStem) {
    return {
      sortRank: RANK_NUMBERED,
      sortSubNumber: Number.parseFloat(leadingStem[1]),
    };
  }

  const explicitTitle = chapterTitle.match(EXPLICIT_CHAPTER_NUM_RE);
  if (explicitTitle) {
    return {
      sortRank: RANK_NUMBERED,
      sortSubNumber: Number.parseFloat(explicitTitle[1]),
    };
  }

  const anyNum = probe.match(ANY_NUM_RE);
  if (anyNum) {
    return {
      sortRank: RANK_NUMBERED,
      sortSubNumber: Number.parseFloat(anyNum[1]),
    };
  }

  return { sortRank: RANK_UNNUMBERED, sortSubNumber: 0 };
}

function compareClassifiedFiles(
  a: ClassifiedFolderFile,
  b: ClassifiedFolderFile,
): number {
  if (a.sortRank !== b.sortRank) {
    return a.sortRank - b.sortRank;
  }
  if (a.sortSubNumber !== b.sortSubNumber) {
    return a.sortSubNumber - b.sortSubNumber;
  }
  return a.relativePath.localeCompare(b.relativePath, undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

function resolveInnerPath(
  normalizedPath: string,
  rootFolderName: string | null,
): string {
  if (!rootFolderName) return normalizedPath;
  const slashIdx = normalizedPath.indexOf('/');
  if (slashIdx === -1) return normalizedPath;
  const firstSeg = normalizedPath.slice(0, slashIdx);
  if (firstSeg.toLowerCase() === rootFolderName.toLowerCase()) {
    return normalizedPath.slice(slashIdx + 1);
  }
  return normalizedPath;
}

function inferRootFolderName(
  normalizedPaths: string[],
  explicitRoot?: string | null,
): string | null {
  const trimmedExplicit = explicitRoot?.trim();
  if (trimmedExplicit) return trimmedExplicit;
  if (normalizedPaths.length === 0) return null;

  const firstSegments = new Set<string>();
  for (const p of normalizedPaths) {
    const slashIdx = p.indexOf('/');
    if (slashIdx === -1) return null;
    firstSegments.add(p.slice(0, slashIdx));
  }

  if (firstSegments.size !== 1) return null;
  const onlyRoot = Array.from(firstSegments)[0];
  const lower = onlyRoot.toLowerCase();
  if (
    onlyRoot.startsWith('.') ||
    CHAPTER_DIR_NAMES.has(lower) ||
    WORKSPACE_DIR_NAMES.has(lower)
  ) {
    return null;
  }
  return onlyRoot;
}

interface ParsedFicManifest {
  projectId: string | null;
  title?: string;
  author?: string;
  summary?: string;
  tags: string[];
  chaptersDir?: string;
}

function isManifestFileName(name: string): boolean {
  return name.trim().toLowerCase() === MANIFEST_FILENAME;
}

function sanitizeManifestStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = cleanPlainText(item);
    if (cleaned) out.push(cleaned);
  }
  return out;
}

function parseFicManifest(content: string): ParsedFicManifest | null {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    return null;
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  if (
    typeof record.schema === 'string' &&
    record.schema.trim().length > 0 &&
    record.schema.trim() !== 'arisium-fic-project/v1' &&
    !record.schema.trim().startsWith('arisium-fic-project/')
  ) {
    return null;
  }

  const projectId =
    typeof record.projectId === 'string' && cleanPlainText(record.projectId)
      ? cleanPlainText(record.projectId)
      : null;
  const title =
    typeof record.title === 'string' ? cleanPlainText(record.title) || undefined : undefined;
  const author =
    typeof record.author === 'string' ? cleanPlainText(record.author) || undefined : undefined;
  const summary =
    typeof record.summary === 'string' ? cleanPlainText(record.summary) || undefined : undefined;

  const tagSet = new Set<string>([
    ...sanitizeManifestStringList(record.fandoms),
    ...sanitizeManifestStringList(record.tags),
  ]);

  let chaptersDir: string | undefined;
  if (typeof record.chaptersDir === 'string') {
    const cleanedDir = normalizeRelPath(record.chaptersDir).replace(/\/+$/, '');
    const validSegs = cleanedDir
      .split('/')
      .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
    if (validSegs.length > 0) {
      chaptersDir = validSegs.join('/');
    }
  }

  return {
    projectId,
    title,
    author,
    summary,
    tags: Array.from(tagSet).slice(0, 32),
    chaptersDir,
  };
}

export function classifyFolderFiles(
  files: FolderFileInput[],
  rootFolderName?: string | null,
): FolderImportPreview {
  const candidateEntries: Array<{
    relativePath: string;
    name: string;
    content: string;
    isRuleExt: boolean;
  }> = [];
  const manifestEntries: Array<{
    relativePath: string;
    name: string;
    content: string;
  }> = [];

  for (const file of files) {
    const relativePath = normalizeRelPath(file.relativePath || file.name);
    const name = file.name.trim() || relativePath.split('/').pop() || relativePath;
    if (!relativePath || !name) continue;

    if (isManifestFileName(name)) {
      manifestEntries.push({
        relativePath,
        name,
        content: file.content,
      });
      continue;
    }

    const isReadable = READABLE_TEXT_EXT_RE.test(name);
    const isRule = WORKSPACE_RULE_EXT_RE.test(name);
    if (!isReadable && !isRule) continue;

    candidateEntries.push({
      relativePath,
      name,
      content: file.content,
      isRuleExt: isRule,
    });
  }

  const allKnownPaths = [
    ...candidateEntries.map((e) => e.relativePath),
    ...manifestEntries.map((e) => e.relativePath),
  ];

  const resolvedRoot = inferRootFolderName(allKnownPaths, rootFolderName);

  // Locate fic-manifest.json in root or 1 level deep (prefer shallowest path).
  const manifestCandidates = manifestEntries
    .map((entry) => {
      const innerPath = resolveInnerPath(entry.relativePath, resolvedRoot);
      const segments = innerPath.split('/').filter(Boolean);
      const dirSegments = segments.slice(0, -1);
      return { entry, innerPath, dirSegments };
    })
    .filter(
      ({ dirSegments }) =>
        dirSegments.length <= 1 && !dirSegments.some((seg) => seg.startsWith('.')),
    )
    .sort((a, b) => {
      if (a.dirSegments.length !== b.dirSegments.length) {
        return a.dirSegments.length - b.dirSegments.length;
      }
      return a.innerPath.localeCompare(b.innerPath);
    });

  let manifestSource: { relativePath: string; innerPath: string } | null = null;
  let manifestMeta: ParsedFicManifest | null = null;
  for (const candidate of manifestCandidates) {
    const parsed = parseFicManifest(candidate.entry.content);
    if (parsed) {
      manifestSource = {
        relativePath: candidate.entry.relativePath,
        innerPath: candidate.innerPath,
      };
      manifestMeta = parsed;
      break;
    }
  }

  const manifestChaptersDir = manifestMeta?.chaptersDir ?? null;
  const manifestChaptersDirSegments = manifestChaptersDir
    ? manifestChaptersDir.toLowerCase().split('/').filter(Boolean)
    : null;

  // Locate brief.md / book.md for book metadata extraction (prefer shallowest path).
  const metaCandidates = candidateEntries
    .map((entry) => {
      const innerPath = resolveInnerPath(entry.relativePath, resolvedRoot);
      const segments = innerPath.split('/').filter(Boolean);
      const dirSegments = segments.slice(0, -1);
      const stem = getFileStem(entry.name).toLowerCase();
      return { entry, innerPath, dirSegments, stem };
    })
    .filter(
      ({ entry, dirSegments, stem }) =>
        !entry.isRuleExt &&
        METADATA_STEMS.has(stem) &&
        !dirSegments.some((seg) => seg.startsWith('.')),
    )
    .sort((a, b) => {
      if (a.dirSegments.length !== b.dirSegments.length) {
        return a.dirSegments.length - b.dirSegments.length;
      }
      if (a.stem !== b.stem) {
        return a.stem === 'brief' ? -1 : 1;
      }
      return a.innerPath.localeCompare(b.innerPath);
    });

  const metaSource = metaCandidates[0] ?? null;
  const extractedMeta = metaSource
    ? extractBriefMetadata(metaSource.entry.content)
    : { tags: [] as string[] };

  interface PendingClassified extends ClassifiedFolderFile {
    inChapterDir: boolean;
  }

  const pending: PendingClassified[] = candidateEntries.map((entry) => {
    const innerPath = resolveInnerPath(entry.relativePath, resolvedRoot);
    const segments = innerPath.split('/').filter(Boolean);
    const dirSegments = segments.slice(0, -1);
    const lowerDirs = dirSegments.map((s) => s.toLowerCase());
    const nameLower = entry.name.trim().toLowerCase();
    const stem = getFileStem(entry.name);
    const stemLower = stem.toLowerCase();

    const normalizedRaw = normalizeText(entry.content).trim();
    const { body: bodyAfterFm, title: fmTitle } = parseYamlFrontmatter(normalizedRaw);

    let chapterTitle = fmTitle ?? '';
    let bodyWithoutH1 = bodyAfterFm.trim();

    const leadingH1Match = bodyWithoutH1.match(/^#\s+([^\n]+)(?:\n+|$)/);
    if (leadingH1Match) {
      const h1Title = cleanPlainText(leadingH1Match[1]);
      if (!chapterTitle && h1Title) {
        chapterTitle = h1Title;
      }
      const remainder = bodyWithoutH1.slice(leadingH1Match[0].length).trimStart();
      if (remainder.length > 0) {
        bodyWithoutH1 = remainder;
      }
    }

    if (!chapterTitle) {
      chapterTitle = humanizeChapterStem(stem);
    }

    const bodyMarkdown = normalizeProseMarkdown(bodyWithoutH1).trim();
    const wordCount = countWords(bodyMarkdown);
    const { sortRank, sortSubNumber } = computeChapterSortKey(
      entry.name,
      chapterTitle,
    );

    const hasDotDir = dirSegments.some((seg) => seg.startsWith('.'));
    const inManifestChapterDir = Boolean(
      manifestChaptersDirSegments &&
        manifestChaptersDirSegments.length > 0 &&
        lowerDirs.length >= manifestChaptersDirSegments.length &&
        manifestChaptersDirSegments.every((seg, idx) => lowerDirs[idx] === seg),
    );
    const inChapterDir = manifestChaptersDirSegments
      ? inManifestChapterDir
      : lowerDirs.some((seg) => CHAPTER_DIR_NAMES.has(seg));
    const dirsToCheckForWorkspace = inManifestChapterDir
      ? lowerDirs.slice(manifestChaptersDirSegments?.length ?? 0)
      : lowerDirs;
    const hasWorkspaceDir = dirsToCheckForWorkspace.some((seg) =>
      WORKSPACE_DIR_NAMES.has(seg),
    );

    let skipReason: string | null = null;
    if (hasDotDir) {
      skipReason = 'Hidden folder';
    } else if (entry.isRuleExt) {
      skipReason = 'Workspace file';
    } else if (hasWorkspaceDir) {
      skipReason = 'Workspace folder';
    } else if (METADATA_STEMS.has(stemLower)) {
      skipReason = 'Metadata file';
    } else if (NON_CHAPTER_FILENAMES.has(nameLower) || SKIP_STEMS.has(stemLower)) {
      skipReason = 'Workspace file';
    } else if (!bodyMarkdown) {
      skipReason = 'Empty file';
    }

    return {
      relativePath: entry.relativePath,
      name: entry.name,
      includedByDefault: skipReason === null,
      skipReason,
      chapterTitle,
      bodyMarkdown,
      wordCount,
      sortRank,
      sortSubNumber,
      inChapterDir,
    };
  });

  const hasChapterDirFiles = pending.some(
    (item) => item.includedByDefault && item.inChapterDir,
  );
  const outsideChapterReason = manifestChaptersDir
    ? `Outside ${manifestChaptersDir}/`
    : 'Outside chapters/';

  const classified: ClassifiedFolderFile[] = pending
    .map(({ inChapterDir, ...item }) => {
      if (hasChapterDirFiles && item.includedByDefault && !inChapterDir) {
        return {
          ...item,
          includedByDefault: false,
          skipReason: outsideChapterReason,
        };
      }
      return item;
    })
    .sort(compareClassifiedFiles);

  const includedFiles = classified.filter((f) => f.includedByDefault);
  const skippedFiles = classified.filter((f) => !f.includedByDefault);

  const totalWordCount = includedFiles.reduce((sum, f) => sum + f.wordCount, 0);
  const fallbackFolderTitle = resolvedRoot ? humanizeSlug(resolvedRoot) : '';
  const title =
    manifestMeta?.title ||
    extractedMeta.title ||
    fallbackFolderTitle ||
    includedFiles[0]?.chapterTitle ||
    'Imported folder';
  const author = manifestMeta?.author ?? extractedMeta.author ?? null;
  const summary = manifestMeta?.summary ?? extractedMeta.summary ?? null;
  const tags =
    manifestMeta && manifestMeta.tags.length > 0
      ? manifestMeta.tags
      : extractedMeta.tags;

  return {
    rootFolderName: resolvedRoot,
    title,
    author,
    summary,
    tags,
    metadataSourcePath:
      manifestSource?.relativePath ?? metaSource?.entry.relativePath ?? null,
    projectId: manifestMeta?.projectId ?? null,
    manifestDetected: Boolean(manifestMeta),
    files: classified,
    includedFiles,
    skippedFiles,
    totalWordCount,
  };
}

export function buildBookFromFolderSelection(
  preview: FolderImportPreview,
  includedPaths: ReadonlySet<string>,
): ImportedBook {
  const selected = preview.files
    .filter((f) => includedPaths.has(f.relativePath) && f.bodyMarkdown.trim().length > 0)
    .sort(compareClassifiedFiles);

  if (selected.length === 0) {
    throw new Error('Select at least one chapter file to import.');
  }

  const chapters: ImportedChapter[] = selected.map((file, idx) => ({
    title: file.chapterTitle.trim().slice(0, 300) || `Chapter ${idx + 1}`,
    contentMarkdown: file.bodyMarkdown,
    rawSnapshot: file.bodyMarkdown,
    wordCount: file.wordCount,
  }));

  const totalWordCount = chapters.reduce((sum, ch) => sum + ch.wordCount, 0);

  return {
    title: preview.title.trim().slice(0, 300) || 'Imported folder',
    author: preview.author?.trim() || null,
    sourceType: 'md',
    sourceUrl: null,
    summary: preview.summary?.trim() || null,
    tags: Array.from(new Set(preview.tags.map((t) => t.trim()).filter(Boolean))).slice(
      0,
      32,
    ),
    chapters,
    totalWordCount,
    coverAccent: pickRandomCoverAccent(),
  };
}

function isSupportedFolderTextFileName(name: string): boolean {
  return READABLE_TEXT_EXT_RE.test(name) || WORKSPACE_RULE_EXT_RE.test(name);
}

function isSupportedFolderInputFile(name: string, normalizedRelPath: string): boolean {
  if (isSupportedFolderTextFileName(name)) return true;
  if (!isManifestFileName(name)) return false;
  // Capture fic-manifest.json at root or 1 level deep (up to 3 path segments including root folder name).
  const segments = normalizedRelPath.split('/').filter(Boolean);
  return segments.length <= 3;
}

export async function collectFilesFromFileList(
  fileList: FileList,
): Promise<{ files: FolderFileInput[]; rootFolderName: string | null }> {
  const rawFiles = Array.from(fileList);
  let rootFolderName: string | null = null;
  const collected: FolderFileInput[] = [];

  for (const file of rawFiles) {
    const rawRel = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
    if (!rootFolderName && rawRel.includes('/')) {
      rootFolderName = rawRel.split('/')[0] || null;
    }

    const segments = rawRel.split('/').filter(Boolean);
    if (segments.some((seg) => TRAVERSAL_IGNORE_DIRS.has(seg.toLowerCase()))) {
      continue;
    }

    const normalizedPath = normalizeRelPath(rawRel);
    if (!isSupportedFolderInputFile(file.name, normalizedPath)) continue;

    const content = await file.text();
    collected.push({
      relativePath: normalizedPath,
      name: file.name,
      content,
    });
  }

  return { files: collected, rootFolderName };
}

interface WebkitFileSystemEntry {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
  readonly fullPath: string;
}

interface WebkitFileEntry extends WebkitFileSystemEntry {
  readonly isFile: true;
  file: (
    successCallback: (file: File) => void,
    errorCallback?: (error: DOMException) => void,
  ) => void;
}

interface WebkitDirectoryReader {
  readEntries: (
    successCallback: (entries: WebkitFileSystemEntry[]) => void,
    errorCallback?: (error: DOMException) => void,
  ) => void;
}

interface WebkitDirectoryEntry extends WebkitFileSystemEntry {
  readonly isDirectory: true;
  createReader: () => WebkitDirectoryReader;
}

interface DataTransferItemWithEntry {
  webkitGetAsEntry?: () => WebkitFileSystemEntry | null;
}

function readAllDirectoryEntries(
  dirEntry: WebkitDirectoryEntry,
): Promise<WebkitFileSystemEntry[]> {
  return new Promise((resolve) => {
    const reader = dirEntry.createReader();
    const results: WebkitFileSystemEntry[] = [];

    const readBatch = () => {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            resolve(results);
            return;
          }
          results.push(...batch);
          readBatch();
        },
        () => resolve(results),
      );
    };

    readBatch();
  });
}

function readFileEntry(fileEntry: WebkitFileEntry): Promise<File | null> {
  return new Promise((resolve) => {
    fileEntry.file(
      (file) => resolve(file),
      () => resolve(null),
    );
  });
}

async function traverseEntry(
  entry: WebkitFileSystemEntry,
  prefix: string,
  out: FolderFileInput[],
): Promise<void> {
  const currentPath = prefix ? `${prefix}/${entry.name}` : entry.name;

  if (entry.isDirectory) {
    if (TRAVERSAL_IGNORE_DIRS.has(entry.name.toLowerCase())) {
      return;
    }
    const children = await readAllDirectoryEntries(entry as WebkitDirectoryEntry);
    for (const child of children) {
      await traverseEntry(child, currentPath, out);
    }
    return;
  }

  const normalizedCurrentPath = normalizeRelPath(currentPath);
  if (entry.isFile && isSupportedFolderInputFile(entry.name, normalizedCurrentPath)) {
    const file = await readFileEntry(entry as WebkitFileEntry);
    if (!file) return;
    const content = await file.text();
    out.push({
      relativePath: normalizedCurrentPath,
      name: file.name,
      content,
    });
  }
}

export async function collectFilesFromDropDataTransfer(
  dt: DataTransfer,
): Promise<{
  files: FolderFileInput[];
  rootFolderName: string | null;
  isFolder: boolean;
}> {
  // Capture DataTransfer entries synchronously before any await (browsers clear items after drop tick).
  const entries: WebkitFileSystemEntry[] = [];
  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i += 1) {
      const item = dt.items[i] as DataTransferItemWithEntry;
      if (typeof item.webkitGetAsEntry === 'function') {
        const entry = item.webkitGetAsEntry();
        if (entry) entries.push(entry);
      }
    }
  }

  const hasDirectory = entries.some((entry) => entry.isDirectory);
  if (entries.length > 0 && (hasDirectory || entries.length > 1)) {
    const files: FolderFileInput[] = [];
    const rootFolderName =
      entries.length === 1 && entries[0].isDirectory ? entries[0].name : null;

    for (const entry of entries) {
      await traverseEntry(entry, '', files);
    }

    return {
      files,
      rootFolderName,
      isFolder: hasDirectory,
    };
  }

  const fallbackFiles = Array.from(dt.files ?? []);
  const files: FolderFileInput[] = [];
  for (const file of fallbackFiles) {
    const normalizedPath = normalizeRelPath(file.webkitRelativePath || file.name);
    if (!isSupportedFolderInputFile(file.name, normalizedPath)) continue;
    const content = await file.text();
    files.push({
      relativePath: normalizedPath,
      name: file.name,
      content,
    });
  }

  return {
    files,
    rootFolderName: null,
    isFolder: false,
  };
}
