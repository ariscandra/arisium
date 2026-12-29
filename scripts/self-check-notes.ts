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
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import {
  BRAINSTORM_GOALS,
  CLAUDE_NEW_URL,
  buildBrainstormPrompt,
  formatAntigravityPrompt,
} from '../src/lib/mochi/brainstorm';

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

checkTiptapMarkdownRoundTrip();
checkBrainstormBuilder();
console.log('self-check-notes: OK (Tiptap GFM round-trip + brainstorm builder)');
