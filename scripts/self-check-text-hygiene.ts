import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import StarterKit from '@tiptap/starter-kit';
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import {
  cleanAiMarkdownOutput,
  cleanPlainText,
  decodeTextEntities,
  mapOutsideMarkdownCode,
  serializeCleanTiptapMarkdown,
} from '@/lib/text/clean-markdown';
import { extractNoteExcerpt } from '@/components/notes/note-utils';
import {
  htmlToMarkdown,
  normalizeText,
  type SanitizerInstance,
} from '@/lib/import/sanitize';
import { parseServerHtml } from '@/lib/import/server-html-parser';
import { MOCHI_SYSTEM_INSTRUCTIONS } from '@/lib/mochi/app-manifest';

function createNodeSanitizer(): SanitizerInstance {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  return createDOMPurify(
    dom.window as unknown as Parameters<typeof createDOMPurify>[0],
  ) as unknown as SanitizerInstance;
}

function checkCase1SingleDoubleNumericAndSemicolonLess() {
  assert.equal(decodeTextEntities('Q&amp;A'), 'Q&A');
  assert.equal(decodeTextEntities('A &amp;amp; B'), 'A & B');
  assert.equal(decodeTextEntities('&quot;hi&quot;'), '"hi"');
  assert.equal(decodeTextEntities('&amp;quot;hi&amp;quot;'), '"hi"');
  assert.equal(decodeTextEntities('don&#39;t'), "don't");
  assert.equal(decodeTextEntities('don&#x27;t'), "don't");
  assert.equal(decodeTextEntities('a&nbsp;b'), 'a b');
  assert.equal(decodeTextEntities('foo&amp bar'), 'foo& bar');
  assert.equal(decodeTextEntities('foo&amp.'), 'foo&.');
  assert.equal(
    decodeTextEntities('&lsquo;a&rsquo; &ldquo;b&rdquo; &ndash; &mdash; &hellip;'),
    '‘a’ “b” – — …',
  );

  // Plain-text metadata cleaner strips zero-width chars, normalizes NBSP, collapses spaces.
  assert.equal(
    cleanPlainText('  Q&amp;amp;A\u00A0\u200B  &lt;Notes&gt;\uFEFF  '),
    'Q&A <Notes>',
  );
}

function checkCase2BoundaryGuard() {
  assert.equal(decodeTextEntities('foo&amplifier'), 'foo&amplifier');
  assert.equal(decodeTextEntities('bar&amp_baz'), 'bar&amp_baz');
  assert.equal(
    decodeTextEntities('foo&amplifier and bar&amp_baz and Q&amp end'),
    'foo&amplifier and bar&amp_baz and Q& end',
  );
}

function checkCase3CodePreservation() {
  const sample = [
    'Use `a &amp; b` and ``x &quot; y`` for Q&amp;A.',
    '',
    '```html',
    '<div>&amp; &nbsp; &lt;span&gt;</div>',
    '```',
    '',
    '~~~xml',
    '<item name="&quot;raw&quot;">&amp;</item>',
    '~~~',
  ].join('\n');

  const expected = [
    'Use `a &amp; b` and ``x &quot; y`` for Q&A.',
    '',
    '```html',
    '<div>&amp; &nbsp; &lt;span&gt;</div>',
    '```',
    '',
    '~~~xml',
    '<item name="&quot;raw&quot;">&amp;</item>',
    '~~~',
  ].join('\n');

  assert.equal(decodeTextEntities(sample, { mode: 'markdown' }), expected);
  assert.equal(cleanAiMarkdownOutput(sample), expected);
  assert.equal(serializeCleanTiptapMarkdown(sample), expected);

  // Verify mapOutsideMarkdownCode never transforms inline code or fenced blocks.
  const untouched = mapOutsideMarkdownCode(
    'prose `code` prose\n```\nfenced\n```\nend',
    (prose) => prose.toUpperCase(),
  );
  assert.equal(untouched, 'PROSE `code` PROSE\n```\nfenced\n```\nEND');
}

function checkCase4HtmlTagSafety() {
  assert.equal(decodeTextEntities('x &lt; y', { mode: 'markdown' }), 'x < y');
  assert.equal(decodeTextEntities('1 &lt;= 2', { mode: 'markdown' }), '1 <= 2');
  assert.equal(decodeTextEntities('a -&gt; b', { mode: 'markdown' }), 'a -> b');
  assert.equal(
    decodeTextEntities('&lt;script&gt;alert(1)&lt;/script&gt;', { mode: 'markdown' }),
    '&lt;script&gt;alert(1)&lt;/script&gt;',
  );
  assert.equal(
    decodeTextEntities('Discuss &lt;div class=&quot;x&quot;&gt; and x &lt; y.', {
      mode: 'markdown',
    }),
    'Discuss &lt;div class="x"&gt; and x < y.',
  );
  assert.equal(
    decodeTextEntities('&lt;script&gt;alert(1)&lt;/script&gt;', { mode: 'plain' }),
    '<script>alert(1)</script>',
  );
}

function checkCase5OuterFenceStripping() {
  const wrapped = [
    '```markdown',
    '# Title &amp; Heading',
    '',
    'Body with &quot;quotes&quot; and don&#39;t.',
    '```',
  ].join('\n');

  assert.equal(
    cleanAiMarkdownOutput(wrapped),
    '# Title & Heading\n\nBody with "quotes" and don\'t.',
  );

  const twoBlocks = [
    '```ts',
    'const x = "a &amp; b";',
    '```',
    '',
    'Between Q&amp;A blocks.',
    '',
    '```html',
    '<div>&amp;</div>',
    '```',
  ].join('\n');

  assert.equal(
    cleanAiMarkdownOutput(twoBlocks),
    [
      '```ts',
      'const x = "a &amp; b";',
      '```',
      '',
      'Between Q&A blocks.',
      '',
      '```html',
      '<div>&amp;</div>',
      '```',
    ].join('\n'),
  );
}

function checkCase6TiptapCleanupAndIntegrations() {
  const tiptapOutput = [
    'A &amp; B',
    '',
    '&nbsp;',
    '',
    'Hello\\! See ![alt](https://example.com/a.png) and \\*star\\* with \\_under\\_.',
    '',
    'Inline `a &amp; b` stays raw.',
  ].join('\n');

  assert.equal(
    serializeCleanTiptapMarkdown(tiptapOutput),
    [
      'A & B',
      '',
      '',
      '',
      'Hello! See ![alt](https://example.com/a.png) and \\*star\\* with \\_under\\_.',
      '',
      'Inline `a &amp; b` stays raw.',
    ].join('\n'),
  );

  // Real @tiptap/markdown round-trip with ampersand + inline code
  const manager = new MarkdownManager({
    extensions: [StarterKit, Markdown],
  });
  const doc = manager.parse('Eigenvalues & Eigenvectors with `a &amp; b`.');
  const cleaned = serializeCleanTiptapMarkdown(manager.serialize(doc));
  assert.ok(
    cleaned.includes('Eigenvalues & Eigenvectors'),
    `Expected clean ampersand from Tiptap round-trip, got: ${cleaned}`,
  );
  assert.ok(
    cleaned.includes('`a &amp; b`'),
    `Expected raw inline code from Tiptap round-trip, got: ${cleaned}`,
  );

  // Note excerpt cleanup
  assert.equal(
    extractNoteExcerpt(
      '# Q&amp;A Notes\n\nBody with Q\\&amp;A, 2 \\* 3, foo\\_bar, \\[1\\], Hello\\! and &quot;ok&quot;.',
      'Q&A Notes',
    ),
    'Body with Q&A, 2 * 3, foo_bar, [1], Hello! and "ok".',
  );

  // Importer normalizeText + htmlToMarkdown + server-html-parser metadata hygiene
  assert.equal(
    normalizeText('\uFEFFHello\u200B\u200C\u200D\u00A0World'),
    'Hello World',
  );

  const sanitizer = createNodeSanitizer();
  const converted = htmlToMarkdown(
    '<p>Q&amp;amp;A&amp;nbsp;test and &amp;lt;script&amp;gt;x&amp;lt;/script&amp;gt;</p><pre><code>a &amp;amp; b</code></pre>',
    sanitizer,
  );
  assert.ok(
    converted.includes('Q&A test'),
    `Expected double-encoded entities decoded in prose, got: ${converted}`,
  );
  assert.ok(
    converted.includes('&lt;script&gt;x&lt;/script&gt;'),
    `Expected escaped script tag preserved, got: ${converted}`,
  );
  assert.ok(
    converted.includes('a &amp; b'),
    `Expected code block entity preserved, got: ${converted}`,
  );

  const parsedServer = parseServerHtml(
    `<!doctype html><html><head>
      <title>A &amp;amp; B\u00A0Guide</title>
      <meta name="author" content="Jane &amp;amp; John\u200B" />
      <meta name="description" content="Notes &amp;quot;clean&amp;quot;\u00A0summary" />
    </head><body><article><p>Read Q&amp;amp;A&amp;nbsp;now.</p></article></body></html>`,
    'https://example.com/guide',
  );
  assert.equal(parsedServer.title, 'A & B Guide');
  assert.equal(parsedServer.author, 'Jane & John');
  assert.equal(parsedServer.summary, 'Notes "clean" summary');
  assert.equal(parsedServer.chapters[0]?.contentMarkdown, 'Read Q&A now.');

  // Mochi system instructions forbid echoing XML-escaped entities from <workspace_context>
  assert.ok(
    MOCHI_SYSTEM_INSTRUCTIONS.includes('&amp;') &&
      MOCHI_SYSTEM_INSTRUCTIONS.includes('<workspace_context>'),
    'MOCHI_SYSTEM_INSTRUCTIONS must forbid echoing XML-escaped entities from <workspace_context>',
  );
}

// Mirrors the fence-safe chunkMarkdown logic in src/app/api/ai/tidy-markdown/route.ts
// (kept non-exported in route.ts so Next.js App Router build validation never rejects extra route exports).
function splitIntoFenceSafeBlocks(input: string): string[] {
  const lines = input.replace(/\r\n/g, '\n').split('\n');
  const blocks: string[] = [];
  let buf: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  const flushProse = () => {
    if (buf.length === 0) return;
    const text = buf.join('\n').trim();
    if (text) blocks.push(text);
    buf = [];
  };

  for (const line of lines) {
    if (!inFence) {
      const btMatch = line.match(/^ {0,3}(`{3,})([^`]*)$/);
      const tildeMatch = !btMatch ? line.match(/^ {0,3}(~{3,})(.*)$/) : null;
      const openMatch = btMatch ?? tildeMatch;

      if (openMatch) {
        flushProse();
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        buf.push(line);
        continue;
      }

      if (line.trim() === '') {
        flushProse();
      } else {
        buf.push(line);
      }
    } else {
      buf.push(line);
      const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (
        closeMatch &&
        closeMatch[1][0] === fenceChar &&
        closeMatch[1].length >= fenceLen
      ) {
        blocks.push(buf.join('\n'));
        buf = [];
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }

  if (buf.length > 0) {
    const tail = inFence ? buf.join('\n') : buf.join('\n').trim();
    if (tail) blocks.push(tail);
  }

  return blocks;
}

function chunkMarkdownMirror(
  input: string,
  chunkLimit = 12_000,
): Array<{ context: string; body: string }> {
  if (input.length <= chunkLimit) {
    return [{ context: '', body: input }];
  }

  const blocks = splitIntoFenceSafeBlocks(input);
  const chunks: Array<{ context: string; body: string }> = [];
  let current: string[] = [];
  let currentLen = 0;
  let lastContext = '';

  const flush = () => {
    const body = current.join('\n\n').trim();
    if (!body) return;
    chunks.push({ context: lastContext, body });
    const tail = current[current.length - 1]?.trim() ?? '';
    lastContext =
      /^ {0,3}(?:`{3,}|~{3,})/.test(tail) && tail.length > 1_500
        ? ''
        : tail.length > 1_500
          ? tail.slice(-1_500)
          : tail;
    current = [];
    currentLen = 0;
  };

  for (const block of blocks) {
    if (!block.trim()) continue;
    if (currentLen > 0 && currentLen + block.length + 2 > chunkLimit) {
      flush();
    }
    current.push(block);
    currentLen += block.length + 2;
  }
  flush();

  return chunks;
}

function hasBalancedFences(markdown: string): boolean {
  const lines = markdown.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (const line of lines) {
    if (!inFence) {
      const btMatch = line.match(/^ {0,3}(`{3,})([^`]*)$/);
      const tildeMatch = !btMatch ? line.match(/^ {0,3}(~{3,})(.*)$/) : null;
      const openMatch = btMatch ?? tildeMatch;
      if (openMatch) {
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
      }
    } else {
      const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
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
  return !inFence;
}

function checkCase7FenceSafeChunking() {
  const routePath = path.resolve(
    process.cwd(),
    'src/app/api/ai/tidy-markdown/route.ts',
  );
  const routeSource = fs.readFileSync(routePath, 'utf8');
  assert.ok(
    routeSource.includes('splitIntoFenceSafeBlocks') &&
      routeSource.includes('Decode stray HTML entities'),
    'tidy-markdown route.ts must use fence-safe block splitting and entity hygiene instructions',
  );

  // 1) >12 KB document with prose + fenced backtick block containing blank lines + trailing prose
  const introProse = Array.from(
    { length: 40 },
    (_, i) => `Paragraph ${i}: ${'alpha '.repeat(35).trim()}.`,
  ).join('\n\n');

  const bigCodeBlock = [
    '```ts',
    ...Array.from(
      { length: 120 },
      (_, i) => `export const fn${i} = () => {\n  return "${'x'.repeat(80)}";\n};\n`,
    ),
    '```',
  ].join('\n');

  const tildeBlock = [
    '~~~markdown',
    'Inside tilde fence:',
    '',
    '```js',
    'const nested = true;',
    '```',
    '',
    'Still inside tilde fence.',
    '~~~',
  ].join('\n');

  const outroProse = Array.from(
    { length: 20 },
    (_, i) => `Closing ${i}: ${'omega '.repeat(35).trim()}.`,
  ).join('\n\n');

  const fullDoc = [introProse, bigCodeBlock, tildeBlock, outroProse].join('\n\n');
  assert.ok(fullDoc.length > 12_000, 'Test document must exceed CHUNK_LIMIT (12,000 chars)');

  const chunks = chunkMarkdownMirror(fullDoc, 12_000);
  assert.ok(chunks.length >= 3, `Expected >= 3 chunks, got ${chunks.length}`);

  for (const [idx, chunk] of chunks.entries()) {
    assert.equal(
      hasBalancedFences(chunk.body),
      true,
      `Chunk ${idx} must never have an unclosed/split fenced code block`,
    );
  }

  const codeChunk = chunks.find((c) => c.body.includes('export const fn0'));
  assert.ok(codeChunk, 'Expected chunk containing bigCodeBlock');
  assert.ok(
    codeChunk.body.includes('export const fn119'),
    'Entire >12 KB fenced code block with blank lines must remain intact in a single chunk',
  );

  const tildeChunk = chunks.find((c) => c.body.includes('~~~markdown'));
  assert.ok(tildeChunk, 'Expected chunk containing tildeBlock');
  assert.ok(
    tildeChunk.body.includes('Still inside tilde fence.\n~~~'),
    'Tilde fenced block containing nested backticks and blank lines must remain intact',
  );
}

checkCase1SingleDoubleNumericAndSemicolonLess();
checkCase2BoundaryGuard();
checkCase3CodePreservation();
checkCase4HtmlTagSafety();
checkCase5OuterFenceStripping();
checkCase6TiptapCleanupAndIntegrations();
checkCase7FenceSafeChunking();

console.log(
  'self-check-text-hygiene: OK (all 7 R3-1 hygiene, safety, Tiptap, importer & fence-safe chunking assertions passed)',
);
