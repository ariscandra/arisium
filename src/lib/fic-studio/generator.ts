import JSZip from 'jszip';
import {
  FIC_RULE_PRESETS,
  getDefaultEnabledRuleIds,
  type FicRulePreset,
} from '@/lib/fic-studio/presets';
import { buildVerifyChaptersScript } from '@/lib/fic-studio/verify-chapters-template';

export type FicRating = 'General' | 'Teen' | 'Mature' | 'Explicit';
export type FicSpoilerPolicy = 'strict_surprise' | 'high_level_only';
export type FicPromptVariant = 'standard' | 'antigravity';

export type AgentChoiceFieldId =
  | 'title'
  | 'canonPoint'
  | 'premise'
  | 'protagonist'
  | 'charactersAndPairings'
  | 'toneAndGenre'
  | 'targetChapters'
  | 'mustHaves';

export const AGENT_CHOICE_FIELDS: readonly AgentChoiceFieldId[] = [
  'title',
  'canonPoint',
  'premise',
  'protagonist',
  'charactersAndPairings',
  'toneAndGenre',
  'targetChapters',
  'mustHaves',
] as const;

export const AGENT_CHOICE_FIELD_LABELS: Readonly<
  Record<AgentChoiceFieldId, string>
> = {
  title: 'Working Title',
  canonPoint: 'Timeline / Canon Point',
  premise: 'Core Premise & Hook',
  protagonist: 'Protagonist & POV',
  charactersAndPairings: 'Characters & Pairings',
  toneAndGenre: 'Tone & Genres',
  targetChapters: 'Target Length / Structure',
  mustHaves: 'Must-Haves, Themes & Beats',
};

export const AGENT_CHOICE_DIRECTIVE =
  "Agent's call: internalise the fandom, brief, and active rules to decide the strongest option and deliver the best possible story.";

export interface CustomFicRule {
  id: string;
  title: string;
  body: string;
}

export interface FicIdeaDraft {
  projectId: string;
  createdAt: string;
  title: string;
  fandoms: string;
  premise: string;
  protagonist: string;
  charactersAndPairings: string;
  toneAndGenre: string;
  rating: FicRating;
  targetChapters: string;
  minWordsPerChapter: number;
  canonPoint: string;
  mustHaves: string;
  hardNos: string;
  spoilerPolicy: FicSpoilerPolicy;
  agentChoiceFields: AgentChoiceFieldId[];
  enabledRuleIds: string[];
  ruleOverrides: Record<string, string>;
  customRules: CustomFicRule[];
  authorLabel: string;
}

export interface FicProjectManifest {
  schema: 'arisium-fic-project/v1';
  projectId: string;
  slug: string;
  title: string;
  author: string | null;
  fandoms: string[];
  tags: string[];
  summary: string | null;
  chaptersDir: 'chapters';
  spoilerPolicy: FicSpoilerPolicy;
  createdAt: string;
}

export interface StarterKitFile {
  path: string;
  content: string;
}

export interface StarterKitOverrides {
  briefMarkdown?: string | null;
  preAuthoringPrompt?: string | null;
  createdAt?: string;
}

export interface StarterKitBundle {
  rootSlug: string;
  files: StarterKitFile[];
}

export const FIC_STUDIO_STORAGE_KEY = 'arisium:fic-studio-draft:v1';

export const FIC_RATINGS: readonly FicRating[] = [
  'General',
  'Teen',
  'Mature',
  'Explicit',
] as const;

export const DEFAULT_MIN_WORDS_PER_CHAPTER = 2800;

const AGENT_CHOICE_FIELD_SET = new Set<string>(AGENT_CHOICE_FIELDS);

function generateProjectId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  const timePart = Date.now().toString(16).padStart(12, '0');
  const randPart = Math.random().toString(16).slice(2, 14).padEnd(12, '0');
  return `${timePart.slice(0, 8)}-${timePart.slice(8, 12)}-4${randPart.slice(0, 3)}-a${randPart.slice(3, 6)}-${randPart.slice(6, 12)}${timePart.slice(0, 6)}`;
}

export function createDefaultFicDraft(): FicIdeaDraft {
  return {
    projectId: generateProjectId(),
    createdAt: new Date().toISOString(),
    title: '',
    fandoms: '',
    premise: '',
    protagonist: 'Third-person close POV',
    charactersAndPairings: '',
    toneAndGenre: '',
    rating: 'Mature',
    targetChapters: '12 chapters',
    minWordsPerChapter: DEFAULT_MIN_WORDS_PER_CHAPTER,
    canonPoint: '',
    mustHaves: '',
    hardNos: '',
    spoilerPolicy: 'strict_surprise',
    agentChoiceFields: [],
    enabledRuleIds: getDefaultEnabledRuleIds(),
    ruleOverrides: {},
    customRules: [],
    authorLabel: 'Aris',
  };
}

function isFicRating(value: unknown): value is FicRating {
  return (
    value === 'General' ||
    value === 'Teen' ||
    value === 'Mature' ||
    value === 'Explicit'
  );
}

function isFicSpoilerPolicy(value: unknown): value is FicSpoilerPolicy {
  return value === 'strict_surprise' || value === 'high_level_only';
}

function isAgentChoiceFieldId(value: unknown): value is AgentChoiceFieldId {
  return typeof value === 'string' && AGENT_CHOICE_FIELD_SET.has(value);
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length < 10) return false;
  return !Number.isNaN(Date.parse(value));
}

function clampMinWords(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_MIN_WORDS_PER_CHAPTER;
  }
  const rounded = Math.round(value);
  if (rounded < 300) return 300;
  if (rounded > 25000) return 25000;
  return rounded;
}

export function normalizeFicDraft(raw: unknown): FicIdeaDraft {
  const defaults = createDefaultFicDraft();
  if (!raw || typeof raw !== 'object') return defaults;
  const input = raw as Record<string, unknown>;

  const validPresetIds = new Set(FIC_RULE_PRESETS.map((p) => p.id));
  const enabledRuleIds = Array.isArray(input.enabledRuleIds)
    ? input.enabledRuleIds.filter(
        (id): id is string => typeof id === 'string' && validPresetIds.has(id),
      )
    : defaults.enabledRuleIds;

  const agentChoiceFields: AgentChoiceFieldId[] = [];
  if (Array.isArray(input.agentChoiceFields)) {
    const seen = new Set<AgentChoiceFieldId>();
    for (const item of input.agentChoiceFields) {
      if (isAgentChoiceFieldId(item) && !seen.has(item)) {
        seen.add(item);
        agentChoiceFields.push(item);
      }
    }
  }

  const ruleOverrides: Record<string, string> = {};
  if (input.ruleOverrides && typeof input.ruleOverrides === 'object') {
    for (const [key, val] of Object.entries(
      input.ruleOverrides as Record<string, unknown>,
    )) {
      if (validPresetIds.has(key) && typeof val === 'string') {
        ruleOverrides[key] = val;
      }
    }
  }

  const customRules: CustomFicRule[] = [];
  if (Array.isArray(input.customRules)) {
    for (const item of input.customRules) {
      if (!item || typeof item !== 'object') continue;
      const candidate = item as Record<string, unknown>;
      if (
        typeof candidate.id === 'string' &&
        typeof candidate.title === 'string' &&
        typeof candidate.body === 'string' &&
        candidate.id.trim().length > 0
      ) {
        customRules.push({
          id: candidate.id,
          title: candidate.title,
          body: candidate.body,
        });
      }
    }
  }

  const projectId =
    typeof input.projectId === 'string' && input.projectId.trim().length > 0
      ? input.projectId.trim()
      : defaults.projectId;

  const createdAt = isValidIsoDate(input.createdAt)
    ? input.createdAt
    : defaults.createdAt;

  return {
    projectId,
    createdAt,
    title: typeof input.title === 'string' ? input.title : defaults.title,
    fandoms: typeof input.fandoms === 'string' ? input.fandoms : defaults.fandoms,
    premise: typeof input.premise === 'string' ? input.premise : defaults.premise,
    protagonist:
      typeof input.protagonist === 'string'
        ? input.protagonist
        : defaults.protagonist,
    charactersAndPairings:
      typeof input.charactersAndPairings === 'string'
        ? input.charactersAndPairings
        : defaults.charactersAndPairings,
    toneAndGenre:
      typeof input.toneAndGenre === 'string'
        ? input.toneAndGenre
        : defaults.toneAndGenre,
    rating: isFicRating(input.rating) ? input.rating : defaults.rating,
    targetChapters:
      typeof input.targetChapters === 'string'
        ? input.targetChapters
        : defaults.targetChapters,
    minWordsPerChapter: clampMinWords(input.minWordsPerChapter),
    canonPoint:
      typeof input.canonPoint === 'string'
        ? input.canonPoint
        : defaults.canonPoint,
    mustHaves:
      typeof input.mustHaves === 'string' ? input.mustHaves : defaults.mustHaves,
    hardNos: typeof input.hardNos === 'string' ? input.hardNos : defaults.hardNos,
    spoilerPolicy: isFicSpoilerPolicy(input.spoilerPolicy)
      ? input.spoilerPolicy
      : defaults.spoilerPolicy,
    agentChoiceFields,
    enabledRuleIds,
    ruleOverrides,
    customRules,
    authorLabel:
      typeof input.authorLabel === 'string'
        ? input.authorLabel
        : defaults.authorLabel,
  };
}

export function loadFicDraftFromStorage(): FicIdeaDraft {
  if (typeof window === 'undefined') return createDefaultFicDraft();
  try {
    const raw = window.localStorage.getItem(FIC_STUDIO_STORAGE_KEY);
    if (!raw) return createDefaultFicDraft();
    return normalizeFicDraft(JSON.parse(raw));
  } catch {
    return createDefaultFicDraft();
  }
}

export function saveFicDraftToStorage(draft: FicIdeaDraft): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FIC_STUDIO_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota or private-mode errors safely.
  }
}

export function resetFicDraftStorage(): FicIdeaDraft {
  const fresh = createDefaultFicDraft();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(FIC_STUDIO_STORAGE_KEY);
    } catch {
      // Ignore storage errors safely.
    }
  }
  return fresh;
}

// Backward-compatible storage aliases.
export const loadFicDraft = loadFicDraftFromStorage;
export const saveFicDraft = saveFicDraftToStorage;
export const clearFicDraft = resetFicDraftStorage;

export function slugifyTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function parseFandomList(fandoms: string): string[] {
  if (!fandoms.trim()) return [];
  const seen = new Set<string>();
  const items: string[] = [];
  for (const part of fandoms.split(/[,/;|\n]+/)) {
    const cleaned = part.trim();
    const key = cleaned.toLowerCase();
    if (cleaned && !seen.has(key)) {
      seen.add(key);
      items.push(cleaned);
    }
  }
  return items;
}

export function deriveFandomTags(fandoms: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of parseFandomList(fandoms)) {
    const slug = slugifyTag(item);
    if (slug && !seen.has(slug)) {
      seen.add(slug);
      tags.push(slug);
    }
  }
  return tags;
}

export function isAgentChoiceField(
  draft: FicIdeaDraft,
  field: AgentChoiceFieldId,
): boolean {
  return draft.agentChoiceFields.includes(field);
}

export function toggleAgentChoiceField(
  draft: FicIdeaDraft,
  field: AgentChoiceFieldId,
): FicIdeaDraft {
  const exists = draft.agentChoiceFields.includes(field);
  return {
    ...draft,
    agentChoiceFields: exists
      ? draft.agentChoiceFields.filter((id) => id !== field)
      : [...draft.agentChoiceFields, field],
  };
}

export function getEmptyOpenAgentChoiceFields(
  draft: FicIdeaDraft,
): AgentChoiceFieldId[] {
  return AGENT_CHOICE_FIELDS.filter(
    (field) =>
      draft[field].trim().length === 0 &&
      !draft.agentChoiceFields.includes(field),
  );
}

export function markEmptyFieldsAsAgentChoice(draft: FicIdeaDraft): {
  nextDraft: FicIdeaDraft;
  addedFields: AgentChoiceFieldId[];
} {
  const addedFields = getEmptyOpenAgentChoiceFields(draft);
  if (addedFields.length === 0) {
    return { nextDraft: draft, addedFields: [] };
  }
  return {
    nextDraft: {
      ...draft,
      agentChoiceFields: [...draft.agentChoiceFields, ...addedFields],
    },
    addedFields,
  };
}

export function deriveFicFolderSlug(draft: FicIdeaDraft): string {
  const effectiveTitle = isAgentChoiceField(draft, 'title')
    ? ''
    : draft.title.trim();
  const source = effectiveTitle || draft.fandoms.trim();
  const slug = source
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || 'new-fic-project';
}

function resolveDisplayTitle(draft: FicIdeaDraft): string {
  const effectiveTitle = isAgentChoiceField(draft, 'title')
    ? ''
    : draft.title.trim();
  const cleanFandoms = draft.fandoms.trim();
  if (effectiveTitle) return effectiveTitle;
  if (cleanFandoms) return `${cleanFandoms} (Working Title)`;
  return 'Untitled Fic';
}

function deriveProjectTags(draft: FicIdeaDraft): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  const addTag = (raw: string) => {
    const slug = slugifyTag(raw);
    if (slug && !seen.has(slug)) {
      seen.add(slug);
      tags.push(slug);
    }
  };
  for (const fandomTag of deriveFandomTags(draft.fandoms)) {
    addTag(fandomTag);
  }
  addTag(draft.rating);
  return tags;
}

function escapeYamlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}

function formatFieldValue(value: string, fallback: string): string {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function formatCreativeFieldValue(
  draft: FicIdeaDraft,
  field: AgentChoiceFieldId,
  fallback: string,
): string {
  if (isAgentChoiceField(draft, field)) {
    return AGENT_CHOICE_DIRECTIVE;
  }
  return formatFieldValue(draft[field], fallback);
}

export interface ResolvedActiveRule {
  id: string;
  title: string;
  body: string;
  isCustom: boolean;
}

export function resolveActiveRules(draft: FicIdeaDraft): ResolvedActiveRule[] {
  const enabledSet = new Set(draft.enabledRuleIds);
  const rules: ResolvedActiveRule[] = [];

  for (const preset of FIC_RULE_PRESETS) {
    if (!enabledSet.has(preset.id)) continue;
    const override = draft.ruleOverrides[preset.id];
    const body =
      typeof override === 'string' && override.trim().length > 0
        ? override.trim()
        : preset.body;
    rules.push({
      id: preset.id,
      title: preset.title,
      body,
      isCustom: false,
    });
  }

  for (const custom of draft.customRules) {
    const title = custom.title.trim();
    const body = custom.body.trim();
    if (!title && !body) continue;
    rules.push({
      id: custom.id,
      title: title || 'Custom Rule',
      body: body || '- Follow this custom project constraint consistently.',
      isCustom: true,
    });
  }

  return rules;
}

export function isPresetOverridden(
  draft: FicIdeaDraft,
  preset: FicRulePreset,
): boolean {
  const override = draft.ruleOverrides[preset.id];
  return typeof override === 'string' && override.trim() !== preset.body.trim();
}

export function buildFicBriefMarkdown(draft: FicIdeaDraft): string {
  const cleanFandoms = draft.fandoms.trim();
  const cleanAuthor = draft.authorLabel.trim() || 'Aris';
  const minWords = clampMinWords(draft.minWordsPerChapter);
  const minWordsFormatted = formatNumber(minWords);
  const frontmatterTitle = resolveDisplayTitle(draft);
  const frontmatterTags = deriveProjectTags(draft);

  const activeRules = resolveActiveRules(draft);
  const isStrictSurprise = draft.spoilerPolicy === 'strict_surprise';
  const agentChoiceSummary =
    draft.agentChoiceFields.length > 0
      ? draft.agentChoiceFields
          .map((id) => AGENT_CHOICE_FIELD_LABELS[id])
          .join(', ')
      : 'None (all fields specified or defaulted by user)';

  const lines: string[] = [
    '---',
    `title: "${escapeYamlString(frontmatterTitle)}"`,
    `author: "${escapeYamlString(cleanAuthor)}"`,
    `tags: [${frontmatterTags.map((t) => `"${escapeYamlString(t)}"`).join(', ')}]`,
    '---',
    '',
    `# Fic Brief: ${frontmatterTitle}`,
    '',
    '> Source handoff document generated by arisium Fic Idea Studio.',
    '> Read this file in full before running Pass 1 (Pre-Authoring) or Pass 2+ (Authoring).',
    '',
    '## 1. Story Concept & Core Inputs',
    '',
    `- **Working Title:** ${formatCreativeFieldValue(draft, 'title', 'TBD (propose a grounded title fitting the setting and themes)')}`,
    `- **Fandom / Source Work(s):** ${formatFieldValue(cleanFandoms, 'Original / unspecified (confirm from premise)')}`,
    `- **Timeline / Canon Point:** ${formatCreativeFieldValue(draft, 'canonPoint', 'Author discretion based on premise')}`,
    `- **Protagonist & POV:** ${formatCreativeFieldValue(draft, 'protagonist', 'Third-person close POV')}`,
    `- **Characters & Pairings:** ${formatCreativeFieldValue(draft, 'charactersAndPairings', 'Author discretion grounded in canon cast and premise')}`,
    `- **Tone & Genres:** ${formatCreativeFieldValue(draft, 'toneAndGenre', 'Grounded, character-driven drama')}`,
    `- **Content Rating:** ${draft.rating}`,
    `- **Target Length / Structure:** ${formatCreativeFieldValue(draft, 'targetChapters', 'Open-ended multi-chapter arc')}`,
    `- **Minimum Words per Chapter:** ${minWordsFormatted} words`,
    `- **Spoiler Policy:** ${
      isStrictSurprise
        ? 'Strict Surprise-Me (ZERO plot spoilers, twist leaks, or outline summaries in chat)'
        : 'High-Level Check-Ins Only (confirm arc direction briefly without spoiling detailed scene twists)'
    }`,
    `- **Fields Delegated to Agent's Call:** ${agentChoiceSummary}`,
    '',
    '### Core Premise & Hook',
    '',
    formatCreativeFieldValue(
      draft,
      'premise',
      'No premise entered yet. Anchor the opening arc in strong personal stakes and clear world grounding.',
    ),
    '',
    '### Must-Haves, Themes & Beats',
    '',
    formatCreativeFieldValue(
      draft,
      'mustHaves',
      'None specified beyond the core premise and active rules.',
    ),
    '',
    '### Hard Boundaries (Do Not Include)',
    '',
    formatFieldValue(
      draft.hardNos,
      'Follow the active project rules and content rating guardrails strictly.',
    ),
    '',
    '## 2. Multi-Pass Act-Sliced Agent Workflow Architecture',
    '',
    'This workspace runs a **multi-pass, token-disciplined, deterministic-first, non-redundant auditor** pipeline. All pass prompts in `docs/prompts/` MUST stay synced with the canonical preset prepared prompt template at **`docs/prompts/TEMPLATE.md`** (never fork ad-hoc prompt formats):',
    '',
    '- **Pass 1 (`docs/prompts/pass-1-pre-authoring.md`, ZERO chapters written):** Research canon, resolve every `Agent\'s call` field decisively, write `references/story-bible.md`, refine `rules/story-rules.md`, author `references/style-guide.md`, author the Act-sliced writer-only `outline/master-outline.md`, populate initial `references/continuity-ledger.md`, verify `tools/verify-chapters.mjs` and `.agents/continuity-auditor.md`, run a fresh skeptic pre-authoring audit, update `fic-manifest.json` spoiler-free, and generate all pre-sliced Act authoring prompts (`docs/prompts/pass-2-act-1.md`..`pass-<N>-act-<K>.md`) plus `docs/prompts/pass-<N+1>-final-verification.md` directly from `docs/prompts/TEMPLATE.md`.',
    '- **Passes 2..N (`docs/prompts/pass-<p>-act-<k>.md`, Act-Sliced Authoring, e.g., 4 chapters per Act):** Draft chapters **strictly sequentially** (`N -> N+1 -> ...`; never parallel chapter writers). Use lean Read/Skip preflights (`references/continuity-ledger.md`, scoped Act outline line range, relevant bible sections, and only the closing ~30 lines of the immediately preceding chapter). After every chapter, update `references/continuity-ledger.md` and run `node tools/verify-chapters.mjs chapters/chapter-NN.md --act <K>`. After all chapters in the Act pass the deterministic verifier with exit code `0`, invoke the reusable read-only `.agents/continuity-auditor.md` **ONCE** for the Act.',
    '- **Final Pass (`docs/prompts/pass-<N+1>-final-verification.md`, Dedicated Full-Manuscript Verification & Arisium Import Audit):** Run `node tools/verify-chapters.mjs --final` first (0 LLM tokens) for full-manuscript markdown, manifest JSON, and cross-act casualty/injury/trope sweeps, then perform targeted judgment spot-checks ONLY on Act-boundary seams (~25 closing/opening lines), sensitive/explicit chapters, final-chapter closing resonance, and script-flagged lines, repair surgically, and re-verify to exit `0`.',
    '',
    '## 3. Fandom & Source-Work Research Directive',
    '',
    'During Pass 1, research the source work(s) thoroughly and synthesize findings into `references/story-bible.md`:',
    '',
    '- Verify canon timeline placement, preceding canon events, and active conflicts at the chosen divergence point.',
    '- Capture authentic character voices, speech cadences, motivations, and interpersonal dynamics for every canon character involved.',
    '- Record world mechanics, locations, naming conventions, locked terminology spellings, factions, and power or gear rules accurately.',
    '- Document the protagonist profile (background, capabilities, flaws, physical tells, arc), any intentional canon divergences, and every resolved `Agent\'s call` creative decision.',
    '- Track live state separately in `references/continuity-ledger.md` (timeline anchor, character state/injuries/inventory, promises/debts, per-character knowledge matrix, relationships, permanent casualties, verifier phrase/motif rules, and compact 2 to 3 line chapter deltas).',
    '',
    '## 4. Project Rules Setup (`rules/story-rules.md`)',
    '',
    'A starter `rules/story-rules.md` is pre-seeded in this workspace. During Pass 1, refine and enrich it with fandom-specific voice, locked terminology, and naming guardrails without removing user-locked rules, hard boundaries, the No-Spoiler Law, or the Arisium Chapter Markdown Contract.',
    '',
  ];

  if (activeRules.length === 0) {
    lines.push(
      'No preset or custom rules were selected. Preserve the locked No-Spoiler Law and arisium Chapter Markdown Contract in `rules/story-rules.md`.',
      '',
    );
  } else {
    for (const rule of activeRules) {
      lines.push(`### ${rule.title}`, '', rule.body, '');
    }
  }

  lines.push(
    '## 5. Agent Writing Style Guide, Live Handoff Ledger & Deterministic Verifier',
    '',
    'Keep prose craft and continuity lean across passes:',
    '',
    '- **`references/style-guide.md` (authored in Pass 1):** Narrative voice and POV discipline, sentence and paragraph rhythm, dialogue craft, pacing contrast, sensory grounding, and anti-repetition standards tailored to this fandom, rating, and tone.',
    '- **`references/continuity-ledger.md` (pre-scaffolded, populated in Pass 1, updated after every chapter):** Compact pass-to-pass `HANDOFF.md` tracking world/timeline anchor, character state/injuries/inventory, promises/debts and per-character knowledge matrix, relationship progression, permanent casualties and irreversible world-state ledger, verifier phrase/motif/terminology rules, and non-padded 2 to 3 line chapter delta logs.',
    '- **`tools/verify-chapters.mjs` (pre-scaffolded, 0 LLM tokens):** Deterministic local verifier run after every chapter and at the start/end of the Final Pass. Enforces `chapters/` purity, Clean Markdown Contract (including zero consecutive non-blank lines), word-count floor and exact `Word count: N,NNN` parity, doubled consecutive words, quote balance, style-crutch warnings, ledger-driven terminology/banned/Act-capped/spent-motif checks, manifest JSON validation, and cross-act casualty/injury/trope sweeps.',
    '- **`.agents/continuity-auditor.md` (pre-scaffolded, reusable read-only worker):** Invoked **ONCE per Act pass** (never per chapter) after all Act chapters exit `0` on `tools/verify-chapters.mjs`. Judgment-only audit with zero mechanical re-checks.',
    '',
    '## 6. Master Outline Setup & Spoiler-Free Policy (`outline/master-outline.md`)',
    '',
    'Create `outline/master-outline.md` with the header `**FOR WRITER REFERENCE ONLY**` at the top of the file.',
    '',
    '- Group chapters into explicit Acts (for example, 4 chapters per Act) with clear Act headers so each Act authoring prompt can reference its exact line range (`L<start>-L<end>`) without loading out-of-scope Acts.',
    '- Map each chapter with working title, tone, pacing, word-count target, key events, character arc progression, foreshadowing seeds, and sensory anchors.',
  );

  if (isStrictSurprise) {
    lines.push(
      '- **STRICT NO-SPOILER / SURPRISE-ME RULE:** Never paste, quote, summarize, or hint at `outline/master-outline.md` contents in chat messages.',
      '- Never disclose upcoming twists, character fates, betrayal reveals, romantic milestones, or planned endgame beats.',
      '- When reporting progress to the reader, share ONLY: files created/updated, high-level spoiler-free metadata, chapter number/title, word count, and content warnings (if any).',
    );
  } else {
    lines.push(
      '- **HIGH-LEVEL CHECK-IN RULE:** Keep `outline/master-outline.md` writer-only by default. Share only brief, high-level arc check-ins when clarification is genuinely needed, without spoiling scene-level twists.',
    );
  }

  lines.push(
    '',
    '## 7. Arisium Workspace Layout & Chapter Markdown Upload Contract',
    '',
    'Keep this exact directory structure so the entire folder drops directly into arisium Library Import without manual cleanup:',
    '',
    '```text',
    `${deriveFicFolderSlug(draft)}/`,
    '  AGENTS.md                              # Universal agent entrypoint and token-disciplined rules',
    '  brief.md                               # Project brief with YAML frontmatter (Pass 1 only; auto-skipped on import)',
    '  fic-manifest.json                      # Frozen arisium-fic-project/v1 metadata contract',
    '  rules/story-rules.md                   # Persistent authoring rules (auto-skipped on import)',
    '  .agents/continuity-auditor.md          # Single reusable read-only Act Auditor spec (1x per Act)',
    '  tools/verify-chapters.mjs              # Deterministic 0-token chapter and final-pass verifier',
    '  docs/prompts/',
    '    TEMPLATE.md                          # Canonical 8-section preset prepared prompt template',
    '    pass-1-pre-authoring.md              # Pass 1 Pre-Authoring prompt (ZERO chapters written)',
    '    pass-2-act-1.md                      # Generated in Pass 1 from TEMPLATE.md (Act 1 sequential)',
    '    pass-<N>-act-<K>.md                  # Generated in Pass 1 from TEMPLATE.md (subsequent Acts)',
    '    pass-<N+1>-final-verification.md     # Generated in Pass 1 from TEMPLATE.md (Final audit)',
    '  references/',
    '    story-bible.md                       # Canon research, cast profiles, resolved creative calls',
    '    style-guide.md                       # Project prose, dialogue, and pacing guide',
    '    continuity-ledger.md                 # Compact live HANDOFF.md and verifier rule tables',
    '  outline/',
    '    master-outline.md                    # Writer-only Act-sliced chapter outline (auto-skipped on import)',
    '  chapters/',
    '    chapter-01.md                        # Authored sequentially in Pass 2+ (imported chapter 1)',
    '    chapter-02.md                        # Authored sequentially in Pass 2+ (imported chapter 2)',
    '```',
    '',
    '### Strict Chapter Markdown Formatting Rules',
    '',
    '1. **Filenames & Ordering:** Place all chapters in `chapters/` as `chapter-01.md`, `chapter-02.md`, ... (optional `prologue.md` first, `epilogue.md` last, plus `.gitkeep`). Keep every non-chapter file outside `chapters/`.',
    '2. **Single Leading H1:** Start every chapter file with `# Chapter N: Title` (e.g., `# Chapter 1: Gravity`). Never add a second H1 inside the chapter.',
    '3. **Blank-Line Paragraphs & Zero Indentation:** Separate every paragraph with one blank line, leave ZERO consecutive non-blank prose lines (prevents CommonMark paragraph collapse), and use ZERO leading spaces or tabs (never indent prose by 4 spaces).',
    '4. **Balanced & Unfused Emphasis Flanking:** Write `*italic*` and `**bold**` tightly around words with normal spacing outside the asterisks (`*quietly*`, never `* quietly *`, never escaped `\\*`, and never fused against adjacent letters).',
    '5. **Scene Breaks:** Use `---` on its own line with a blank line above and below (never `***` or `* * *`).',
    '6. **Clean UTF-8 Punctuation:** Write UTF-8 quotes and punctuation directly with balanced quotation marks and zero doubled consecutive words. Never output HTML entities (`&nbsp;`, `&mdash;`, `&ldquo;`) or raw HTML tags.',
    `7. **Word-Count Floor & Exact Footer Parity:** Meet at least ${minWordsFormatted} body words per chapter. End each chapter cleanly with \`Word count: N,NNN\` matching the exact computed body word count verified by \`tools/verify-chapters.mjs\` (plus a concise content warning at chapter start only when heavy themes appear).`,
  );

  return lines.join('\n').trimEnd() + '\n';
}

export function buildStoryRulesMarkdown(draft: FicIdeaDraft): string {
  const displayTitle = resolveDisplayTitle(draft);
  const cleanFandoms = formatFieldValue(
    draft.fandoms,
    'Original / unspecified (verify from brief.md)',
  );
  const minWordsFormatted = formatNumber(clampMinWords(draft.minWordsPerChapter));
  const isStrictSurprise = draft.spoilerPolicy === 'strict_surprise';
  const activeRules = resolveActiveRules(draft);
  const activeIds = new Set(activeRules.map((rule) => rule.id));

  const lines: string[] = [
    `# Authoring Rules: ${displayTitle}`,
    '',
    '## Project Identity',
    '',
    `- **Fandom / Source Work(s):** ${cleanFandoms}`,
    `- **POV & Protagonist:** ${formatCreativeFieldValue(draft, 'protagonist', 'Third-person close POV')}`,
    `- **Rating:** ${draft.rating}`,
    `- **Target Length:** ${formatCreativeFieldValue(draft, 'targetChapters', 'Open-ended multi-chapter arc')}`,
    `- **Minimum Words per Chapter:** ${minWordsFormatted} words`,
    `- **Spoiler Policy:** ${isStrictSurprise ? 'Strict Surprise-Me' : 'High-Level Check-Ins Only'}`,
    '',
    '## Locked Workspace Laws (Never Delete)',
    '',
    '### No-Spoiler Law',
    '',
    '- Treat `outline/master-outline.md`, `references/story-bible.md`, and `references/continuity-ledger.md` as strictly writer-only working documents.',
    isStrictSurprise
      ? '- Never reveal, quote, summarize, or hint at plot twists, character fates, hidden motivations, foreshadowing payoffs, or upcoming chapter beats in chat or `fic-manifest.json` summaries.'
      : '- Keep `outline/master-outline.md` writer-only. Confirm only high-level arc direction if blocked, without revealing scene-level twists or endgame turns.',
    '- Keep every progress reply strictly spoiler-free: report only files created/updated, high-level metadata, chapter number/title, word count, and content warnings when applicable.',
    '',
    '### Arisium Chapter Markdown Contract',
    '',
    '- Save authored chapters exclusively inside `chapters/` as zero-padded sequential files: `chapters/chapter-01.md`, `chapters/chapter-02.md`, ... (optional `chapters/prologue.md`, `chapters/epilogue.md`, and `.gitkeep`).',
    '- Start every chapter file with a single leading H1 heading: `# Chapter N: Title` (never a second H1).',
    '- Separate every paragraph with one blank line, leave ZERO consecutive non-blank prose lines (prevents CommonMark paragraph collapse), and use ZERO leading spaces or tabs (never indent paragraphs by 4 spaces).',
    '- Keep inline emphasis balanced and strictly flanking text with clean surrounding spacing (`*italic*`, `**bold**`, zero spaces inside delimiters, zero escaped `\\*`, zero letter-fused boundaries).',
    '- Use `---` on its own blank-line-separated line for scene breaks (never `***` or `* * *`).',
    '- Write UTF-8 punctuation directly with balanced quotation marks, zero doubled consecutive words, ZERO HTML entities (`&nbsp;`, `&mdash;`, `&ldquo;`), and ZERO raw HTML wrapper tags.',
    `- Meet at least ${minWordsFormatted} body words per chapter and close with \`Word count: N,NNN\` matching the exact computed body word count verified by \`node tools/verify-chapters.mjs\`.`,
    '- Keep all non-chapter workspace files (`AGENTS.md`, `brief.md`, `fic-manifest.json`, `rules/`, `docs/`, `outline/`, `references/`, `tools/`, `.agents/`) outside `chapters/`.',
    '',
  ];

  const remainingRules = activeRules.filter(
    (rule) =>
      rule.id !== 'no_spoiler_protocol' &&
      rule.id !== 'arisium_markdown_contract',
  );

  // Include customized overrides for the two locked presets if the user modified them.
  for (const lockedId of [
    'no_spoiler_protocol',
    'arisium_markdown_contract',
  ] as const) {
    if (!activeIds.has(lockedId)) continue;
    const preset = FIC_RULE_PRESETS.find((p) => p.id === lockedId);
    const resolved = activeRules.find((r) => r.id === lockedId);
    if (preset && resolved && isPresetOverridden(draft, preset)) {
      lines.push(
        `### ${resolved.title} (User Custom Override)`,
        '',
        resolved.body,
        '',
      );
    }
  }

  if (remainingRules.length > 0) {
    lines.push('## Active Project Rules', '');
    for (const rule of remainingRules) {
      lines.push(`### ${rule.title}`, '', rule.body, '');
    }
  }

  if (draft.hardNos.trim().length > 0) {
    lines.push('## Hard Boundaries (Do Not Include)', '', draft.hardNos.trim(), '');
  }

  lines.push(
    '## Pass 1 Refinement Slot',
    '',
    'During Pass 1 (Pre-Authoring), enrich this file below with fandom-specific voice cues, terminology spelling, and character naming guardrails discovered during canon research. Never delete any locked law or user boundary above.',
  );

  return lines.join('\n').trimEnd() + '\n';
}

export function buildAgentsMd(draft: FicIdeaDraft): string {
  const displayTitle = resolveDisplayTitle(draft);
  const slug = deriveFicFolderSlug(draft);
  const isStrictSurprise = draft.spoilerPolicy === 'strict_surprise';

  const lines: string[] = [
    `# AGENTS.md: ${displayTitle}`,
    '',
    'Universal instructions for any coding or writing agent working in this fic workspace (Antigravity, Claude Code, Codex, and other workspace agents).',
    '',
    '## Canonical Prompt Template & Read Discipline',
    '',
    '- **Single Canonical Prompt Structure:** Every pass prompt in `docs/prompts/` MUST follow **`docs/prompts/TEMPLATE.md`** (8-section pass structure). Never fork ad-hoc prompt layouts.',
    '- **Pass 1 Preflight:** Read `AGENTS.md`, `brief.md`, `rules/story-rules.md`, `fic-manifest.json`, `docs/prompts/TEMPLATE.md`, `references/continuity-ledger.md`, and `.agents/continuity-auditor.md`.',
    '- **Pass 2..N Preflight (Token-Disciplined):** Read ONLY `AGENTS.md`, `references/continuity-ledger.md`, `rules/story-rules.md`, `references/style-guide.md`, ONLY the current Act line range of `outline/master-outline.md`, ONLY relevant sections of `references/story-bible.md`, and ONLY the closing ~30 lines of the immediately preceding chapter. **SKIP** `brief.md`, `fic-manifest.json`, Pass 1 prompt, full prior-Act chapters, and out-of-scope outline/bible sections.',
    '',
    '## Workspace Map',
    '',
    `- \`${slug}/\``,
    '  - `docs/prompts/TEMPLATE.md`: Canonical 8-section preset prepared prompt template for all passes.',
    '  - `docs/prompts/pass-1-pre-authoring.md`: Pass 1 Pre-Authoring prompt (research, prep, audit, and pre-sliced Act + final prompt generation; **ZERO chapters written**).',
    '  - `docs/prompts/pass-2-act-1.md` .. `pass-<N>-act-<K>.md`: Act-sliced sequential authoring prompts generated in Pass 1 from `docs/prompts/TEMPLATE.md`.',
    '  - `docs/prompts/pass-<N+1>-final-verification.md`: Dedicated Full-Manuscript Verification & Arisium Import Audit prompt generated in Pass 1 from `docs/prompts/TEMPLATE.md`.',
    '  - `rules/story-rules.md`: Persistent authoring rules, voice guardrails, No-Spoiler Law, and Arisium Chapter Markdown Contract.',
    '  - `references/continuity-ledger.md`: Compact live pass-to-pass `HANDOFF.md` and deterministic verifier rule tables (updated after every chapter).',
    '  - `references/story-bible.md`: Canon research, cast profiles, world mechanics, and resolved `Agent\'s call` decisions.',
    '  - `references/style-guide.md`: Prose voice, sentence rhythm, dialogue, and pacing guide.',
    '  - `outline/master-outline.md`: **Strictly writer-only** Act-sliced chapter plan. Never quote or summarize in chat.',
    '  - `tools/verify-chapters.mjs`: Zero-token deterministic verifier run after every chapter and at the start/end of the Final Pass.',
    '  - `.agents/continuity-auditor.md`: Single reusable read-only Act Auditor worker invoked **ONCE per Act pass** after deterministic exit `0`.',
    '  - `fic-manifest.json`: Frozen `arisium-fic-project/v1` metadata contract read by arisium Library Import.',
    '  - `chapters/`: Sequential authored chapter files (`chapter-01.md`, `chapter-02.md`, ...). Authored ONLY in Pass 2..N.',
    '',
    '## Operating Discipline',
    '',
    '- **Multi-Pass Act-Sliced Pipeline:** Pass 1 writes ZERO chapters. Passes 2..N draft one Act sequentially (`N -> N+1 -> ...`; never parallel chapter writers). Pass N+1 runs deterministic cross-act sweeps plus targeted Act-boundary seam spot checks (zero raw full-manuscript dumps).',
    '- **Deterministic-First Verification (0 LLM Tokens):** Run `node tools/verify-chapters.mjs chapters/chapter-NN.md --act <K>` after every chapter and `node tools/verify-chapters.mjs --final` in the Final Pass. Never waste LLM context re-checking formatting, word counts, spelling, doubled words, quotes, or banned/spent phrases.',
    '- **Single End-of-Act Read-Only Auditor:** Invoke `.agents/continuity-auditor.md` ONCE per Act pass after all Act chapters pass `tools/verify-chapters.mjs` with exit `0`. Never spawn per-chapter reviewers.',
    `- **Spoiler-Free Reporting:** ${
      isStrictSurprise
        ? 'Strict Surprise-Me mode is active. Never reveal outline beats, plot twists, character fates, or future scene summaries in chat or in `fic-manifest.json`.'
        : 'High-Level Check-In mode is active. Keep `outline/master-outline.md` writer-only and avoid scene-level spoilers in chat.'
    }`,
    '- **Clean Arisium Export:** Keep all non-chapter files (`AGENTS.md`, `brief.md`, `fic-manifest.json`, `rules/`, `docs/`, `outline/`, `references/`, `tools/`, `.agents/`) outside `chapters/` so the folder drops cleanly into arisium Library Import.',
  ];

  return lines.join('\n').trimEnd() + '\n';
}

export function buildPassPromptTemplateMd(draft: FicIdeaDraft): string {
  const displayTitle = resolveDisplayTitle(draft);
  const minWordsFormatted = formatNumber(clampMinWords(draft.minWordsPerChapter));
  const isStrictSurprise = draft.spoilerPolicy === 'strict_surprise';

  const lines: string[] = [
    `# Preset Prepared Prompt Template (${displayTitle})`,
    '',
    '> **Canonical Source of Truth:** Every pass prompt in `docs/prompts/` (`pass-1-pre-authoring.md`, `pass-2-act-1.md`..`pass-<N>-act-<K>.md`, and `pass-<N+1>-final-verification.md`) MUST conform to this exact 8-section structure. Do not fork ad-hoc prompt layouts across passes.',
    '',
    '## Naming Convention (`docs/prompts/`)',
    '',
    '- `docs/prompts/TEMPLATE.md` (this canonical preset prepared prompt template)',
    '- `docs/prompts/pass-1-pre-authoring.md` (Pass 1: Pre-Authoring ONLY, ZERO chapters written)',
    '- `docs/prompts/pass-2-act-1.md` .. `docs/prompts/pass-<N>-act-<K>.md` (Passes 2..N: Act-sliced sequential authoring, e.g., 4 chapters per Act)',
    '- `docs/prompts/pass-<N+1>-final-verification.md` (Final Pass: Dedicated Full-Manuscript Verification & Arisium Import Audit)',
    '',
    '---',
    '',
    '## Required 8-Section Structure for Every Pass Prompt',
    '',
    '### 1. Header & Session Mode Recommendation',
    '- State the exact Pass ID, Pass Name, scope (Pre-Authoring, Act K Chapters X..Y, or Final Verification), project title, word floor (`' + minWordsFormatted + '+` body words/chapter), and spoiler posture.',
    '- Recommend the session mode: high-craft reasoning model for Pass 1, prose authoring Acts, and Final Verification.',
    '- Explicitly cite `docs/prompts/TEMPLATE.md` as the governing template.',
    '',
    '### 2. Lean Preflights (Explicit Read / Skip Slices)',
    '- Run a private thinking pass before editing any file.',
    '- **READ (exact scoped list):**',
    '  - *Pass 1:* `AGENTS.md`, `brief.md`, `rules/story-rules.md`, `fic-manifest.json`, `docs/prompts/TEMPLATE.md`, `references/continuity-ledger.md`, `.agents/continuity-auditor.md`.',
    '  - *Passes 2..N (Act Authoring):* `AGENTS.md`, `references/continuity-ledger.md`, `rules/story-rules.md`, `references/style-guide.md`, **ONLY** the current Act line range (`L<start>-L<end>`) in `outline/master-outline.md`, **ONLY** the relevant sections of `references/story-bible.md`, and **ONLY** the closing ~30 lines of the immediately preceding chapter (Act 2+ or resuming mid-Act) to lock seam voice, weather, and physical state.',
    '  - *Final Pass (Pass N+1):* `AGENTS.md`, `references/continuity-ledger.md`, `rules/story-rules.md`, `fic-manifest.json`, and verbatim output from `node tools/verify-chapters.mjs --final`.',
    '- **SKIP (explicitly forbidden context bloat):**',
    '  - *Passes 2..N:* SKIP archival Pass 0/1 docs (`brief.md`, `fic-manifest.json`, `docs/prompts/pass-1-pre-authoring.md`), full chapters from earlier Acts, and out-of-scope outline or story-bible sections.',
    '  - *Final Pass (Pass N+1):* SKIP raw full-manuscript chapter dumps. Inspect ONLY Act-boundary seams (~25 closing/opening lines per transition), sensitive/explicit chapters, final-chapter closing resonance, and exact lines flagged by scripts.',
    '',
    '### 3. Orchestration Decision',
    '- **Pass 1:** Lead-only for single-fandom/lightweight research; parallel read-only research subagents ONLY when multi-fandom or deep lore justifies context isolation.',
    '- **Passes 2..N (Act Authoring):** **Sequential Lead Author** (`chapter-N -> chapter-(N+1) -> ...`; NEVER parallel chapter writers) + **Single Reusable Read-Only Act Auditor** (`.agents/continuity-auditor.md`) invoked **ONCE per Act pass** AFTER all chapters in the Act pass `node tools/verify-chapters.mjs --act <K>` with exit code `0`. Never spawn per-chapter reviewers. (Short 1 to 3 chapter works may run Lead-only with a single end-of-pass skeptic check.)',
    '- **Final Pass (Pass N+1):** **Deterministic-First Final Verifier** (Lead runs `node tools/verify-chapters.mjs --final` first, then executes targeted seam/spot judgment checks and surgical repair).',
    '',
    '### 4. Rules, Doctrine & Tool Routing',
    '- Enforce `rules/story-rules.md` (locked No-Spoiler Law, Arisium Clean Markdown Contract, hard boundaries, fandom terminology) and `references/style-guide.md`.',
    '- Route all mechanical checks (directory purity, Markdown contract, consecutive non-blank lines, indentation, emphasis flanking, HTML entities/tags, `---` breaks, word floor and exact footer parity, doubled words, quote balance, style crutches, locked terminology, banned/Act-capped/spent-motif rules, manifest JSON, cross-act sweeps) strictly to `node tools/verify-chapters.mjs` (0 LLM tokens).',
    '- Keep all non-chapter files outside `chapters/`.',
    '',
    '### 5. Ordered TODOs',
    '- Provide a concrete, numbered, bounded execution checklist for the pass:',
    '  - *Passes 2..N:* For each chapter sequentially: (a) verify seam & ledger state, (b) draft full chapter (`' + minWordsFormatted + '+` body words, zero truncation/summarizing) with exact `Word count: N,NNN` footer, (c) update `references/continuity-ledger.md` (tables, casualties, phrase/motif rules, and 2 to 3 line non-padded delta log), (d) run `node tools/verify-chapters.mjs chapters/chapter-NN.md --act <K>` and fix any failures before starting the next chapter.',
    '  - *Final Pass:* (a) run `node tools/verify-chapters.mjs --final`, (b) inspect ONLY Act-boundary seams (~25 lines), sensitive/explicit chapters (staging variety, hard exclusions, Content Warning alignment), final-chapter closing resonance, and script-flagged lines, (c) apply surgical repairs and sync `references/continuity-ledger.md` / `fic-manifest.json` if needed, (d) re-run `node tools/verify-chapters.mjs --final` until exit `0`.',
    '',
    '### 6. Hard Gates & Deterministic Verification Commands',
    '- List exact local commands that MUST exit `0` before audit or handoff:',
    '  - *Pass 1:* `node tools/verify-chapters.mjs --allow-empty` + JSON parse check on `fic-manifest.json` + confirm `chapters/` contains ONLY `.gitkeep`.',
    '  - *Passes 2..N:* `node tools/verify-chapters.mjs chapters/chapter-NN.md --act <K>` after every chapter, and `node tools/verify-chapters.mjs --act <K>` before invoking `.agents/continuity-auditor.md` and again after any auditor-requested fixes.',
    '  - *Final Pass:* `node tools/verify-chapters.mjs --final` at start and end of pass (exit `0`).',
    '',
    '### 7. Pass Audit & Cross-Check Requirement',
    '- **Pass 1:** Fresh skeptic audit of `story-bible.md`, `style-guide.md`, `continuity-ledger.md`, `master-outline.md`, `rules/story-rules.md`, and generated `docs/prompts/pass-2..N+1` prompts against `docs/prompts/TEMPLATE.md`.',
    '- **Passes 2..N:** Invoke `.agents/continuity-auditor.md` **ONCE** after Act deterministic exit `0`, passing verbatim verifier output so the auditor checks ONLY judgment criteria (POV integrity, timeline/injury/casualty irreversibility, hard boundaries & voice differentiation, Act cohesion, ledger accuracy). Fix all blocking `file:line` defects and re-run `node tools/verify-chapters.mjs --act <K>` to exit `0`.',
    '- **Final Pass:** Confirm targeted spot-audit findings resolved, `fic-manifest.json` spoiler-free and valid, and `chapters/` ready for direct Arisium Library Import.',
    '',
    '### 8. Definition of Done & Spoiler-Free Reporting',
    '- Concrete exit checklist proving all pass gates passed.',
    '- **Reporting Policy:** ' +
      (isStrictSurprise
        ? 'STRICT NO-SPOILER / SURPRISE-ME. Report ONLY file paths created/updated, high-level spoiler-free metadata, chapter number/title, verified body word count, content warnings (if any), deterministic verifier exit status, auditor verdict, and exact next pass prompt path. NEVER reveal plot beats, twists, character fates, or outline quotes.'
        : 'HIGH-LEVEL CHECK-IN ONLY. Keep `outline/master-outline.md` writer-only and avoid scene-level twist spoilers in chat. Report file paths, chapter number/title, verified word count, warnings, verifier status, auditor verdict, and next pass prompt path.'),
    '- End every final pass reply with:',
    '  `Verified: ... | Assumed: ... | Uncertain: ... | Additions beyond spec: ...`',
  ];

  return lines.join('\n').trimEnd() + '\n';
}

export function buildContinuityLedgerMd(draft: FicIdeaDraft): string {
  const displayTitle = resolveDisplayTitle(draft);

  const lines: string[] = [
    `# Continuity Ledger: ${displayTitle}`,
    '',
    '> **FOR WRITER REFERENCE ONLY.** Compact live pass-to-pass `HANDOFF.md` updated after **every chapter**. Keep entries terse and factual so Act passes never need to re-read earlier Acts. Sections 5 and 6 are parsed directly by `tools/verify-chapters.mjs`.',
    '',
    '## 1. World & Timeline Anchor',
    '',
    '- **Last Completed Chapter:** None (initialized before Chapter 1)',
    '- **Current Date / Day:** TBD in Pass 1',
    '- **Time of Day & Weather:** TBD in Pass 1',
    '- **Active Setting / Location:** TBD in Pass 1',
    '- **Active World Pressure:** TBD in Pass 1',
    '',
    '## 2. Character State, Injuries & Inventory',
    '',
    '| Character | Location | Physical State & Injuries | Emotional State | Key Inventory |',
    '|---|---|---|---|---|',
    '| (Populate in Pass 1) | TBD | Uninjured | Baseline | TBD |',
    '',
    '## 3. Promises, Debts & Per-Character Knowledge Matrix',
    '',
    '| Character / Pair | Active Promise or Debt | Knows (Verified) | Does Not Know Yet |',
    '|---|---|---|---|',
    '| (Populate in Pass 1) | None | Canon baseline | Unrevealed secrets |',
    '',
    '## 4. Relationship Progression',
    '',
    '| Pair | Current Dynamic | Last Turning Point (Ch) | Active Tension |',
    '|---|---|---|---|',
    '| (Populate in Pass 1) | Baseline | Pre-Ch 01 | TBD |',
    '',
    '## 5. Permanent Casualties & Irreversible World-State Ledger',
    '',
    'Rows with a numeric chapter are swept automatically by `tools/verify-chapters.mjs` so deceased characters never appear alive in later chapters.',
    '',
    '| Entity / Event | Death or Change Chapter | Irreversible Rule / Post-Chapter Guard |',
    '|---|---|---|',
    '| (None yet) | N/A | Log permanent deaths, destroyed sites, or irreversible changes immediately |',
    '',
    '### Injury & Physical Symmetry Guards',
    '',
    'Log lasting physical impairments (missing fingers, scars, broken limbs, blindness) with forbidden intact-state cues for deterministic cross-chapter checking.',
    '',
    '| Character | Since Chapter | Forbidden Intact Cue |',
    '|---|---|---|',
    '| (None yet) | N/A | (Example: raised his intact left hand) |',
    '',
    '## 6. Deterministic Verifier Rules (Parsed by tools/verify-chapters.mjs)',
    '',
    '### Locked Terminology & Spelling',
    '',
    '| Forbidden Variant | Canonical Form |',
    '|---|---|',
    '| (Populate in Pass 1) | (Canonical fandom spelling) |',
    '',
    '### Banned Phrases (0 Allowed)',
    '',
    '- (Populate project-specific banned phrases in Pass 1)',
    '',
    '### Act-Capped Phrases',
    '',
    '| Phrase | Max Per Act |',
    '|---|---|',
    '| (Populate recurring tics or motifs in Pass 1) | 1 |',
    '',
    '### Spent-Motif Watchlist',
    '',
    '| Motif / Signature Image | Spent In Chapter |',
    '|---|---|',
    '| (Log signature metaphors immediately after spending them) | N/A |',
    '',
    '### Forbidden Retcon / Trope Leaks',
    '',
    '- (Populate forbidden canon retcons, anachronistic slang, or banned tropes in Pass 1)',
    '',
    '## 7. Compact Chapter Delta Log (2-3 Lines Per Chapter, Strictly Non-Padded)',
    '',
    'Append one compact 2 to 3 line entry after finishing each chapter (timeline delta, state/injury/relationship changes, ledger rows updated). Do not write plot summaries.',
    '',
    '- **Pre-Ch 01:** Initialized live handoff ledger and deterministic rule tables in Pass 1.',
  ];

  return lines.join('\n').trimEnd() + '\n';
}

export function buildContinuityAuditorSpecMd(draft: FicIdeaDraft): string {
  const displayTitle = resolveDisplayTitle(draft);
  const isStrictSurprise = draft.spoilerPolicy === 'strict_surprise';

  const lines: string[] = [
    `# Act Continuity Auditor (Reusable Read-Only Worker): ${displayTitle}`,
    '',
    'Single reusable read-only worker specification shared across every Act authoring pass (`Pass 2..N`).',
    '',
    '## 1. Invocation Cadence & Hard Boundaries',
    '',
    '- **Cadence:** Invoked **ONCE per Act pass** AFTER all chapters in the Act are drafted sequentially AND `node tools/verify-chapters.mjs --act <K>` exits `0`. NEVER invoke after every individual chapter.',
    '- **Strictly Read-Only:** NEVER create, edit, or delete workspace files. Return findings only to the Lead Author for surgical repair.',
    '- **Non-Redundant Verifier Handoff:** The Lead MUST paste the verbatim stdout of `node tools/verify-chapters.mjs --act <K>` into your task brief. **NEVER re-check** mechanical Markdown formatting, paragraph spacing, indentation, emphasis syntax, HTML entities, word counts, footer parity, spelling/locked terminology, doubled words, quote balance, banned phrases, Act-capped counts, or spent-motif leaks.',
    '',
    '## 2. Explicit Read / Skip Scope',
    '',
    '**READ ONLY:**',
    '- Current Act chapter files (`chapters/chapter-XX.md`..`chapters/chapter-YY.md`)',
    '- `references/continuity-ledger.md`',
    '- `rules/story-rules.md`',
    '- `references/style-guide.md`',
    '- ONLY the current Act line range (`L<start>-L<end>`) in `outline/master-outline.md`',
    '- ONLY the relevant cast/world sections of `references/story-bible.md`',
    '',
    '**SKIP STRICTLY (Zero Token Waste):**',
    '- Full chapters from earlier Acts',
    '- `brief.md`, `fic-manifest.json`, and `docs/prompts/pass-1-pre-authoring.md`',
    '- Out-of-scope Acts in `outline/master-outline.md` and unrelated `references/story-bible.md` sections',
    '',
    '## 3. Judgment-Only Audit Rubric',
    '',
    'Evaluate ONLY narrative judgment dimensions that deterministic scripts cannot catch:',
    '',
    '1. **Deep POV Integrity:** Verify strict POV discipline with zero head-hopping and zero per-character knowledge leaks contradicting Section 3 of `references/continuity-ledger.md`.',
    '2. **Timeline, Injury & Casualty Irreversibility:** Verify physical state, fatigue, injuries, inventory, travel time, weather continuity, and permanent casualties stay causally consistent across the Act and match `references/continuity-ledger.md`.',
    '3. **Hard Boundaries, Rating & Voice Differentiation:** Confirm every user hard boundary in `rules/story-rules.md` holds, rating guardrails and Content Warnings align with scene content, and canon/OC voices remain distinct and grounded.',
    '4. **Cross-Chapter Act Cohesion:** Check emotional momentum, scene-to-scene transitions, pacing contrast, and earned character shifts across the Act (flag unearned turns, flat repetition of beat structure, or abrupt seam disconnects).',
    '5. **Handoff Ledger Accuracy:** Verify `references/continuity-ledger.md` reflects every injury, promise, knowledge shift, relationship shift, casualty, and spent motif introduced in this Act, and that chapter deltas stay compact (2 to 3 lines, strictly non-padded).',
    '',
    '## 4. Required Output Format (Compact & Actionable)',
    '',
    'Return ONLY the following compact report to the Lead Author (never echo full chapters):',
    '',
    '```markdown',
    'VERDICT: PASS | FAIL',
    '',
    'BLOCKING DEFECTS (must fix before Act closes; omit or write "None" on PASS):',
    '- chapters/chapter-NN.md:LINE - [Category] Concise defect and exact fix needed',
    '',
    'HIGH-LEVERAGE POLISH NOTES (at most 5; optional):',
    '- chapters/chapter-NN.md:LINE - Concise craft note',
    '',
    'LEDGER GAPS (if any):',
    '- Exact row/field in references/continuity-ledger.md requiring update',
    '```',
    '',
    `- **Spoiler Posture:** ${
      isStrictSurprise
        ? 'Your report is internal to the Lead Author only. The Lead Author must keep the user-facing summary strictly spoiler-free.'
        : 'Keep outline spoilers internal to the Lead Author.'
    }`,
  ];

  return lines.join('\n').trimEnd() + '\n';
}

export function buildProjectVerifierScript(draft: FicIdeaDraft): string {
  return buildVerifyChaptersScript(clampMinWords(draft.minWordsPerChapter), 4);
}

export function buildFicManifestObject(
  draft: FicIdeaDraft,
  overrides?: { createdAt?: string },
): FicProjectManifest {
  const createdAt = isValidIsoDate(overrides?.createdAt)
    ? overrides.createdAt
    : isValidIsoDate(draft.createdAt)
      ? draft.createdAt
      : new Date().toISOString();

  return {
    schema: 'arisium-fic-project/v1',
    projectId: draft.projectId.trim() || generateProjectId(),
    slug: deriveFicFolderSlug(draft),
    title: resolveDisplayTitle(draft),
    author: draft.authorLabel.trim() || null,
    fandoms: parseFandomList(draft.fandoms),
    tags: deriveProjectTags(draft),
    summary: null,
    chaptersDir: 'chapters',
    spoilerPolicy: draft.spoilerPolicy,
    createdAt,
  };
}

export function buildFicManifestJson(
  draft: FicIdeaDraft,
  overrides?: { createdAt?: string },
): string {
  return JSON.stringify(buildFicManifestObject(draft, overrides), null, 2) + '\n';
}

export function wrapAntigravityPrompt(
  prompt: string,
  draft: FicIdeaDraft,
): string {
  const displayTitle = resolveDisplayTitle(draft);
  const cleanFandoms = draft.fandoms.trim();
  const minWordsFormatted = formatNumber(clampMinWords(draft.minWordsPerChapter));
  const isStrictSurprise = draft.spoilerPolicy === 'strict_surprise';

  const metaLines: string[] = [
    '<!-- arisium fic studio handoff -->',
    `> Project: ${displayTitle}`,
    '> Pass: Pass 1 (Pre-Authoring ONLY, zero chapters written)',
  ];
  if (cleanFandoms) {
    metaLines.push(`> Fandom: ${cleanFandoms}`);
  }
  metaLines.push(
    `> Specs: ${draft.rating} · ${minWordsFormatted}+ words/ch · ${
      isStrictSurprise ? 'No-spoiler mode' : 'High-level check-ins'
    }`,
    '',
    prompt.trimEnd(),
    '',
    '---',
    'Execute Pass 1 autonomously following `docs/prompts/TEMPLATE.md`, `AGENTS.md`, `brief.md`, `rules/story-rules.md`, and `fic-manifest.json` in the workspace root. Do NOT write any chapter files in Pass 1. Generate all Act-sliced authoring prompts (`docs/prompts/pass-2-act-1.md`..`pass-<N>-act-<K>.md`) and `docs/prompts/pass-<N+1>-final-verification.md` strictly from `docs/prompts/TEMPLATE.md`, verify with `node tools/verify-chapters.mjs --allow-empty`, update `fic-manifest.json` spoiler-free, and reply strictly using Section 8.',
  );
  return metaLines.join('\n') + '\n';
}

export function buildPreAuthoringPrompt(
  draft: FicIdeaDraft,
  variant: FicPromptVariant = 'standard',
): string {
  const displayTitle = resolveDisplayTitle(draft);
  const cleanFandoms = draft.fandoms.trim();
  const minWordsFormatted = formatNumber(clampMinWords(draft.minWordsPerChapter));
  const isStrictSurprise = draft.spoilerPolicy === 'strict_surprise';
  const activeRuleCount = resolveActiveRules(draft).length;

  const delegatedFieldsList =
    draft.agentChoiceFields.length > 0
      ? draft.agentChoiceFields
          .map((id) => `\`${AGENT_CHOICE_FIELD_LABELS[id]}\``)
          .join(', ')
      : null;

  const corePromptLines: string[] = [
    `# Pass 1: Pre-Authoring Prompt (${displayTitle})`,
    '',
    '> Structured strictly after the canonical preset prepared prompt template at **`docs/prompts/TEMPLATE.md`**. All prompts generated in this pass (`pass-2-act-1.md`..`pass-<N>-act-<K>.md` and `pass-<N+1>-final-verification.md`) MUST stay synced with `docs/prompts/TEMPLATE.md`.',
    '',
    '## 1. Header & Session Mode Recommendation',
    '',
    '- **Pass ID & Name:** `Pass 1: Pre-Authoring` (`docs/prompts/pass-1-pre-authoring.md`)',
    `- **Project:** ${displayTitle} (Rating: ${draft.rating}, Minimum: ${minWordsFormatted} body words/chapter, Active rules: ${activeRuleCount})`,
    '- **Recommended Session Mode:** High-craft reasoning session (e.g., `Gemini 4 Neon (High)` or equivalent flagship reasoning tier) for canon research, outline architecture, skeptic audit, and Act-sliced prompt engineering.',
    '- **Hard Pass 1 Constraint:** **ZERO chapters written in Pass 1.** Do NOT draft, stub, or create any chapter files inside `chapters/` (keep `chapters/.gitkeep` intact). All chapter drafting runs sequentially in Passes 2..N.',
    '',
    '## 2. Lean Preflights (Explicit Read / Skip Slices)',
    '',
    'Run a private thinking pass before creating or editing any file.',
    '',
    '- **READ (exact Pass 1 set):**',
    '  1. `AGENTS.md`, `brief.md`, `rules/story-rules.md`, and `fic-manifest.json` in full.',
    '  2. `docs/prompts/TEMPLATE.md` (single canonical 8-section structure for every pass prompt).',
    '  3. `references/continuity-ledger.md`, `tools/verify-chapters.mjs`, and `.agents/continuity-auditor.md` (pre-scaffolded workspace templates).',
    '- **SKIP:**',
    '  - Do NOT create or populate files inside `chapters/` during Pass 1.',
    `- **Spoiler Posture Lock:** ${
      isStrictSurprise
        ? 'STRICT NO-SPOILER / SURPRISE-ME mode. Never reveal plot twists, character fates, hidden motivations, or outline beats in chat or in `fic-manifest.json`.'
        : 'HIGH-LEVEL CHECK-IN mode. Keep `outline/master-outline.md` writer-only and avoid scene-level twist spoilers in chat.'
    }`,
    '- Never fabricate canon facts, timelines, character names, or world mechanics without verifying them first.',
    '',
    '## 3. Orchestration Decision',
    '',
    '- **Pass 1 Execution Topology:** Run **Lead-only** for single-fandom or lightweight research. Spawn parallel read-only research subagents ONLY when multi-fandom crossovers or deep canon lore genuinely justify context isolation.',
    '- **Authoring Pipeline Sizing for Passes 2..N & Pass N+1 (Locked Architecture):**',
    '  - **NEVER spawn parallel chapter writers.** Every Act pass drafts chapters strictly sequentially (`N -> N+1 -> ...`) so voice, pacing, and causal continuity stay intact.',
    '  - **Act-Sliced Multi-Pass Batching:** Slice multi-chapter arcs cleanly by Act (default: ~4 chapters per Act pass, e.g., `pass-2-act-1.md` for Ch 01..04, `pass-3-act-2.md` for Ch 05..08, etc.; short 1 to 3 chapter works fit in a single `pass-2-act-1.md`).',
    '  - **Single Reusable Read-Only Act Auditor:** Wire `.agents/continuity-auditor.md` to run **ONCE per Act pass** AFTER all chapters in the Act pass `node tools/verify-chapters.mjs --act <K>` with exit `0`. Never spawn per-chapter reviewers. (For short 1 to 3 chapter works, Lead-only + single end-of-pass skeptic audit is sufficient.)',
    '  - **Dedicated Final Pass (`pass-<N+1>-final-verification.md`):** Deterministic-first (`node tools/verify-chapters.mjs --final`) + targeted judgment spot-audit ONLY on Act-boundary seams (~25 lines), sensitive/explicit chapters, final-chapter closing resonance, and script-flagged lines.',
    '',
    '## 4. Rules, Doctrine & Tool Routing',
    '',
    '- **Canonical Prompt Source:** Keep every generated pass prompt aligned to the 8 sections of `docs/prompts/TEMPLATE.md` (no ad-hoc prompt formats).',
    '- **Locked Workspace Laws (`rules/story-rules.md`):** Never delete user-locked rules, hard boundaries, the No-Spoiler Law, or the Arisium Clean Markdown Contract (single `# Chapter N: Title` H1, blank-line paragraphs, zero consecutive non-blank lines, zero leading indentation, balanced/unfused emphasis, blank-line-padded `---` breaks, clean UTF-8 punctuation with zero HTML entities/tags, minimum word floor + exact `Word count: N,NNN` parity).',
    '- **Deterministic-First Routing (0 LLM Tokens):** Offload all mechanical checks to `tools/verify-chapters.mjs` reading dynamic rules from `references/continuity-ledger.md`. Never instruct LLM passes or the Act Auditor to manually re-check mechanical formatting, word counts, spelling, doubled words, quotes, or banned/spent phrases.',
    '',
    '## 5. Ordered TODOs',
    '',
    '1. **Canon & Source-Work Research (`references/story-bible.md`):**',
    `   - Research the source work(s) named in \`brief.md\` (${formatFieldValue(cleanFandoms, 'see brief.md')}) covering canon timeline placement, preceding events, character voices and speech habits, world mechanics, factions, locked terminology spellings, and naming conventions.`,
    '   - Synthesize verified findings into `references/story-bible.md` with clearly labeled sections (so Pass 2..N prompts can cite only the sections relevant to each Act).',
    delegatedFieldsList
      ? `   - **Resolve every \`Agent's call\` field decisively:** ${delegatedFieldsList}. Internalise the fandom, brief, and active rules to lock the strongest creative direction for each field privately in \`references/story-bible.md\` (never polling the user on plot turns).`
      : '   - Resolve any open or `Agent\'s call` fields in `brief.md` decisively and document the locked choices privately in `references/story-bible.md`.',
    '2. **Refine Rules & Author Style Guide:**',
    '   - Enrich `rules/story-rules.md` with fandom-specific voice cues, locked terminology/spelling, and naming guardrails without deleting any locked law or hard boundary.',
    '   - Author `references/style-guide.md` covering deep POV discipline, sentence/paragraph rhythm, dialogue craft (contractions, subtext, zero info-dumping), pacing contrast, sensory grounding, and anti-repetition standards calibrated to this fandom and rating.',
    '3. **Author Act-Sliced Writer-Only Master Outline (`outline/master-outline.md`):**',
    '   - Start line 1 with `**FOR WRITER REFERENCE ONLY**`.',
    `   - Structure the full arc (${formatCreativeFieldValue(draft, 'targetChapters', 'multi-chapter arc')}) into explicit Acts (for example, 4 chapters per Act) with per-chapter working titles, tone, pacing, word-count target (${minWordsFormatted}+ body words), key scene beats, character arc progression, foreshadowing seeds, and sensory anchors.`,
    '   - Record the exact start/end line range (`L<start>-L<end>`) of each Act section after writing `outline/master-outline.md` so each Act prompt reads ONLY its own slice.',
    '4. **Populate Compact Live Handoff Ledger (`references/continuity-ledger.md`):**',
    '   - Populate Sections 1 through 6 of `references/continuity-ledger.md` with initial timeline/weather anchor, starting character state/injuries/inventory, starting promises/debts and per-character knowledge matrix, baseline relationships, empty casualty/injury guard tables, and project-specific deterministic verifier rules (Locked Terminology & Spelling, Banned Phrases, Act-Capped Phrases, Spent-Motif Watchlist, Forbidden Retcon/Trope Leaks).',
    '5. **Calibrate Deterministic Verifier & Reusable Act Auditor:**',
    '   - Verify `tools/verify-chapters.mjs` runs cleanly on this workspace (`node tools/verify-chapters.mjs --allow-empty`) and matches the project Act size and word floor.',
    '   - Review `.agents/continuity-auditor.md`; append any project-specific hard boundaries if needed without weakening its read-only, 1x-per-Act, non-redundant guardrails.',
    '6. **Update `fic-manifest.json` (Spoiler-Free):**',
    '   - Update `title`, spoiler-free `summary` (1 to 3 grounded sentences setting premise and mood with ZERO plot twists or late-arc reveals), and refined `tags`.',
    '   - Preserve `"schema": "arisium-fic-project/v1"`, `"projectId"`, `"slug"`, `"chaptersDir": "chapters"`, `"spoilerPolicy"`, and `"createdAt"` untouched.',
    '7. **Pre-Slice All Authoring & Final Verification Prompts from `docs/prompts/TEMPLATE.md`:**',
    '   - Generate every Act authoring prompt (`docs/prompts/pass-2-act-1.md` .. `docs/prompts/pass-<N>-act-<K>.md`) strictly following all 8 sections of `docs/prompts/TEMPLATE.md`:',
    '     - Explicit **READ** list (`AGENTS.md`, `references/continuity-ledger.md`, `rules/story-rules.md`, `references/style-guide.md`, exact `outline/master-outline.md` line range `L<start>-L<end>`, exact relevant sections of `references/story-bible.md`, and closing ~30 lines of the immediately preceding chapter for Act 2+).',
    '     - Explicit **SKIP** list (`brief.md`, `fic-manifest.json`, `docs/prompts/pass-1-pre-authoring.md`, full chapters from earlier Acts, out-of-scope outline/bible sections).',
    '     - Sequential drafting loop (`N -> N+1 -> ...`), updating `references/continuity-ledger.md` and running `node tools/verify-chapters.mjs chapters/chapter-NN.md --act <K>` after every chapter.',
    '     - Single end-of-Act `.agents/continuity-auditor.md` invocation AFTER `node tools/verify-chapters.mjs --act <K>` exits `0`, passing verbatim verifier output.',
    '   - Generate `docs/prompts/pass-<N+1>-final-verification.md` strictly following all 8 sections of `docs/prompts/TEMPLATE.md`:',
    '     - Deterministic-first `node tools/verify-chapters.mjs --final` (chapters purity, Clean Markdown Contract, word floor/footer parity, manifest JSON validation, cross-act casualty/injury/retcon sweeps).',
    '     - Targeted spot-audit ONLY (zero full-manuscript dumps): Act-boundary seams (~25 closing/opening lines per Act transition), sensitive/explicit chapters (staging variety, hard exclusions, CW alignment), final-chapter closing resonance, and script-flagged lines.',
    '     - Surgical repair + final `node tools/verify-chapters.mjs --final` exit `0`.',
    '',
    '## 6. Hard Gates & Deterministic Verification Commands',
    '',
    'Run these deterministic gates before closing Pass 1 (all must exit `0`):',
    '1. `node tools/verify-chapters.mjs --allow-empty` (confirms `chapters/` purity and clean script execution).',
    '2. Verify `chapters/` contains ONLY `.gitkeep` (zero chapter files written in Pass 1).',
    '3. Verify `fic-manifest.json` parses as valid JSON with `"schema": "arisium-fic-project/v1"`, `"chaptersDir": "chapters"`, valid `"spoilerPolicy"`, and a spoiler-free `"summary"`.',
    '4. Verify every generated `docs/prompts/pass-*.md` file implements all 8 sections of `docs/prompts/TEMPLATE.md`, includes explicit READ/SKIP slices, wires `tools/verify-chapters.mjs`, and wires `.agents/continuity-auditor.md` ONCE per Act (never per chapter).',
    '',
    '## 7. Pass Audit & Cross-Check Requirement',
    '',
    '- Audit `references/story-bible.md`, `references/style-guide.md`, `references/continuity-ledger.md`, `outline/master-outline.md`, `rules/story-rules.md`, and every generated `docs/prompts/pass-*.md` file critically.',
    '- For multi-arc or complex casts, invoke a fresh read-only review subagent with zero drafting bias; for short single-arc works, run a dedicated skeptic pass directly.',
    '- Check explicitly for: canon contradictions, pacing drag or filler arcs, unjustified OOC drift, rule conflicts, missing ledger verifier rules, inaccurate outline Act line numbers in Act prompts, redundant per-chapter auditor instructions, and accidental spoiler leaks.',
    '- Fix every blocking finding before declaring Pass 1 done.',
    '',
    '## 8. Definition of Done & Spoiler-Free Reporting',
    '',
    '**ALLOWED in your Pass 1 final report:**',
    '- Exact list of files created or updated (paths only)',
    '- Resolved high-level metadata (finalized title, fandoms, rating, planned chapter and Act count, word-count floor; ZERO plot/twist reveals)',
    '- Act-sliced pass map and orchestration topology with concise rationale',
    '- Confirmation that `node tools/verify-chapters.mjs --allow-empty` exited `0`, the skeptic audit passed, and `chapters/` remains untouched',
    '- Exact path to `docs/prompts/pass-2-act-1.md` ready to run in Session 2',
    '',
    '**FORBIDDEN in your Pass 1 final report:**',
    isStrictSurprise
      ? '- Any drafted chapter text or files inside `chapters/`\n- Any summary of plot events, character fates, twists, hidden motivations, or outline beats\n- Quotes or excerpts from `outline/master-outline.md` or secret lore notes'
      : '- Any drafted chapter text or files inside `chapters/`\n- Scene-by-scene spoilers, plot twists, or excerpts from `outline/master-outline.md`',
    '',
    '**Definition of Done (DoD):**',
    '- [ ] ZERO chapter files created inside `chapters/` during Pass 1.',
    '- [ ] `references/story-bible.md`, `references/style-guide.md`, `references/continuity-ledger.md`, Act-sliced `outline/master-outline.md`, and refined `rules/story-rules.md` are complete and pass the skeptic audit.',
    '- [ ] `node tools/verify-chapters.mjs --allow-empty` exits `0` and `.agents/continuity-auditor.md` is ready.',
    '- [ ] `fic-manifest.json` is valid JSON matching `arisium-fic-project/v1` with spoiler-free metadata.',
    '- [ ] All Act authoring prompts (`docs/prompts/pass-2-act-1.md`..`pass-<N>-act-<K>.md`) and `docs/prompts/pass-<N+1>-final-verification.md` conform strictly to `docs/prompts/TEMPLATE.md`.',
    '- [ ] Final reply strictly obeys the Spoiler-Free Reporting Contract above and ends with:',
    '  `Verified: ... | Assumed: ... | Uncertain: ... | Additions beyond spec: ...`',
  ];

  const standardPrompt = corePromptLines.join('\n').trimEnd() + '\n';

  if (variant === 'antigravity') {
    return wrapAntigravityPrompt(standardPrompt, draft);
  }

  return standardPrompt;
}

// Keep existing exported name emitting the Session 1 Pre-Authoring Pass prompt.
export function buildFicInitialPrompt(
  draft: FicIdeaDraft,
  variant: FicPromptVariant = 'standard',
): string {
  return buildPreAuthoringPrompt(draft, variant);
}

export function buildStarterKitFiles(
  draft: FicIdeaDraft,
  overrides?: StarterKitOverrides,
): StarterKitBundle {
  const rootSlug = deriveFicFolderSlug(draft);
  const briefContent =
    typeof overrides?.briefMarkdown === 'string'
      ? overrides.briefMarkdown
      : buildFicBriefMarkdown(draft);
  const promptContent =
    typeof overrides?.preAuthoringPrompt === 'string'
      ? overrides.preAuthoringPrompt
      : buildPreAuthoringPrompt(draft, 'standard');

  const files: StarterKitFile[] = [
    {
      path: 'AGENTS.md',
      content: buildAgentsMd(draft),
    },
    {
      path: 'brief.md',
      content: briefContent,
    },
    {
      path: 'fic-manifest.json',
      content: buildFicManifestJson(draft, { createdAt: overrides?.createdAt }),
    },
    {
      path: 'rules/story-rules.md',
      content: buildStoryRulesMarkdown(draft),
    },
    {
      path: 'docs/prompts/TEMPLATE.md',
      content: buildPassPromptTemplateMd(draft),
    },
    {
      path: 'docs/prompts/pass-1-pre-authoring.md',
      content: promptContent,
    },
    {
      path: 'references/continuity-ledger.md',
      content: buildContinuityLedgerMd(draft),
    },
    {
      path: 'tools/verify-chapters.mjs',
      content: buildProjectVerifierScript(draft),
    },
    {
      path: '.agents/continuity-auditor.md',
      content: buildContinuityAuditorSpecMd(draft),
    },
    {
      path: 'chapters/.gitkeep',
      content: '',
    },
    {
      path: 'outline/.gitkeep',
      content: '',
    },
  ];

  return { rootSlug, files };
}

export async function buildStarterKitZipBlob(
  draft: FicIdeaDraft,
  overrides?: StarterKitOverrides,
): Promise<Blob> {
  const bundle = buildStarterKitFiles(draft, overrides);
  const zip = new JSZip();
  for (const file of bundle.files) {
    zip.file(`${bundle.rootSlug}/${file.path}`, file.content);
  }
  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

interface FsWritableStreamLike {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
}

interface FsFileHandleLike {
  createWritable: () => Promise<FsWritableStreamLike>;
}

interface FsDirectoryHandleLike {
  getDirectoryHandle: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<FsDirectoryHandleLike>;
  getFileHandle: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<FsFileHandleLike>;
}

interface DirectoryPickerOptionsLike {
  id?: string;
  mode?: 'read' | 'readwrite';
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (
    options?: DirectoryPickerOptionsLike,
  ) => Promise<FsDirectoryHandleLike>;
}

export function supportsDirectFolderExport(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as WindowWithDirectoryPicker;
  return typeof win.showDirectoryPicker === 'function';
}

export async function exportStarterKitToDirectory(
  draft: FicIdeaDraft,
  overrides?: StarterKitOverrides,
): Promise<{ rootSlug: string; fileCount: number }> {
  if (typeof window === 'undefined') {
    throw new Error('Direct folder export is only available in the browser.');
  }
  const win = window as WindowWithDirectoryPicker;
  if (typeof win.showDirectoryPicker !== 'function') {
    throw new Error(
      'Direct folder export is not supported in this browser. Download the .zip kit instead.',
    );
  }

  const bundle = buildStarterKitFiles(draft, overrides);
  const parentHandle = await win.showDirectoryPicker({
    id: 'arisium-fic-starter-kit',
    mode: 'readwrite',
  });
  const rootHandle = await parentHandle.getDirectoryHandle(bundle.rootSlug, {
    create: true,
  });

  for (const file of bundle.files) {
    const segments = file.path.split('/').filter(Boolean);
    const fileName = segments.pop();
    if (!fileName) continue;

    let currentDir = rootHandle;
    for (const dirSegment of segments) {
      currentDir = await currentDir.getDirectoryHandle(dirSegment, {
        create: true,
      });
    }

    const fileHandle = await currentDir.getFileHandle(fileName, {
      create: true,
    });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(file.content);
    } finally {
      await writable.close();
    }
  }

  return {
    rootSlug: bundle.rootSlug,
    fileCount: bundle.files.length,
  };
}
