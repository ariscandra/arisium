import assert from 'node:assert/strict';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from '@tiptap/extension-table';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { history, undo, undoDepth } from '@tiptap/pm/history';
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import {
  BRAINSTORM_GOALS,
  CLAUDE_NEW_URL,
  buildBrainstormPrompt,
  formatAntigravityPrompt,
  stripDuplicateLeadingH1,
} from '../src/lib/mochi/brainstorm';
import { extractNoteExcerpt } from '../src/components/notes/note-utils';

function checkTiptapMarkdownRoundTrip() {
  const manager = new MarkdownManager({
    extensions: [
      StarterKit.configure({ link: false }),
      Markdown,
      TaskList,
      TaskItem.configure({ nested: true }),
      Table,
      TableRow,
      TableCell,
      TableHeader,
      Link,
    ],
  });

  const sample = [
    '# Heading One',
    '',
    '## Heading Two',
    '',
    '### Heading Three',
    '',
    'Read [Tiptap docs](https://tiptap.dev) for details.',
    '',
    '- [ ] Unchecked item',
    '- [x] Checked item',
    '',
    '| Col A | Col B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '```ts',
    'const x = 42;',
    '```',
  ].join('\n');

  const doc = manager.parse(sample);
  assert.equal(doc.type, 'doc', 'Parsed root node must be doc');

  const serialized = manager.serialize(doc);
  assert.match(serialized, /^#\s+Heading One/m, 'H1 should round-trip');
  assert.match(serialized, /^##\s+Heading Two/m, 'H2 should round-trip');
  assert.match(serialized, /^###\s+Heading Three/m, 'H3 should round-trip');
  assert.match(
    serialized,
    /\[Tiptap docs\]\(https:\/\/tiptap\.dev\)/,
    'Link should round-trip',
  );
  assert.match(serialized, /- \[ \] Unchecked item/, 'Unchecked task should round-trip');
  assert.match(serialized, /- \[x\] Checked item/i, 'Checked task should round-trip');
  assert.match(serialized, /\|\s*Col A\s*\|\s*Col B\s*\|/, 'Table header should round-trip');
  assert.match(serialized, /\|\s*-+\s*\|\s*-+\s*\|/, 'Table delimiter should round-trip');
  assert.match(serialized, /\|\s*1\s*\|\s*2\s*\|/, 'Table row should round-trip');
  assert.match(serialized, /```ts[\s\S]*const x = 42;[\s\S]*```/, 'Fenced code block should round-trip');
}

function checkBrainstormBuilder() {
  assert.equal(CLAUDE_NEW_URL, 'https://claude.ai/new');
  assert.equal(BRAINSTORM_GOALS.length, 5);

  const baseNote = {
    title: 'Eigenvalues & Eigenvectors',
    kind: 'learning' as const,
    tags: ['math', '#uni'],
    content: 'Full note body about Av = lambda v.',
    selection: 'Selected excerpt only.',
  };

  for (const goal of BRAINSTORM_GOALS) {
    const prompt = buildBrainstormPrompt({
      ...baseNote,
      scope: 'full',
      goal: goal.id,
      customGoal: goal.id === 'custom' ? 'Compare geometric intuition vs proofs.' : undefined,
    });

    assert.ok(prompt.includes('# Topic: Eigenvalues & Eigenvectors'));
    assert.ok(prompt.includes('Context & Tags: Learning · #math #uni'));
    assert.ok(prompt.includes('## Notes'));
    assert.ok(prompt.includes('Full note body about Av = lambda v.'));
    assert.ok(prompt.includes('## Goal'));
    assert.ok(prompt.includes('## Questions to explore'));
    if (goal.id === 'custom') {
      assert.ok(prompt.includes('Compare geometric intuition vs proofs.'));
    } else {
      assert.ok(prompt.includes(goal.instruction));
    }
  }

  const selectionPrompt = buildBrainstormPrompt({
    ...baseNote,
    scope: 'selection',
    goal: 'socratic_quiz',
  });
  assert.ok(selectionPrompt.includes('Selected excerpt only.'));
  assert.ok(!selectionPrompt.includes('Full note body about Av = lambda v.'));

  // Missing tags should omit the middle dot separator cleanly.
  const noTagsPrompt = buildBrainstormPrompt({
    title: '',
    kind: 'scratch',
    tags: [],
    content: 'Quick draft',
    scope: 'selection',
    selection: '',
    goal: 'deep_dive',
  });
  assert.ok(noTagsPrompt.includes('# Topic: Untitled note'));
  assert.ok(noTagsPrompt.includes('Context & Tags: Scratch'));
  assert.ok(!noTagsPrompt.includes('Context & Tags: Scratch ·'));
  assert.ok(noTagsPrompt.includes('Quick draft'));

  const antigravity = formatAntigravityPrompt(selectionPrompt, {
    title: baseNote.title,
    kind: baseNote.kind,
    tags: baseNote.tags,
  });
  assert.ok(antigravity.includes('arisium workspace brainstorm context'));
  assert.ok(antigravity.includes('Source note: Eigenvalues & Eigenvectors'));
  assert.ok(antigravity.includes(selectionPrompt.trim()));
}

function checkNoteExcerptDedup() {
  assert.equal(
    extractNoteExcerpt('# Study desk notes\n\nKeep lecture outlines here.', 'Study desk notes', 140),
    'Keep lecture outlines here.',
    'Leading H1 matching title must be stripped',
  );
  assert.equal(
    extractNoteExcerpt('\r\n\r\n##   study   desk notes  ##\r\nBody line.', 'Study desk notes', 140),
    'Body line.',
    'Case-insensitive trimmed heading match with CRLF must be stripped',
  );
  assert.equal(
    extractNoteExcerpt('# Different heading\n\nBody line.', 'Study desk notes', 140),
    'Different heading Body line.',
    'Non-matching leading heading should be preserved',
  );
  assert.equal(
    extractNoteExcerpt('# Study desk notes\n   \n', 'Study desk notes', 140),
    'Blank sheet',
    'Note containing only matching title heading should fall back to Blank sheet',
  );
}

function checkNewlineEchoGuard() {
  // Mirrors the TiptapMarkdownEditor sync guard against stale useLiveQuery echoes.
  let editorDoc = 'Hello';
  let lastEmitted = 'Hello';
  let lastAppliedRevision = 0;
  let isFocused = true;

  const shouldApplyExternalSync = (
    incomingValue: string,
    incomingRevision: number,
  ): boolean => {
    const revisionChanged = incomingRevision !== lastAppliedRevision;
    if (incomingValue === lastEmitted) {
      if (revisionChanged) lastAppliedRevision = incomingRevision;
      return false;
    }
    if (!revisionChanged && isFocused) {
      return false;
    }
    if (!revisionChanged && editorDoc === incomingValue) {
      lastEmitted = incomingValue;
      return false;
    }
    lastEmitted = incomingValue;
    lastAppliedRevision = incomingRevision;
    editorDoc = incomingValue;
    return true;
  };

  // User presses Enter -> emits "Hello\n\n"
  editorDoc = 'Hello\n\n';
  lastEmitted = 'Hello\n\n';

  // Stale useLiveQuery echo delivers old pre-save "Hello" with same externalRevision
  assert.equal(
    shouldApplyExternalSync('Hello', 0),
    false,
    'Stale Dexie echo must NOT overwrite Enter newline while focused',
  );
  assert.equal(editorDoc, 'Hello\n\n');

  // Even after blur, matching echo ("Hello\n\n") must NOT trigger setContent
  isFocused = false;
  assert.equal(shouldApplyExternalSync('Hello\n\n', 0), false);
  assert.equal(editorDoc, 'Hello\n\n');

  // Genuine external update (Tidy accept / Backup restore / remote sync) bumps externalRevision
  isFocused = true;
  assert.equal(
    shouldApplyExternalSync('# Tidied\n\nHello', 1),
    true,
    'Bumped externalRevision must apply external update even when focused',
  );
  assert.equal(editorDoc, '# Tidied\n\nHello');
}

function checkStripDuplicateLeadingH1() {
  assert.equal(
    stripDuplicateLeadingH1('# Study desk notes\n\nFirst paragraph.', 'Study desk notes'),
    'First paragraph.',
    'Matching H1 should be stripped from prompt body',
  );
  assert.equal(
    stripDuplicateLeadingH1('   # study desk notes  ###\r\n\r\nBody here.', 'Study desk notes'),
    'Body here.',
    'Case-insensitive matching H1 with trailing hashes and CRLF should be stripped',
  );
  assert.equal(
    stripDuplicateLeadingH1('## Study desk notes\n\nSubheading body.', 'Study desk notes'),
    '## Study desk notes\n\nSubheading body.',
    'H2 matching title must be preserved',
  );
  assert.equal(
    stripDuplicateLeadingH1('# Different heading\n\nBody.', 'Study desk notes'),
    '# Different heading\n\nBody.',
    'Non-matching H1 must be preserved',
  );
  assert.equal(
    stripDuplicateLeadingH1('# Study desk notes\n', 'Study desk notes'),
    '',
    'Note containing only matching H1 should yield empty string',
  );

  const dedupedPrompt = buildBrainstormPrompt({
    title: 'Study desk notes',
    kind: 'learning',
    tags: ['uni'],
    content: '# Study desk notes\n\nActual note content.',
    scope: 'full',
    goal: 'deep_dive',
  });
  assert.equal(
    dedupedPrompt.includes('# Study desk notes'),
    false,
    'Full-scope brainstorm prompt should not repeat the note title H1 inside ## Notes',
  );
  assert.ok(dedupedPrompt.includes('Actual note content.'));

  const selectionPrompt = buildBrainstormPrompt({
    title: 'Study desk notes',
    kind: 'learning',
    tags: [],
    content: '# Study desk notes\n\nActual note content.',
    selection: '# Study desk notes',
    scope: 'selection',
    goal: 'deep_dive',
  });
  assert.ok(
    selectionPrompt.includes('# Study desk notes'),
    'Selection scope must preserve explicitly highlighted text even if it matches title H1',
  );
}

function checkProseMirrorHistoryReset() {
  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { content: 'text*', group: 'block' },
      text: { group: 'inline' },
    },
  });
  const plugins = [history()];
  let state = EditorState.create({
    doc: schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text('Note A')]),
    ]),
    schema,
    plugins,
  });

  state = state.apply(state.tr.insertText(' edited', 7));
  assert.equal(undoDepth(state), 1, 'Edit must push an entry onto ProseMirror undo stack');

  // Switch document via EditorState.create (same contract as TiptapMarkdownEditor.switchDocument)
  const incomingDoc = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text('Note B')]),
  ]);
  const freshState = EditorState.create({
    doc: incomingDoc,
    schema: state.schema,
    plugins: state.plugins,
  });
  assert.equal(
    undoDepth(freshState),
    0,
    'EditorState.create must reset ProseMirror undo history for the incoming note',
  );
  assert.equal(
    undo(freshState),
    false,
    'Undo after document switch must NOT revert Note B back to Note A',
  );
  assert.equal(freshState.doc.textContent, 'Note B');
}

function checkNoteIdTaggedSaveFlush() {
  // Mirrors resolvePendingFlushSnapshot noteId isolation on rapid Note A -> Note B switch.
  type Pending = {
    noteId: string;
    title: string;
    content: string;
    tags: string[];
    dirty: boolean;
  };

  const resolvePending = (
    pending: Pending,
    expectedNoteId: string,
    flushedMarkdown?: string,
  ) => {
    if (pending.noteId !== expectedNoteId) return null;
    let content = pending.content;
    let dirty = pending.dirty;
    if (flushedMarkdown !== undefined && flushedMarkdown !== content) {
      content = flushedMarkdown;
      dirty = true;
    }
    if (!dirty) return null;
    return {
      title: pending.title.trim() || 'Untitled note',
      content,
      tags: pending.tags,
    };
  };

  const dirtyA: Pending = {
    noteId: 'note-a',
    title: 'Note A',
    content: 'Old A',
    tags: ['math'],
    dirty: true,
  };
  assert.deepEqual(
    resolvePending(dirtyA, 'note-a', 'Latest A from source textarea'),
    {
      title: 'Note A',
      content: 'Latest A from source textarea',
      tags: ['math'],
    },
    'Matching dirty noteId must flush latest editor/source markdown',
  );
  assert.equal(
    resolvePending(dirtyA, 'note-b', 'Latest A'),
    null,
    'Mismatched noteId must never overwrite Note B with Note A edits',
  );
  assert.equal(
    resolvePending({ ...dirtyA, dirty: false }, 'note-a'),
    null,
    'Clean note without flushed diff must skip write',
  );
}

checkTiptapMarkdownRoundTrip();
checkBrainstormBuilder();
checkNoteExcerptDedup();
checkNewlineEchoGuard();
checkStripDuplicateLeadingH1();
checkProseMirrorHistoryReset();
checkNoteIdTaggedSaveFlush();
console.log(
  'self-check-notes: OK (Tiptap GFM round-trip + brainstorm + H1 dedup + history reset + noteId flush)',
);
