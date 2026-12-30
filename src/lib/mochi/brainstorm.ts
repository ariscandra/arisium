import type { NoteKind } from '@/lib/types';

export type BrainstormGoal =
  | 'deep_dive'
  | 'socratic_quiz'
  | 'critique'
  | 'connect_concepts'
  | 'custom';

export type BrainstormScope = 'full' | 'selection';

export const CLAUDE_NEW_URL = 'https://claude.ai/new';

export interface BrainstormGoalOption {
  id: BrainstormGoal;
  label: string;
  instruction: string;
  starterQuestions: string[];
}

export const BRAINSTORM_GOALS: readonly BrainstormGoalOption[] = [
  {
    id: 'deep_dive',
    label: 'Deep dive',
    instruction:
      'Break down the core mechanism, edge cases, and practical implications of these notes. Clarify anything underspecified and propose concrete examples.',
    starterQuestions: [
      'Which underlying assumption here deserves a closer check?',
      'What concrete example or counterexample clarifies this idea best?',
    ],
  },
  {
    id: 'socratic_quiz',
    label: 'Socratic quiz',
    instruction:
      'Test my understanding one question at a time without giving away the answer first. Adjust difficulty based on my reply and point out gaps precisely.',
    starterQuestions: [
      'Start with a conceptual question before moving to application.',
    ],
  },
  {
    id: 'critique',
    label: 'Critique',
    instruction:
      'Evaluate these notes critically for logical gaps, missing steps, weak phrasing, or unexamined counterarguments. Be direct and specific.',
    starterQuestions: [
      'Where is the weakest link in this argument or summary?',
      'What key point or constraint is missing?',
    ],
  },
  {
    id: 'connect_concepts',
    label: 'Connect concepts',
    instruction:
      'Map how these ideas connect to adjacent concepts, foundational principles, or real systems. Highlight non-obvious analogies and structural differences.',
    starterQuestions: [
      'Which related frameworks or mental models share this structure?',
      'Where does the analogy break down?',
    ],
  },
  {
    id: 'custom',
    label: 'Custom',
    instruction: 'Help me explore this topic thoughtfully using the notes above.',
    starterQuestions: ['[Add your question here]'],
  },
] as const;

export interface BuildBrainstormPromptInput {
  title: string;
  kind: NoteKind | string;
  tags: string[];
  content: string;
  selection?: string | null;
  scope: BrainstormScope;
  goal: BrainstormGoal;
  customGoal?: string | null;
}

function formatKindLabel(kind: string): string {
  if (!kind) return 'Note';
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

function normalizeTags(tags: string[]): string[] {
  return tags
    .map((tag) => tag.trim().replace(/^#+/, ''))
    .filter(Boolean);
}

export function stripDuplicateLeadingH1(body: string, cleanTitle: string): string {
  const trimmed = body.trimStart();
  const match = trimmed.match(/^#\s+(.+?)\s*#*(?:\r?\n|$)/);
  if (!match) return body;
  const heading = match[1].trim().toLowerCase();
  if (heading !== cleanTitle.trim().toLowerCase()) return body;
  return trimmed.slice(match[0].length).replace(/^\r?\n+/, '');
}

export function buildBrainstormPrompt(input: BuildBrainstormPromptInput): string {
  const cleanTitle = input.title.trim() || 'Untitled note';
  const cleanTags = normalizeTags(input.tags);
  const contextLine =
    cleanTags.length > 0
      ? `${formatKindLabel(input.kind)} · ${cleanTags.map((t) => `#${t}`).join(' ')}`
      : formatKindLabel(input.kind);

  const selected = input.selection?.trim() ?? '';
  const body =
    input.scope === 'selection' && selected.length > 0
      ? selected
      : stripDuplicateLeadingH1(input.content.trim(), cleanTitle);

  const goalMeta =
    BRAINSTORM_GOALS.find((option) => option.id === input.goal) ??
    BRAINSTORM_GOALS[0];

  const customText = input.customGoal?.trim() ?? '';
  const goalInstruction =
    input.goal === 'custom' && customText.length > 0
      ? customText
      : goalMeta.instruction;

  const lines: string[] = [
    `# Topic: ${cleanTitle}`,
    '',
    `Context & Tags: ${contextLine}`,
    '',
    '## Notes',
    '',
    body || '(Empty note)',
    '',
    '## Goal',
    '',
    goalInstruction,
    '',
    '## Questions to explore',
    '',
    ...goalMeta.starterQuestions.map((q) => `- ${q}`),
  ];

  return lines.join('\n');
}

export interface AntigravityMeta {
  title?: string;
  kind?: string;
  tags?: string[];
}

export function formatAntigravityPrompt(
  prompt: string,
  meta?: AntigravityMeta,
): string {
  const cleanTitle = meta?.title?.trim();
  const cleanKind = meta?.kind?.trim();
  const cleanTags = meta?.tags ? normalizeTags(meta.tags) : [];

  const headerLines = ['<!-- arisium workspace brainstorm context -->'];
  if (cleanTitle) headerLines.push(`> Source note: ${cleanTitle}`);
  if (cleanKind || cleanTags.length > 0) {
    const parts: string[] = [];
    if (cleanKind) parts.push(formatKindLabel(cleanKind));
    if (cleanTags.length > 0) {
      parts.push(cleanTags.map((t) => `#${t}`).join(' '));
    }
    headerLines.push(`> Metadata: ${parts.join(' · ')}`);
  }

  return [
    ...headerLines,
    '',
    prompt.trim(),
    '',
    '---',
    'Please respond with concrete reasoning, clear structure, and actionable next steps grounded in this note context.',
  ].join('\n');
}
