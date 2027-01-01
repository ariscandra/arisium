export type EntityDecodeMode = 'markdown' | 'plain';

export interface DecodeEntitiesOptions {
  /**
   * 'markdown': preserves `&lt;` when followed by `[a-zA-Z/!?]` and matching tag-closing `&gt;`
   *             so discussed HTML tags (e.g. `&lt;script&gt;`, `&lt;div&gt;`) never turn into raw HTML.
   * 'plain':    decodes all entities including `<` and `>` (safe for React text nodes and metadata).
   */
  mode?: EntityDecodeMode;
  /** Maximum decode passes to collapse double-encoded entities (`&amp;amp;` -> `&`). Default: 2. */
  maxPasses?: number;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  AMP: '&',
  quot: '"',
  QUOT: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

const ZERO_WIDTH_RE = /[\u200B\u200C\u200D\uFEFF]/g;

const ESCAPED_TAG_SPAN_RE =
  /(?:&lt;|&LT;|&#0*60;|&#[xX]0*3[cC];)[a-zA-Z/!?](?:(?!&lt;|&LT;|&#0*60;|&#[xX]0*3[cC];|&gt;|&GT;|&#0*62;|&#[xX]0*3[eE];)[^\n<]){0,120}(?:&gt;|&GT;|&#0*62;|&#[xX]0*3[eE];)/g;

const ENTITY_TOKEN_RE =
  /&(?:([a-zA-Z]+)|#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6}));/g;

// Semicolon-less `&amp` guard: excludes `;` so valid `&amp;` / double-encoded `&amp;amp;` stays intact for named decoding.
const SEMICOLON_LESS_AMP_RE = /&amp(?=\s|$|[.,:!?)\]}'"/\\])/g;

function countPrecedingBackslashes(text: string, index: number): number {
  let count = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) {
    count++;
  }
  return count;
}

function mapOutsideInlineCode(
  proseBlock: string,
  transformProse: (prose: string, atLineStart: boolean) => string,
): string {
  const len = proseBlock.length;
  let out = '';
  let proseStart = 0;
  let segmentAtLineStart = true;
  let i = 0;

  while (i < len) {
    if (proseBlock[i] !== '`') {
      i++;
      continue;
    }

    if (countPrecedingBackslashes(proseBlock, i) % 2 === 1) {
      i++;
      continue;
    }

    let tickEnd = i;
    while (tickEnd < len && proseBlock[tickEnd] === '`') {
      tickEnd++;
    }
    const tickLen = tickEnd - i;

    let closeStart = -1;
    let search = tickEnd;
    while (search < len) {
      const nextTick = proseBlock.indexOf('`', search);
      if (nextTick === -1) break;
      let runEnd = nextTick;
      while (runEnd < len && proseBlock[runEnd] === '`') {
        runEnd++;
      }
      if (runEnd - nextTick === tickLen) {
        closeStart = nextTick;
        break;
      }
      search = runEnd;
    }

    if (closeStart === -1) {
      i = tickEnd;
      continue;
    }

    if (i > proseStart) {
      out += transformProse(proseBlock.slice(proseStart, i), segmentAtLineStart);
    }

    const closeEnd = closeStart + tickLen;
    out += proseBlock.slice(i, closeEnd);
    i = closeEnd;
    proseStart = closeEnd;
    segmentAtLineStart = false;
  }

  if (proseStart < len) {
    out += transformProse(proseBlock.slice(proseStart), segmentAtLineStart);
  }

  return out;
}

function mapOutsideMarkdownCodeInternal(
  input: string,
  transformProse: (prose: string, atLineStart: boolean) => string,
): string {
  if (!input) return input;

  const lineTokens = input.match(/[^\n]*\n|[^\n]+/g);
  if (!lineTokens) return input;

  let out = '';
  let proseBuf = '';
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  const flushProse = () => {
    if (!proseBuf) return;
    out += mapOutsideInlineCode(proseBuf, transformProse);
    proseBuf = '';
  };

  for (const token of lineTokens) {
    const lineNoNl = token.endsWith('\n')
      ? token.slice(0, token.endsWith('\r\n') ? -2 : -1)
      : token;

    if (!inFence) {
      const btMatch = lineNoNl.match(/^ {0,3}(`{3,})([^`]*)$/);
      const tildeMatch = !btMatch ? lineNoNl.match(/^ {0,3}(~{3,})(.*)$/) : null;
      const openMatch = btMatch ?? tildeMatch;

      if (openMatch) {
        flushProse();
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        out += token;
        continue;
      }

      proseBuf += token;
    } else {
      out += token;
      const closeMatch = lineNoNl.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (
        closeMatch &&
        closeMatch[1][0] === fenceChar &&
        closeMatch[1].length >= fenceLen
      ) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }

  flushProse();
  return out;
}

/** Splits Markdown into alternating prose and code-literal segments (fences + inline backticks). */
export function mapOutsideMarkdownCode(
  input: string,
  transformProse: (prose: string) => string,
): string {
  return mapOutsideMarkdownCodeInternal(input, (prose) => transformProse(prose));
}

function collectProtectedTagSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  ESCAPED_TAG_SPAN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ESCAPED_TAG_SPAN_RE.exec(text)) !== null) {
    spans.push([match.index, match.index + match[0].length]);
  }
  return spans;
}

function isInsideSpan(
  index: number,
  spans: ReadonlyArray<[number, number]>,
): boolean {
  for (let i = 0; i < spans.length; i++) {
    const [start, end] = spans[i];
    if (index >= start && index < end) return true;
    if (start > index) break;
  }
  return false;
}

function decodeSegmentEntitiesOnce(
  text: string,
  mode: EntityDecodeMode,
): string {
  if (!text.includes('&')) return text;

  const protectedSpans =
    mode === 'markdown' ? collectProtectedTagSpans(text) : [];

  const afterEntities = text.replace(
    ENTITY_TOKEN_RE,
    (match, named: string | undefined, dec: string | undefined, hex: string | undefined, offset: number) => {
      if (named) {
        if (named === 'lt' || named === 'LT') {
          if (mode === 'markdown') {
            const nextChar = text[offset + match.length] ?? '';
            if (/[a-zA-Z/!?]/.test(nextChar) || isInsideSpan(offset, protectedSpans)) {
              return match;
            }
          }
          return '<';
        }

        if (named === 'gt' || named === 'GT') {
          if (mode === 'markdown' && isInsideSpan(offset, protectedSpans)) {
            return match;
          }
          return '>';
        }

        return NAMED_ENTITIES[named] ?? match;
      }

      const cp = dec ? Number.parseInt(dec, 10) : Number.parseInt(hex ?? '', 16);
      if (
        !Number.isFinite(cp) ||
        cp < 0x20 ||
        cp > 0x10ffff ||
        (cp >= 0xd800 && cp <= 0xdfff)
      ) {
        return match;
      }

      if (cp === 0xa0) return ' ';

      if (cp === 60) {
        if (mode === 'markdown') {
          const nextChar = text[offset + match.length] ?? '';
          if (/[a-zA-Z/!?]/.test(nextChar) || isInsideSpan(offset, protectedSpans)) {
            return match;
          }
        }
        return '<';
      }

      if (cp === 62) {
        if (mode === 'markdown' && isInsideSpan(offset, protectedSpans)) {
          return match;
        }
        return '>';
      }

      return String.fromCodePoint(cp);
    },
  );

  return afterEntities.replace(SEMICOLON_LESS_AMP_RE, '&');
}

function decodeSegmentEntities(
  text: string,
  mode: EntityDecodeMode,
  maxPasses: number,
): string {
  let current = text;
  for (let pass = 0; pass < maxPasses; pass++) {
    const next = decodeSegmentEntitiesOnce(current, mode);
    if (next === current) break;
    current = next;
  }
  return current;
}

/** Decodes named, numeric (dec/hex), double-encoded, and boundary-guarded semicolon-less `&amp`. */
export function decodeTextEntities(
  input: string,
  options?: DecodeEntitiesOptions,
): string {
  if (!input || !input.includes('&')) return input;
  const mode = options?.mode ?? 'markdown';
  const maxPasses = Math.max(1, options?.maxPasses ?? 2);

  if (mode === 'plain') {
    return decodeSegmentEntities(input, 'plain', maxPasses);
  }

  return mapOutsideMarkdownCodeInternal(input, (prose) =>
    decodeSegmentEntities(prose, 'markdown', maxPasses),
  );
}

function stripOuterMarkdownFence(raw: string): string {
  const lines = raw.split(/\r?\n/);
  let firstIdx = 0;
  while (firstIdx < lines.length && lines[firstIdx].trim() === '') {
    firstIdx++;
  }
  let lastIdx = lines.length - 1;
  while (lastIdx >= firstIdx && lines[lastIdx].trim() === '') {
    lastIdx--;
  }

  if (firstIdx >= lastIdx) return raw;

  const openMatch = lines[firstIdx].match(
    /^ {0,3}(`{3,})(?:markdown|md|gfm|text)?[ \t]*$/i,
  );
  if (!openMatch) return raw;

  const closeMatch = lines[lastIdx].match(/^ {0,3}(`{3,})[ \t]*$/);
  if (!closeMatch || closeMatch[1].length < openMatch[1].length) return raw;

  const outerLen = openMatch[1].length;
  for (let i = firstIdx + 1; i < lastIdx; i++) {
    const innerClose = lines[i].match(/^ {0,3}(`{3,})[ \t]*$/);
    if (innerClose && innerClose[1].length >= outerLen) {
      return raw;
    }
  }

  return lines.slice(firstIdx + 1, lastIdx).join('\n');
}

function collapseNbspOnlyLines(prose: string, atLineStart: boolean): string {
  if (atLineStart) {
    return prose.replace(/(^|\r?\n)[ \t]*(?:&nbsp;|\u00A0)+[ \t]*(?=\r?\n|$)/g, '$1');
  }
  return prose.replace(/(\r?\n)[ \t]*(?:&nbsp;|\u00A0)+[ \t]*(?=\r?\n|$)/g, '$1');
}

function unescapeSafeProseBackslashes(prose: string): string {
  return prose.replace(/\\\\|\\([&'"])|\\!(?!\[)/g, (match, ch: string | undefined) => {
    if (match === '\\\\') return match;
    return ch ?? '!';
  });
}

function cleanProseMarkdownSegment(prose: string, atLineStart: boolean): string {
  const collapsed = collapseNbspOnlyLines(prose, atLineStart);
  const decoded = decodeSegmentEntities(collapsed, 'markdown', 2);
  const normalized = decoded.replace(/\u00A0/g, ' ').replace(ZERO_WIDTH_RE, '');
  return unescapeSafeProseBackslashes(normalized);
}

/**
 * Cleans AI-generated Markdown (Tidy, Mochi tool payloads, brainstorm prompts).
 * 1. Strips outer ```markdown / ```md / ```text fence ONLY when the entire response is wrapped.
 * 2. Outside code: decodes entities (mode: 'markdown'), replaces `\u00A0` -> ' ',
 *    strips `\u200B`/`\u200C`/`\u200D`/`\uFEFF`, collapses `&nbsp;`-only lines to '',
 *    and unescapes safe prose backslashes (`\&`, `\'`, `\"`, `\!(?!\[)`).
 */
export function cleanAiMarkdownOutput(raw: string): string {
  if (!raw) return raw;
  const unwrapped = stripOuterMarkdownFence(raw);
  return mapOutsideMarkdownCodeInternal(unwrapped, cleanProseMarkdownSegment);
}

/**
 * Cleans `@tiptap/markdown` `editor.getMarkdown()` output at serialization boundaries.
 * Reverses `encodeHtmlEntities` (`&amp;` -> `&`, safe math/arrow `&lt;`/`&gt;`) and `&nbsp;`
 * blank-paragraph artifacts outside code spans/fences without breaking intentional Markdown escapes
 * (`\*`, `\_`, `\[`, `\]`, `\~`, `\\`).
 */
export function serializeCleanTiptapMarkdown(rawFromEditor: string): string {
  if (!rawFromEditor) return rawFromEditor;
  return mapOutsideMarkdownCodeInternal(rawFromEditor, cleanProseMarkdownSegment);
}

/**
 * Plain-text metadata cleaner (titles, authors, summaries, tags, task titles, note excerpts).
 * Runs `decodeTextEntities(raw, { mode: 'plain' })`, converts `\u00A0` -> ' ', strips ZWSP/BOM,
 * and collapses consecutive horizontal spaces.
 */
export function cleanPlainText(raw: string): string {
  if (!raw) return raw;
  const decoded = decodeSegmentEntities(raw, 'plain', 2);
  return decoded
    .replace(/\u00A0/g, ' ')
    .replace(ZERO_WIDTH_RE, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const LIST_ITEM_LINE_RE = /^[ \t]*(?:[-+*]|\d+[.)])[ \t]+/;
const BLOCKQUOTE_LINE_RE = /^[ \t]*>/;
const PROSE_INDENT_RE = /^(?: {4,}|\t|\u3000)[ \t\u3000]*/;
const STANDALONE_ASTERISK_BREAK_RE = /^[ \t]*(?:\\?\*[ \t]*){3,}$/;

function normalizeProseLineStructure(prose: string, atLineStart: boolean): string {
  const lines = prose.split('\n');
  let inList = false;

  for (let i = 0; i < lines.length; i += 1) {
    const canModifyLineStart = i > 0 || atLineStart;
    if (!canModifyLineStart) continue;

    const rawLine = lines[i];
    const hasCr = rawLine.endsWith('\r');
    const line = hasCr ? rawLine.slice(0, -1) : rawLine;
    const trimmed = line.trim();

    if (trimmed === '') {
      inList = false;
      continue;
    }

    if (STANDALONE_ASTERISK_BREAK_RE.test(line)) {
      lines[i] = hasCr ? '---\r' : '---';
      inList = false;
      continue;
    }

    if (LIST_ITEM_LINE_RE.test(line)) {
      inList = true;
      continue;
    }

    if (BLOCKQUOTE_LINE_RE.test(line)) {
      inList = false;
      continue;
    }

    if (!inList && PROSE_INDENT_RE.test(line)) {
      const stripped = line.replace(/^[ \t\u3000]+/, '');
      lines[i] = hasCr ? `${stripped}\r` : stripped;
    } else if (!/^[ \t]/.test(line)) {
      inList = false;
    }
  }

  return lines.join('\n');
}

function repairProseEmphasis(prose: string): string {
  let out = prose;

  // 1. Unescape paired prose emphasis (\*text\*) produced when Turndown escapes author-typed *italics*.
  out = out.replace(
    /(?<!\\)\\\*([^\s*\r\n](?:[^*\r\n]*?[^\s*\r\n])?)\\\*/g,
    '*$1*',
  );

  // 2. Move accidental inner edge spaces outside **bold** delimiters.
  out = out.replace(
    /(?<![*\\])\*\*(?!\*)([ \t]+)([^\s*\r\n](?:[^*\r\n]*?[^\s*\r\n])?)([ \t]*)\*\*(?!\*)/g,
    '$1**$2**$3',
  );
  out = out.replace(
    /(?<![*\\])\*\*(?!\*)([^\s*\r\n](?:[^*\r\n]*?[^\s*\r\n])?)([ \t]+)\*\*(?!\*)/g,
    '**$1**$2',
  );

  // 3. Move accidental inner edge spaces outside *italic* delimiters (skipping bullet lists & spaced math).
  out = out.replace(
    /(?<=[\s(\["\u201C'\u2018\u2014\u2013-]|^)\*([ \t]+)(["\u201C'\u2018][^*\r\n]*?["\u201D'\u2019!?.,])([ \t]+)\*(?!\*)/g,
    '*$2*$3',
  );
  out = out.replace(
    /(?<![*\\])\*(?!\s|\*)([^\s*\r\n](?:[^*\r\n]*?[^\s*\r\n])?)([ \t]+)\*(?!\*)/g,
    '*$1*$2',
  );
  out = out.replace(
    /(?<=[\s(\["\u201C'\u2018\u2014\u2013-])\*([ \t]+)([^\s*\r\n](?:[^*\r\n]*?[^\s*\r\n])?)\*(?=[\s.,;:!?)\]"'\u201D\u2019\u2014\u2013-]|$)/g,
    '*$2*',
  );
  out = out.replace(
    /(?<=[\p{L}\p{N}])\*([ \t]+)([^\s*\r\n](?:[^*\r\n]*?[^\s*\r\n])?)\*(?!\*)/gu,
    ' *$2*',
  );

  // 4. Repair CommonMark flanking failures when emphasis sits tightly between punctuation and a letter:
  //    e.g. `*"Wait!"*he gasped.` -> `*"Wait!"* he gasped.` and `word*"quote"*` -> `word *"quote"*`.
  out = out.replace(
    /(?<=[\p{L}\p{N}])(\*{1,3})(?=["\u201C'\u2018(\[\u2014\u2013\u2026])([^*\r\n]+?)\1/gu,
    ' $1$2$1',
  );
  out = out.replace(
    /(?<![*\\])(\*{1,3})([^\s*\r\n][^*\r\n]*?["\u201D'\u2019!?.,:;\u2014\u2013\u2026)\]])\1(?=[\p{L}\p{N}])/gu,
    '$1$2$1 ',
  );

  return out;
}

/**
 * Fence- and inline-code-safe book prose normalizer (`R4-2`).
 * - Strips leading 4+ space / tab / full-width indents on prose paragraphs (outside fenced code & lists)
 *   so traditional book indentation never turns into Markdown code blocks.
 * - Normalizes standalone `***` / `* * *` scene-break lines to `---`.
 * - Repairs common fiction `*italic*` / `**bold**` defects (escaped `\*...*`, inner edge spaces,
 *   and tight punctuation-to-letter CommonMark flanking collisions).
 */
export function normalizeProseMarkdown(markdown: string): string {
  if (!markdown) return markdown;
  return mapOutsideMarkdownCodeInternal(markdown, (prose, atLineStart) => {
    const structured = normalizeProseLineStructure(prose, atLineStart);
    return repairProseEmphasis(structured);
  });
}
