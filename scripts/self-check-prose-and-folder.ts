import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import { createArisiumDb } from '@/lib/db/dexie';
import {
  buildBookFromFolderSelection,
  classifyFolderFiles,
  findMatchingLibraryBook,
  parseMarkdownImport,
  parseTextImport,
  updateExistingBookChapters,
  type FolderFileInput,
  type ImportedBook,
} from '@/lib/import';
import {
  htmlToMarkdown,
  renderMarkdownToSafeHtml,
  type SanitizerInstance,
} from '@/lib/import/sanitize';
import { parseServerHtml } from '@/lib/import/server-html-parser';
import { normalizeProseMarkdown } from '@/lib/text/clean-markdown';
import type { DocumentChapter, LibraryItem } from '@/lib/types';

function createNodeSanitizer(): SanitizerInstance {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  return createDOMPurify(
    dom.window as unknown as Parameters<typeof createDOMPurify>[0],
  ) as unknown as SanitizerInstance;
}

function checkR42ProseFormatting() {
  const sanitizer = createNodeSanitizer();

  // 1. 4-space & tab indented book paragraphs must NEVER render inside <pre><code>
  const indentedBookProse = [
    '    The rain tapped against the attic window.',
    '',
    '\tShe turned the page without looking up.',
    '',
    '\u3000Full-width indented dialogue line.',
  ].join('\n');

  const renderedIndented = renderMarkdownToSafeHtml(indentedBookProse, sanitizer);
  assert.ok(
    !renderedIndented.includes('<pre>') && !renderedIndented.includes('<code>'),
    `Indented prose must not render as code block, got: ${renderedIndented}`,
  );
  assert.ok(renderedIndented.includes('<p>The rain tapped against the attic window.</p>'));
  assert.ok(renderedIndented.includes('<p>She turned the page without looking up.</p>'));
  assert.ok(renderedIndented.includes('<p>Full-width indented dialogue line.</p>'));

  // 2. Genuine fenced code blocks (```ts and ~~~) remain 100% intact as <pre><code>
  const fencedSample = [
    '    Indented intro paragraph.',
    '',
    '```ts',
    '    const keepIndent = true;',
    'function run(a: number) {',
    '  return a * 2;',
    '}',
    '```',
    '',
    '~~~js',
    '    const tildeKept = 42;',
    '~~~',
    '',
    'Inline `    code *not italic*` stays untouched.',
  ].join('\n');

  const renderedFenced = renderMarkdownToSafeHtml(fencedSample, sanitizer);
  assert.ok(
    renderedFenced.includes('<p>Indented intro paragraph.</p>'),
    `Expected indented prose paragraph before fence, got: ${renderedFenced}`,
  );
  assert.ok(
    renderedFenced.includes('<pre><code class="language-ts">') &&
      renderedFenced.includes('    const keepIndent = true;'),
    `Expected backtick fenced code block preserved with indentation, got: ${renderedFenced}`,
  );
  assert.ok(
    renderedFenced.includes('<pre><code class="language-js">') &&
      renderedFenced.includes('    const tildeKept = 42;'),
    `Expected tilde fenced code block preserved, got: ${renderedFenced}`,
  );
  assert.ok(
    renderedFenced.includes('<code>    code *not italic*</code>'),
    `Expected inline code preserved, got: ${renderedFenced}`,
  );

  // 3. HTML paragraphs with &nbsp; indents & emphasis edge spaces -> clean Markdown & HTML
  const messyBookHtml = [
    '<p>&nbsp;&nbsp;&nbsp;&nbsp;He paused at the door and <em>whispered </em>softly.</p>',
    '<p>She answered <em>&nbsp;quietly&nbsp;</em> before turning away.</p>',
    '<p>Empty<em></em> tags<em>   </em>disappear and <strong> bold </strong> stays clean.</p>',
    '<p>Adjacent <em>a</em><em>b</em> and <em>first </em><em>second</em> and <em>third</em><em> fourth</em> and <strong>hi</strong><strong>there</strong>.</p>',
  ].join('');

  const mdFromHtml = htmlToMarkdown(messyBookHtml, sanitizer);
  assert.ok(
    !mdFromHtml.startsWith('    '),
    `NBSP indent must not produce 4-space markdown indent, got: ${JSON.stringify(mdFromHtml)}`,
  );
  assert.ok(
    mdFromHtml.includes('He paused at the door and *whispered* softly.'),
    `Trailing space inside <em> must move outside *, got: ${mdFromHtml}`,
  );
  assert.ok(
    mdFromHtml.includes('She answered  *quietly*  before turning away.') ||
      mdFromHtml.includes('She answered *quietly* before turning away.'),
    `Leading+trailing NBSP inside <em> must move outside *, got: ${mdFromHtml}`,
  );
  assert.ok(
    mdFromHtml.includes('Empty tags disappear and **bold** stays clean.'),
    `Empty <em> must emit no delimiters and <strong> spaces move outside, got: ${mdFromHtml}`,
  );
  assert.ok(
    mdFromHtml.includes('Adjacent *ab* and *first* *second* and *third* *fourth* and **hithere**.'),
    `Adjacent emphasis/strong tags must not fuse into broken *a**b*, got: ${mdFromHtml}`,
  );

  const roundTripHtml = renderMarkdownToSafeHtml(mdFromHtml, sanitizer);
  assert.ok(
    !roundTripHtml.includes('<pre>') && !roundTripHtml.includes('*'),
    `Round-tripped HTML must contain zero broken asterisks or <pre>, got: ${roundTripHtml}`,
  );
  assert.ok(roundTripHtml.includes('<em>whispered</em>'));
  assert.ok(roundTripHtml.includes('<em>quietly</em>'));
  assert.ok(roundTripHtml.includes('<strong>bold</strong>'));
  assert.ok(roundTripHtml.includes('<em>ab</em>'));

  // 4. Server HTML parser mirrors exact Turndown + normalizeProseMarkdown fixes
  const ao3Messy = `
    <html><body>
      <div class="preface group"><h2 class="title">Prose Check</h2></div>
      <div id="chapters">
        <div class="chapter" id="chapter-1">
          <h3 class="title">Chapter 1</h3>
          <div class="userstuff module">
            <p>&nbsp;&nbsp;&nbsp;&nbsp;<em>"Wait!"</em>he gasped while <em>a</em><em>b</em> ran.</p>
            <p>She spoke <em> softly </em> in the dark.</p>
            <p>* * *</p>
          </div>
        </div>
      </div>
    </body></html>`;
  const parsedServer = parseServerHtml(
    ao3Messy,
    'https://archiveofourown.org/works/777?view_full_work=true&view_adult=true',
  );
  const serverMd = parsedServer.chapters[0]?.contentMarkdown ?? '';
  assert.ok(
    serverMd.includes('*"Wait!"* he gasped'),
    `Server HTML parser must fix tight punctuation-to-letter emphasis, got: ${serverMd}`,
  );
  assert.ok(
    serverMd.includes('*ab*'),
    `Server HTML parser must prevent broken adjacent emphasis fusion, got: ${serverMd}`,
  );
  assert.ok(
    serverMd.includes('She spoke *softly* in the dark.'),
    `Server HTML parser must move inner emphasis spaces outside, got: ${serverMd}`,
  );
  assert.ok(
    serverMd.includes('---'),
    `Server HTML parser must normalize scene breaks to ---, got: ${serverMd}`,
  );

  // 5. Tight punctuation-to-letter emphasis collisions, escaped \*whispered\*, scene breaks
  const tightAndEscaped = [
    '*"Wait!"*he gasped.',
    "*'Wait,'*he said quietly.",
    'He muttered word*"quote"* aloud.',
    'She \\*whispered\\* the password.',
    '',
    '***',
    '',
    '* * *',
  ].join('\n');

  const normalizedTight = normalizeProseMarkdown(tightAndEscaped);
  assert.ok(normalizedTight.includes('*"Wait!"* he gasped.'));
  assert.ok(normalizedTight.includes("*'Wait,'* he said quietly."));
  assert.ok(normalizedTight.includes('word *"quote"* aloud.'));
  assert.ok(normalizedTight.includes('She *whispered* the password.'));
  assert.ok(!normalizedTight.includes('***') && !normalizedTight.includes('* * *'));

  const tightHtml = renderMarkdownToSafeHtml(tightAndEscaped, sanitizer);
  assert.ok(tightHtml.includes('<em>"Wait!"</em> he gasped.'));
  assert.ok(tightHtml.includes("<em>'Wait,'</em> he said quietly."));
  assert.ok(tightHtml.includes('word <em>"quote"</em> aloud.'));
  assert.ok(tightHtml.includes('She <em>whispered</em> the password.'));
  assert.ok((tightHtml.match(/<hr/g) ?? []).length === 2);

  // 6. parseMarkdownImport & parseTextImport apply normalizeProseMarkdown
  const mdImport = parseMarkdownImport(
    '# Chapter Test\n\n    Indented prose with \\*italics\\* and *"Wait!"*he gasped.',
    'Fallback',
  );
  assert.ok(
    mdImport.chapters[0].contentMarkdown.includes(
      'Indented prose with *italics* and *"Wait!"* he gasped.',
    ),
  );

  const txtImport = parseTextImport(
    '    Indented txt line.\n\n\tAnother tab-indented paragraph with \\*soft\\* emphasis.',
    'Plain Text Book',
  );
  assert.ok(
    txtImport.chapters[0].contentMarkdown.includes('Indented txt line.') &&
      !txtImport.chapters[0].contentMarkdown.startsWith('    ') &&
      txtImport.chapters[0].contentMarkdown.includes('*soft*'),
  );

  // 7. AI Tidy route instructions forbid 4-space prose indentation & enforce clean emphasis
  const tidyRouteSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/app/api/ai/tidy-markdown/route.ts'),
    'utf8',
  );
  assert.ok(
    tidyRouteSource.includes('4 or more spaces') &&
      tidyRouteSource.includes('CommonMark emphasis flanking'),
    'tidy-markdown route.ts must forbid 4-space prose indents and require clean emphasis flanking',
  );

  console.log('PASS R4-2: Prose formatting, Turndown rules, marked tokenizer & fenced code preservation');
}

function checkR44FolderImport() {
  // Realistic d:\AoT-Stuff-shaped folder fixture
  const aotFixture: FolderFileInput[] = [
    {
      relativePath: 'AoT-Stuff/chapters/chapter-10.md',
      name: 'chapter-10.md',
      content: '# Chapter 10: Beyond the Wall\n\n    Ten chapters in and the wind still howled.\n',
    },
    {
      relativePath: 'AoT-Stuff/chapters/chapter-02.md',
      name: 'chapter-02.md',
      content: '# Chapter 2: Iron Rain\n\nThe scouts rode before dawn with \\*quiet\\* resolve.\n',
    },
    {
      relativePath: 'AoT-Stuff/chapters/epilogue.md',
      name: 'epilogue.md',
      content: '# Epilogue: Quiet Harbor\n\nYears later, the sea stayed calm.\n',
    },
    {
      relativePath: 'AoT-Stuff/chapters/chapter-01.md',
      name: 'chapter-01.md',
      content: '# Chapter 1: Gravity\n\n*"Wait!"*he called across the courtyard.\n',
    },
    {
      relativePath: 'AoT-Stuff/chapters/prologue.md',
      name: 'prologue.md',
      content: '# Prologue: Ash and Salt\n\nBefore the gates fell, the bells rang twice.\n',
    },
    {
      relativePath: 'AoT-Stuff/.cursor/rules/role.mdc',
      name: 'role.mdc',
      content: '---\ndescription: Writing rules\n---\nKeep pacing tight.\n',
    },
    {
      relativePath: 'AoT-Stuff/outline/master-outline.md',
      name: 'master-outline.md',
      content: '# Master Outline\n\nAct 1 beats and scene cards.\n',
    },
    {
      relativePath: 'AoT-Stuff/references/story-bible.md',
      name: 'story-bible.md',
      content: '# Story Bible\n\nCharacter arcs and lore notes.\n',
    },
    {
      relativePath: 'AoT-Stuff/brief.md',
      name: 'brief.md',
      content: [
        '---',
        'title: "Beyond the Outer Wall"',
        'author: "Aris"',
        'fandom: "Attack on Titan"',
        'tags: [Canon Divergence, Slow Burn]',
        'summary: "A multi-chapter AU drafted across local Markdown chapters."',
        '---',
        '',
        '# Brief',
        'Working notes for the fic.',
      ].join('\n'),
    },
  ];

  const preview = classifyFolderFiles(aotFixture, 'AoT-Stuff');

  // Metadata extracted from brief.md without adding brief.md as a chapter
  assert.equal(preview.title, 'Beyond the Outer Wall');
  assert.equal(preview.author, 'Aris');
  assert.equal(
    preview.summary,
    'A multi-chapter AU drafted across local Markdown chapters.',
  );
  assert.deepEqual(preview.tags, ['Attack on Titan', 'Canon Divergence', 'Slow Burn']);
  assert.equal(preview.metadataSourcePath, 'AoT-Stuff/brief.md');

  // Exact chapter order: Prologue -> Chapter 1 -> Chapter 2 -> Chapter 10 -> Epilogue
  assert.equal(preview.includedFiles.length, 5);
  assert.deepEqual(
    preview.includedFiles.map((f) => f.chapterTitle),
    [
      'Prologue: Ash and Salt',
      'Chapter 1: Gravity',
      'Chapter 2: Iron Rain',
      'Chapter 10: Beyond the Wall',
      'Epilogue: Quiet Harbor',
    ],
  );

  // Automatic exclusion of all 4 workspace files
  assert.equal(preview.skippedFiles.length, 4);
  const skippedPaths = new Set(preview.skippedFiles.map((f) => f.relativePath));
  assert.ok(skippedPaths.has('AoT-Stuff/.cursor/rules/role.mdc'));
  assert.ok(skippedPaths.has('AoT-Stuff/outline/master-outline.md'));
  assert.ok(skippedPaths.has('AoT-Stuff/references/story-bible.md'));
  assert.ok(skippedPaths.has('AoT-Stuff/brief.md'));

  // Leading H1 deduplicated from chapter bodies & prose normalized
  const ch1 = preview.includedFiles[1];
  assert.ok(
    !ch1.bodyMarkdown.startsWith('# Chapter 1: Gravity'),
    `Leading H1 must be stripped to prevent duplicate Reader heading, got: ${ch1.bodyMarkdown}`,
  );
  assert.equal(ch1.bodyMarkdown, '*"Wait!"* he called across the courtyard.');

  const ch2 = preview.includedFiles[2];
  assert.equal(ch2.bodyMarkdown, 'The scouts rode before dawn with *quiet* resolve.');

  const ch10 = preview.includedFiles[3];
  assert.equal(ch10.bodyMarkdown, 'Ten chapters in and the wind still howled.');

  // Build final ImportedBook from default selection
  const selectedSet = new Set(preview.includedFiles.map((f) => f.relativePath));
  const book = buildBookFromFolderSelection(preview, selectedSet);
  assert.equal(book.sourceType, 'md');
  assert.equal(book.title, 'Beyond the Outer Wall');
  assert.equal(book.chapters.length, 5);
  assert.equal(book.chapters[0].title, 'Prologue: Ash and Salt');
  assert.equal(book.chapters[3].title, 'Chapter 10: Beyond the Wall');
  assert.equal(book.chapters[4].title, 'Epilogue: Quiet Harbor');
  assert.equal(book.totalWordCount, preview.totalWordCount);

  // Toggling a file out recalculates chapters & words cleanly
  selectedSet.delete('AoT-Stuff/chapters/epilogue.md');
  const trimmedBook = buildBookFromFolderSelection(preview, selectedSet);
  assert.equal(trimmedBook.chapters.length, 4);
  assert.ok(trimmedBook.totalWordCount < book.totalWordCount);

  // Fallback title from humanized rootFolderName when no brief.md exists
  const flatNoBrief = classifyFolderFiles(
    [
      {
        relativePath: 'chapters/chapter-02.md',
        name: 'chapter-02.md',
        content: 'Second chapter body without H1.',
      },
      {
        relativePath: 'chapters/chapter-01.md',
        name: 'chapter-01.md',
        content: 'First chapter body without H1.',
      },
      {
        relativePath: 'chapters/afterword.md',
        name: 'afterword.md',
        content: 'Thanks for reading.',
      },
      {
        relativePath: 'stray-scratch.md',
        name: 'stray-scratch.md',
        content: 'Loose root scratch file outside chapters/.',
      },
    ],
    'AoT-Stuff',
  );
  assert.equal(flatNoBrief.title, 'AoT Stuff');
  assert.deepEqual(
    flatNoBrief.includedFiles.map((f) => f.chapterTitle),
    ['Chapter 1', 'Chapter 2', 'Afterword'],
  );
  assert.equal(flatNoBrief.skippedFiles.length, 1);
  assert.equal(flatNoBrief.skippedFiles[0].skipReason, 'Outside chapters/');

  console.log('PASS R4-4: Multi-chapter .md folder classification, sorting, metadata & H1 dedup');
}

function checkPass22StarterKitManifest() {
  const starterKitFixture: FolderFileInput[] = [
    {
      relativePath: 'glass-harbor-fic/AGENTS.md',
      name: 'AGENTS.md',
      content: '# Agent Instructions\n\nFollow spoiler policy and prose pacing.\n',
    },
    {
      relativePath: 'glass-harbor-fic/fic-manifest.json',
      name: 'fic-manifest.json',
      content: JSON.stringify(
        {
          schema: 'arisium-fic-project/v1',
          projectId: 'proj-glass-harbor-001',
          slug: 'glass-harbor-fic',
          title: 'Glass Harbor',
          author: 'Aris',
          fandoms: ['Original Work', 'Attack on Titan'],
          tags: ['Slow Burn', 'Found Family'],
          summary: 'Two cartographers trace a vanished shoreline after the thaw.',
          chaptersDir: 'chapters',
          spoilerPolicy: 'strict_surprise',
          createdAt: '2026-06-01T00:00:00.000Z',
        },
        null,
        2,
      ),
    },
    {
      relativePath: 'glass-harbor-fic/brief.md',
      name: 'brief.md',
      content: [
        '---',
        'title: "Draft Fallback Title"',
        'author: "Brief Author"',
        'tags: [Draft Tag]',
        'summary: "Brief summary should yield to fic-manifest.json."',
        '---',
        '',
        '# Project Brief',
        'Working premise.',
      ].join('\n'),
    },
    {
      relativePath: 'glass-harbor-fic/rules/story-rules.md',
      name: 'story-rules.md',
      content: '# Authoring Rules\n\nKeep dialogue grounded.\n',
    },
    {
      relativePath: 'glass-harbor-fic/.agents/continuity-auditor.md',
      name: 'continuity-auditor.md',
      content: '# Act Continuity Auditor\n\nRead-only once per Act.\n',
    },
    {
      relativePath: 'glass-harbor-fic/docs/prompts/TEMPLATE.md',
      name: 'TEMPLATE.md',
      content: '# Preset Prepared Prompt Template\n\n8-section structure.\n',
    },
    {
      relativePath: 'glass-harbor-fic/docs/prompts/pass-1-pre-authoring.md',
      name: 'pass-1-pre-authoring.md',
      content: '# Pass 1 Pre-Authoring\n\nOutline beats before drafting.\n',
    },
    {
      relativePath: 'glass-harbor-fic/docs/prompts/pass-2-act-1.md',
      name: 'pass-2-act-1.md',
      content: '# Pass 2 Act 1\n\nDraft scene by scene.\n',
    },
    {
      relativePath: 'glass-harbor-fic/tools/verify-chapters.mjs',
      name: 'verify-chapters.mjs',
      content: 'console.log("verifier");\n',
    },
    {
      relativePath: 'glass-harbor-fic/tools/README.md',
      name: 'README.md',
      content: '# Verifier notes\n',
    },
    {
      relativePath: 'glass-harbor-fic/outline/master-outline.md',
      name: 'master-outline.md',
      content: '# Master Outline\n\nAct I through Act III.\n',
    },
    {
      relativePath: 'glass-harbor-fic/references/story-bible.md',
      name: 'story-bible.md',
      content: '# Story Bible\n\nHarbor map and character ledger.\n',
    },
    {
      relativePath: 'glass-harbor-fic/references/continuity-ledger.md',
      name: 'continuity-ledger.md',
      content: '# Continuity Ledger\n\nLive handoff state.\n',
    },
    {
      relativePath: 'glass-harbor-fic/chapters/.gitkeep',
      name: '.gitkeep',
      content: '',
    },
    {
      relativePath: 'glass-harbor-fic/chapters/chapter-02.md',
      name: 'chapter-02.md',
      content: '# Chapter 2: Low Tide\n\nThe lantern glass fogged before midnight.\n',
    },
    {
      relativePath: 'glass-harbor-fic/chapters/chapter-01.md',
      name: 'chapter-01.md',
      content: '# Chapter 1: Salt Line\n\nHarbor bells sounded twice across the pier.\n',
    },
  ];

  const preview = classifyFolderFiles(starterKitFixture, 'glass-harbor-fic');

  // Manifest metadata overrides brief.md and folder name
  assert.equal(preview.manifestDetected, true);
  assert.equal(preview.projectId, 'proj-glass-harbor-001');
  assert.equal(preview.title, 'Glass Harbor');
  assert.equal(preview.author, 'Aris');
  assert.equal(
    preview.summary,
    'Two cartographers trace a vanished shoreline after the thaw.',
  );
  assert.deepEqual(preview.tags, [
    'Original Work',
    'Attack on Titan',
    'Slow Burn',
    'Found Family',
  ]);
  assert.equal(preview.metadataSourcePath, 'glass-harbor-fic/fic-manifest.json');

  // ONLY the 2 chapters are included, in exact order
  assert.equal(preview.includedFiles.length, 2);
  assert.deepEqual(
    preview.includedFiles.map((f) => f.chapterTitle),
    ['Chapter 1: Salt Line', 'Chapter 2: Low Tide'],
  );

  // Neither fic-manifest.json, tools/verify-chapters.mjs, nor .gitkeep appear in classified chapter lists
  const allPaths = new Set(preview.files.map((f) => f.relativePath));
  assert.equal(allPaths.has('glass-harbor-fic/fic-manifest.json'), false);
  assert.equal(allPaths.has('glass-harbor-fic/tools/verify-chapters.mjs'), false);
  assert.equal(allPaths.has('glass-harbor-fic/chapters/.gitkeep'), false);

  // All starter-kit workspace files are auto-skipped
  const skippedPaths = new Set(preview.skippedFiles.map((f) => f.relativePath));
  for (const expectedSkipped of [
    'glass-harbor-fic/AGENTS.md',
    'glass-harbor-fic/brief.md',
    'glass-harbor-fic/rules/story-rules.md',
    'glass-harbor-fic/.agents/continuity-auditor.md',
    'glass-harbor-fic/docs/prompts/TEMPLATE.md',
    'glass-harbor-fic/docs/prompts/pass-1-pre-authoring.md',
    'glass-harbor-fic/docs/prompts/pass-2-act-1.md',
    'glass-harbor-fic/tools/README.md',
    'glass-harbor-fic/outline/master-outline.md',
    'glass-harbor-fic/references/story-bible.md',
    'glass-harbor-fic/references/continuity-ledger.md',
  ]) {
    assert.ok(
      skippedPaths.has(expectedSkipped),
      `Expected starter-kit file to be auto-skipped: ${expectedSkipped}`,
    );
  }

  // Custom chaptersDir in fic-manifest.json is honored
  const customDirPreview = classifyFolderFiles(
    [
      {
        relativePath: 'custom-fic/fic-manifest.json',
        name: 'fic-manifest.json',
        content: JSON.stringify({
          schema: 'arisium-fic-project/v1',
          projectId: 'proj-custom-dir',
          title: 'Custom Dir Story',
          chaptersDir: 'manuscript',
        }),
      },
      {
        relativePath: 'custom-fic/manuscript/chapter-01.md',
        name: 'chapter-01.md',
        content: '# Chapter 1\n\nInside custom manuscript directory.\n',
      },
      {
        relativePath: 'custom-fic/stray.md',
        name: 'stray.md',
        content: 'Loose root note outside manuscript directory.\n',
      },
    ],
    'custom-fic',
  );
  assert.equal(customDirPreview.manifestDetected, true);
  assert.equal(customDirPreview.includedFiles.length, 1);
  assert.equal(
    customDirPreview.includedFiles[0].relativePath,
    'custom-fic/manuscript/chapter-01.md',
  );
  assert.equal(customDirPreview.skippedFiles.length, 1);
  assert.equal(customDirPreview.skippedFiles[0].skipReason, 'Outside manuscript/');

  // Malformed fic-manifest.json fails gracefully to brief.md / folder name
  const malformedPreview = classifyFolderFiles(
    [
      {
        relativePath: 'broken-json-fic/fic-manifest.json',
        name: 'fic-manifest.json',
        content: '{ not valid json',
      },
      {
        relativePath: 'broken-json-fic/chapters/chapter-01.md',
        name: 'chapter-01.md',
        content: '# Chapter 1\n\nStill imports cleanly.\n',
      },
    ],
    'broken-json-fic',
  );
  assert.equal(malformedPreview.manifestDetected, false);
  assert.equal(malformedPreview.projectId, null);
  assert.equal(malformedPreview.title, 'broken json fic');
  assert.equal(malformedPreview.includedFiles.length, 1);

  console.log('PASS Pass 22E-1: Starter-kit fic-manifest.json, AGENTS.md & workspace filtering');
}

async function checkPass22IncrementalBookUpdate() {
  const testDb = createArisiumDb(`arisium-test-folder-roundtrip-${Date.now()}`);

  const docId = crypto.randomUUID();
  const existingDoc: LibraryItem = {
    id: docId,
    title: 'Glass Harbor',
    author: 'Aris',
    sourceType: 'md',
    sourceUrl: null,
    summary: 'Original summary.',
    tags: ['Original Work'],
    coverAccent: 'forest',
    wordCount: 900,
    chapterCount: 2,
    isBookmarked: true,
    currentChapterIndex: 1,
    scrollProgress: 0.5,
    lastReadAt: 777_000,
    createdAt: 1000,
    updatedAt: 5000,
    deletedAt: null,
  };

  const deletedDoc: LibraryItem = {
    ...existingDoc,
    id: crypto.randomUUID(),
    title: 'Deleted Twin',
    deletedAt: 6000,
  };

  const ch0: DocumentChapter = {
    id: crypto.randomUUID(),
    documentId: docId,
    chapterIndex: 0,
    title: 'Chapter 1: Salt Line',
    contentMarkdown: 'Harbor bells sounded twice across the pier.',
    rawSnapshot: 'Harbor bells sounded twice across the pier.',
    wordCount: 7,
    scrollOffsetPx: 320,
    createdAt: 1000,
    updatedAt: 2000,
    deletedAt: null,
  };
  const ch1: DocumentChapter = {
    id: crypto.randomUUID(),
    documentId: docId,
    chapterIndex: 1,
    title: 'Chapter 2: Low Tide',
    contentMarkdown: 'The lantern glass fogged before midnight.',
    rawSnapshot: 'The lantern glass fogged before midnight.',
    wordCount: 6,
    scrollOffsetPx: 840,
    createdAt: 1000,
    updatedAt: 2500,
    deletedAt: null,
  };

  await testDb.documents.bulkPut([existingDoc, deletedDoc]);
  await testDb.documentChapters.bulkPut([ch0, ch1]);

  // Case-insensitive normalized title lookup ignores soft-deleted rows
  const matched = await findMatchingLibraryBook('  glass   harbor ', { db: testDb });
  assert.ok(matched);
  assert.equal(matched.id, docId);
  assert.equal(await findMatchingLibraryBook('Deleted Twin', { db: testDb }), null);
  assert.equal(await findMatchingLibraryBook('Nonexistent Book', { db: testDb }), null);

  const incoming: ImportedBook = {
    title: 'Glass Harbor',
    author: 'Aris',
    sourceType: 'md',
    sourceUrl: null,
    summary: 'Updated summary from manifest.',
    tags: ['Original Work', 'Slow Burn'],
    coverAccent: 'indigo',
    totalWordCount: 30,
    chapters: [
      {
        title: 'Chapter 1: Salt Line',
        contentMarkdown: 'Harbor bells sounded twice across the pier.',
        rawSnapshot: 'Harbor bells sounded twice across the pier.',
        wordCount: 7,
      },
      {
        title: 'Chapter 2: Low Tide',
        contentMarkdown:
          'The lantern glass fogged before midnight and the tide turned.',
        rawSnapshot:
          'The lantern glass fogged before midnight and the tide turned.',
        wordCount: 10,
      },
      {
        title: 'Chapter 3: Breakwater',
        contentMarkdown: 'Morning light caught the rusted chains along the jetty.',
        rawSnapshot: 'Morning light caught the rusted chains along the jetty.',
        wordCount: 9,
      },
      {
        title: 'Chapter 4: Open Water',
        contentMarkdown: 'They cast off before the fog lifted.',
        rawSnapshot: 'They cast off before the fog lifted.',
        wordCount: 7,
      },
    ],
  };

  const result = await updateExistingBookChapters(docId, incoming, undefined, {
    db: testDb,
  });

  assert.equal(result.addedCount, 2);
  assert.equal(result.updatedCount, 1);
  assert.equal(result.unchangedCount, 1);

  // Verify parent LibraryItem preserved reading state & rescaled scrollProgress proportionally
  const savedDoc = await testDb.documents.get(docId);
  assert.ok(savedDoc);
  assert.equal(savedDoc.chapterCount, 4);
  assert.equal(savedDoc.wordCount, 7 + 10 + 9 + 7);
  assert.equal(savedDoc.currentChapterIndex, 1, 'Must preserve currentChapterIndex');
  assert.ok(
    Math.abs(savedDoc.scrollProgress - 0.25) < 1e-9,
    `Expected proportional scrollProgress 0.25 (0.5 * 2/4), got ${savedDoc.scrollProgress}`,
  );
  assert.equal(savedDoc.isBookmarked, true, 'Must preserve isBookmarked');
  assert.equal(savedDoc.lastReadAt, 777_000, 'Must preserve lastReadAt');
  assert.equal(savedDoc.coverAccent, 'forest', 'Must preserve existing coverAccent');
  assert.equal(savedDoc.summary, 'Updated summary from manifest.');
  assert.deepEqual(savedDoc.tags, ['Original Work', 'Slow Burn']);

  // Verify chapters: no duplicates, ch0 untouched, ch1 updated with scrollOffsetPx intact, ch2-ch3 appended
  const allChapters = (
    await testDb.documentChapters.where('documentId').equals(docId).toArray()
  )
    .filter((ch) => ch.deletedAt === null)
    .sort((a, b) => a.chapterIndex - b.chapterIndex);

  assert.equal(allChapters.length, 4, 'Must not duplicate existing chapters');
  assert.equal(allChapters[0].id, ch0.id);
  assert.equal(allChapters[0].scrollOffsetPx, 320);
  assert.equal(allChapters[0].updatedAt, 2000, 'Unchanged chapter must not be rewritten');

  assert.equal(allChapters[1].id, ch1.id);
  assert.equal(allChapters[1].scrollOffsetPx, 840, 'Modified chapter must keep scrollOffsetPx');
  assert.equal(
    allChapters[1].contentMarkdown,
    'The lantern glass fogged before midnight and the tide turned.',
  );

  assert.equal(allChapters[2].chapterIndex, 2);
  assert.equal(allChapters[2].title, 'Chapter 3: Breakwater');
  assert.equal(allChapters[2].scrollOffsetPx, 0);

  assert.equal(allChapters[3].chapterIndex, 3);
  assert.equal(allChapters[3].title, 'Chapter 4: Open Water');
  assert.equal(allChapters[3].scrollOffsetPx, 0);

  // Verify outbox wrote parent + modified ch1 + appended ch2 & ch3 (skipping unchanged ch0)
  const outboxRows = await testDb._outbox.toArray();
  const outboxKeys = new Set(outboxRows.map((row) => `${row.entity}:${row.entityId}`));
  assert.ok(outboxKeys.has(`documents:${docId}`));
  assert.equal(outboxKeys.has(`documentChapters:${ch0.id}`), false);
  assert.ok(outboxKeys.has(`documentChapters:${ch1.id}`));
  assert.ok(outboxKeys.has(`documentChapters:${allChapters[2].id}`));
  assert.ok(outboxKeys.has(`documentChapters:${allChapters[3].id}`));

  // Explicit coverAccent override updates coverAccent cleanly
  const recolored = await updateExistingBookChapters(
    docId,
    incoming,
    { coverAccent: '#3B5B6E' },
    { db: testDb },
  );
  assert.equal(recolored.addedCount, 0);
  assert.equal(recolored.updatedCount, 0);
  assert.equal(recolored.unchangedCount, 4);
  assert.equal(recolored.doc.coverAccent, '#3B5B6E');

  await testDb.delete();
  console.log('PASS Pass 22E-2: Incremental updateExistingBookChapters preserves progress & avoids duplicates');
}

async function main() {
  checkR42ProseFormatting();
  checkR44FolderImport();
  checkPass22StarterKitManifest();
  await checkPass22IncrementalBookUpdate();
  console.log('ALL PROSE FORMATTING (R4-2) & FOLDER UPLOAD / ROUND-TRIP (R4-4) SELF-CHECKS PASSED');
}

main().catch((err) => {
  console.error('Prose & folder self-check failed:', err);
  process.exit(1);
});
