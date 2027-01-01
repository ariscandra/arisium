import JSZip from 'jszip';
import {
  FIC_RULE_PRESETS,
  getDefaultEnabledRuleIds,
  type FicRulePreset,
} from '@/lib/fic-studio/presets';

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
    '## 2. Two-Pass Agent Workflow Architecture',
    '',
    'This workspace runs a disciplined two-pass workflow so planning quality and prose continuity never compete for the same context window:',
    '',
    '- **Session 1 (Pre-Authoring ONLY via `docs/prompts/pass-1-pre-authoring.md`):** Research canon, resolve every `Agent\'s call` field decisively, write `references/story-bible.md`, refine `.cursor/rules/role.mdc`, author `references/style-guide.md` and `references/continuity-ledger.md`, write the writer-only `outline/master-outline.md`, run a fresh skeptic audit, size the Authoring Pass orchestration critically, update `fic-manifest.json`, and generate `docs/prompts/pass-2-authoring.md`. **ZERO chapters are written in Session 1.**',
    '- **Session 2+ (Authoring Pass via `docs/prompts/pass-2-authoring.md`):** Draft chapters sequentially into `chapters/chapter-01.md`..N, update `references/continuity-ledger.md` after every chapter, verify continuity, repetition, and arisium Markdown formatting gates, and report strictly spoiler-free.',
    '',
    '## 3. Fandom & Source-Work Research Directive',
    '',
    'During Pass 1, research the source work(s) thoroughly and synthesize findings into `references/story-bible.md`:',
    '',
    '- Verify canon timeline placement, preceding canon events, and active conflicts at the chosen divergence point.',
    '- Capture authentic character voices, speech cadences, motivations, and interpersonal dynamics for every canon character involved.',
    '- Record world mechanics, locations, naming conventions, factions, and power or gear rules accurately.',
    '- Document the protagonist profile (background, capabilities, flaws, physical tells, arc), any intentional canon divergences, and every resolved `Agent\'s call` creative decision.',
    '- Track live state separately in `references/continuity-ledger.md` (emotional state, injuries, promises, locations, relationships, time of day, and phrase-repetition watchlist).',
    '',
    '## 4. Project Rules Setup (`.cursor/rules/role.mdc`)',
    '',
    'A starter `.cursor/rules/role.mdc` (`alwaysApply: true`) is pre-seeded in this workspace. During Pass 1, refine and enrich it with fandom-specific voice, terminology, and naming guardrails without removing user-locked rules, hard boundaries, the No-Spoiler Law, or the Arisium Chapter Markdown Contract.',
    '',
  ];

  if (activeRules.length === 0) {
    lines.push(
      'No preset or custom rules were selected. Preserve the locked No-Spoiler Law and arisium Chapter Markdown Contract in `.cursor/rules/role.mdc`.',
      '',
    );
  } else {
    for (const rule of activeRules) {
      lines.push(`### ${rule.title}`, '', rule.body, '');
    }
  }

  lines.push(
    '## 5. Agent Writing Style Guide & Continuity Ledger (`references/`)',
    '',
    'Author two companion files inside `references/` during Pass 1:',
    '',
    '- **`references/style-guide.md`:** Narrative voice and POV discipline, sentence and paragraph rhythm, dialogue craft, pacing contrast, sensory grounding, and anti-repetition rules tailored to this fandom, rating, and tone.',
    '- **`references/continuity-ledger.md`:** Structured tracker initialized before Chapter 1 and updated after every chapter covering emotional state, injuries and physical state, promises and debts, character knowledge, locations and inventory, relationship shifts, time of day/weather, and a phrase-repetition watchlist.',
    '',
    '## 6. Master Outline Setup & Spoiler-Free Policy (`outline/master-outline.md`)',
    '',
    'Create `outline/master-outline.md` with the header `**FOR WRITER REFERENCE ONLY**` at the top of the file.',
    '',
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
    '  AGENTS.md                              # Universal agent entrypoint and spoiler-free discipline',
    '  brief.md                               # Project brief with YAML frontmatter (auto-skipped as chapter)',
    '  fic-manifest.json                      # Frozen arisium-fic-project/v1 metadata contract',
    '  .cursor/rules/role.mdc                 # Persistent authoring rules (auto-skipped on import)',
    '  docs/prompts/',
    '    pass-1-pre-authoring.md              # Session 1 Pre-Authoring prompt (ZERO chapters written)',
    '    pass-2-authoring.md                  # Generated at end of Pass 1 for Session 2+ drafting',
    '  references/',
    '    story-bible.md                       # Canon research, cast profiles, resolved creative calls',
    '    style-guide.md                       # Project prose, dialogue, and pacing guide',
    '    continuity-ledger.md                 # Running state and phrase-repetition watchlist',
    '  outline/',
    '    master-outline.md                    # Writer-only chapter outline (auto-skipped on import)',
    '  chapters/',
    '    chapter-01.md                        # Authored in Pass 2+ (imported chapter 1)',
    '    chapter-02.md                        # Authored in Pass 2+ (imported chapter 2)',
    '```',
    '',
    '### Strict Chapter Markdown Formatting Rules',
    '',
    '1. **Filenames & Ordering:** Place all chapters in `chapters/` as `chapter-01.md`, `chapter-02.md`, ... (optional `prologue.md` first, `epilogue.md` last).',
    '2. **Single Leading H1:** Start every chapter file with `# Chapter N: Title` (e.g., `# Chapter 1: Gravity`).',
    '3. **Zero Paragraph Indentation:** Separate paragraphs with one blank line. NEVER indent prose paragraphs with 4 spaces or tabs (indented lines trigger Markdown code blocks).',
    '4. **Clean Emphasis Flanking:** Write `*italic*` and `**bold**` tightly around words with normal spacing outside the asterisks (`*quietly*`, never `* quietly *` and never fused against adjacent letters).',
    '5. **Scene Breaks:** Use `---` on its own line with a blank line above and below.',
    '6. **Clean UTF-8 Punctuation:** Write UTF-8 quotes and punctuation directly. Never output HTML entities (`&nbsp;`, `&mdash;`, `&ldquo;`) or raw HTML tags.',
    `7. **Word-Count Floor & Footer:** Meet at least ${minWordsFormatted} words per chapter. End each chapter cleanly with \`Word count: N,NNN\` (plus a concise content warning at chapter start only when heavy themes appear).`,
  );

  return lines.join('\n').trimEnd() + '\n';
}

export function buildRoleRulesMdc(draft: FicIdeaDraft): string {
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
    '---',
    `description: Persistent authoring rules, spoiler law, and arisium Markdown contract for ${escapeYamlString(displayTitle)}.`,
    'alwaysApply: true',
    '---',
    '',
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
    '- Save authored chapters exclusively inside `chapters/` as zero-padded sequential files: `chapters/chapter-01.md`, `chapters/chapter-02.md`, ... (optional `chapters/prologue.md` and `chapters/epilogue.md`).',
    '- Start every chapter file with a single leading H1 heading: `# Chapter N: Title`.',
    '- Separate paragraphs with one blank line and use ZERO leading spaces or tabs (never indent paragraphs by 4 spaces).',
    '- Keep inline emphasis strictly flanking text with clean surrounding spacing (`*italic*`, `**bold**`, zero spaces inside delimiters).',
    '- Use `---` on its own blank-line-separated line for scene breaks.',
    '- Write UTF-8 punctuation directly with ZERO HTML entities (`&nbsp;`, `&mdash;`, `&ldquo;`) and ZERO raw HTML wrapper tags.',
    `- Meet at least ${minWordsFormatted} words per chapter and close with \`Word count: N,NNN\`.`,
    '- Keep all non-chapter workspace files (`AGENTS.md`, `brief.md`, `fic-manifest.json`, `.cursor/rules/`, `docs/`, `outline/`, `references/`) outside `chapters/`.',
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
    'Universal instructions for any coding or writing agent working in this fic workspace (Antigravity, Cursor, Claude Code, Codex).',
    '',
    '## Read First',
    '',
    '1. `brief.md`: Authoritative story concept, constraints, active rules, and fields marked `Agent\'s call`.',
    '2. `.cursor/rules/role.mdc`: Persistent authoring rules, voice guardrails, No-Spoiler Law, and Arisium Chapter Markdown Contract (`alwaysApply: true`).',
    '3. `fic-manifest.json`: Frozen `arisium-fic-project/v1` metadata file read by arisium Library Import.',
    '',
    '## Workspace Map',
    '',
    `- \`${slug}/\``,
    '  - `docs/prompts/pass-1-pre-authoring.md`: Session 1 Pre-Authoring Pass prompt (research, prep, audit, orchestration sizing, Pass 2 prompt generation; **ZERO chapters written**).',
    '  - `docs/prompts/pass-2-authoring.md`: Session 2+ Authoring Pass prompt generated at the end of Pass 1.',
    '  - `references/story-bible.md`: Canon research, cast profiles, world mechanics, and resolved `Agent\'s call` decisions.',
    '  - `references/style-guide.md`: Prose voice, sentence rhythm, dialogue, and pacing guide.',
    '  - `references/continuity-ledger.md`: Running state tracker (injuries, promises, locations, relationships, time of day, phrase-repetition watchlist).',
    '  - `outline/master-outline.md`: **Strictly writer-only** chapter-by-chapter plan. Never quote or summarize in chat.',
    '  - `chapters/`: Sequential authored chapter files (`chapter-01.md`, `chapter-02.md`, ...). Authored ONLY in Pass 2+.',
    '',
    '## Operating Discipline',
    '',
    '- **Two-Pass Separation:** Session 1 (`pass-1-pre-authoring.md`) prepares, audits, and hands off ONLY. Never write files inside `chapters/` during Session 1.',
    '- **Sequential Chapter Drafting:** During Pass 2+, draft chapters sequentially (never in parallel across chapters) so voice, emotional cadence, and causal continuity stay intact.',
    `- **Spoiler-Free Reporting:** ${
      isStrictSurprise
        ? 'Strict Surprise-Me mode is active. Never reveal outline beats, plot twists, character fates, or future scene summaries in chat or in `fic-manifest.json`.'
        : 'High-Level Check-In mode is active. Keep `outline/master-outline.md` writer-only and avoid scene-level spoilers in chat.'
    }`,
    '- **Clean Arisium Export:** Keep all workspace notes, rules, prompts, outlines, and references outside `chapters/` so the folder drops cleanly into arisium Library Import.',
  ];

  return lines.join('\n').trimEnd() + '\n';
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
    'Execute Pass 1 (Phases 1 through 5) autonomously using `AGENTS.md`, `brief.md`, `.cursor/rules/role.mdc`, and `fic-manifest.json` in the workspace root. Do NOT write any chapter files in Session 1. Generate `docs/prompts/pass-2-authoring.md`, update `fic-manifest.json` spoiler-free, and reply strictly using Section 8.',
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
    '## 1. Header & Session Posture',
    '',
    '- **Pass ID:** `Pass 1: Pre-Authoring` (`docs/prompts/pass-1-pre-authoring.md`)',
    `- **Project:** ${displayTitle} (Rating: ${draft.rating}, Minimum: ${minWordsFormatted} words/chapter, Active rules: ${activeRuleCount})`,
    '- **Role:** Pre-Authoring Lead responsible for canon research, workspace preparation, fresh skeptic pre-authoring audit, critical Authoring Pass orchestration sizing, and Pass 2 prompt engineering ONLY.',
    '- **Hard Session 1 Constraint:** **ZERO chapters written in Session 1.** Do NOT draft, stub, or create any chapter files inside `chapters/` during this session (leave `chapters/.gitkeep` intact). All chapter drafting happens in Session 2+ via `docs/prompts/pass-2-authoring.md`.',
    '',
    '## 2. Lean Preflights',
    '',
    'Before creating or editing any file:',
    '1. Read `AGENTS.md`, `brief.md`, `.cursor/rules/role.mdc`, and `fic-manifest.json` in full. Treat every user requirement, active rule, and hard boundary as authoritative.',
    '2. Inspect existing files in the workspace so you never overwrite existing work or duplicate reference docs.',
    `3. Lock your reporting posture immediately: ${
      isStrictSurprise
        ? 'STRICT NO-SPOILER / SURPRISE-ME mode. Never reveal plot twists, character fates, hidden motivations, or outline beats in chat or in `fic-manifest.json`.'
        : 'HIGH-LEVEL CHECK-IN mode. Keep `outline/master-outline.md` writer-only and avoid scene-level twist spoilers in chat.'
    }`,
    '4. Do not fabricate canon facts, timelines, character names, or world mechanics without verifying them in Phase 1.',
    '',
    '## 3. Phase 1: Fandom & Source-Work Research (`references/story-bible.md`)',
    '',
    `- Research the source work(s) named in \`brief.md\` (${formatFieldValue(cleanFandoms, 'see brief.md')}) covering canon timeline placement, preceding events, character voices and speech habits, world mechanics, factions, terminology, and naming conventions.`,
    '- **Subagent sizing for research:** Run Lead-only for single-fandom or lightweight research. Use parallel read-only research subagents ONLY when multi-fandom crossovers or deep canon lore genuinely justify context isolation.',
    '- Synthesize verified findings into `references/story-bible.md` covering canon anchors, world rules, cast profiles, protagonist profile, and any intentional AU or canon divergences.',
    delegatedFieldsList
      ? `- **Resolve every \`Agent's call\` field decisively:** ${delegatedFieldsList}. Internalise the fandom, brief, and active rules to choose the strongest creative direction for each field and document the locked choices privately in \`references/story-bible.md\` (never polling the user on plot turns).`
      : '- Resolve any open or `Agent\'s call` fields in `brief.md` decisively and document the locked creative choices privately in `references/story-bible.md`.',
    '',
    '## 4. Phase 2: Rules Refinement, Style Guide & Continuity Ledger',
    '',
    '- **Refine `.cursor/rules/role.mdc`:** Enrich the starter `.cursor/rules/role.mdc` (`alwaysApply: true`) with fandom-specific voice cues, terminology spelling, and character naming guardrails discovered in Phase 1. NEVER delete user-locked rules, hard boundaries, the No-Spoiler Law, or the Arisium Chapter Markdown Contract.',
    '- **Author `references/style-guide.md`:** Define deep POV discipline, sentence and paragraph rhythm, dialogue craft (contractions, subtext, zero info-dumping), pacing contrast between action and quiet scenes, sensory grounding, and anti-repetition rules calibrated to this fandom and rating.',
    '- **Initialize `references/continuity-ledger.md`:** Create a clean structured ledger ready for Chapter 1 onward tracking:',
    '  - Emotional state and unresolved tensions',
    '  - Injuries, fatigue, and physical state',
    '  - Promises, debts, and per-character knowledge state',
    '  - Exact locations, inventory, and active relationships',
    '  - Time of day, weather, and timeline elapsed',
    '  - Phrase-repetition watchlist (signature metaphors, similes, and body-language tics already spent)',
    '',
    '## 5. Phase 3: Writer-Only Master Outline (`outline/master-outline.md`)',
    '',
    '- Author `outline/master-outline.md` opening with `**FOR WRITER REFERENCE ONLY**` on line 1.',
    `- Structure the full arc (${formatCreativeFieldValue(draft, 'targetChapters', 'multi-chapter arc')}) with per-chapter working titles, tone, pacing, word-count target (${minWordsFormatted}+ words), key scene beats, character arc progression, foreshadowing seeds, and concrete sensory details.`,
    isStrictSurprise
      ? '- CRITICAL: Never paste, quote, summarize, or hint at any outline beats in your reply to the user.'
      : '- Keep `outline/master-outline.md` strictly writer-only; never reveal scene-level twists or endgame beats in chat.',
    '',
    '## 6. Phase 4: Fresh Skeptic Pre-Authoring Audit',
    '',
    '- Audit `references/story-bible.md`, `references/style-guide.md`, `references/continuity-ledger.md`, `outline/master-outline.md`, and `.cursor/rules/role.mdc` critically before preparing Pass 2.',
    '- For multi-arc or complex casts, invoke a fresh review subagent with zero drafting bias to run this audit; for short single-arc works, perform a dedicated skeptic audit pass directly.',
    '- Check explicitly for: canon contradictions, pacing drag or filler arcs, unjustified OOC drift, conflicting rules in `.cursor/rules/role.mdc`, missing continuity-ledger columns, and accidental spoiler leaks.',
    '- Fix every blocking finding directly in the files before moving to Phase 5.',
    '',
    '## 7. Phase 5: Critical Authoring Orchestration Sizing & Pass 2 Handoff',
    '',
    '### 7.1 Authoring Orchestration Decision (No Blind Parallel Chapter Writers)',
    '',
    'Critically evaluate the planned chapter count, cast density, and context budget to select the exact Authoring Pass workflow:',
    '- **NEVER blindly spawn parallel chapter writers.** Drafting chapters sequentially preserves narrative voice, emotional momentum, and causal continuity across chapter boundaries.',
    '- **Short work (1 to 3 chapters):** Select a **Lead-only Authoring Pass**.',
    '- **Medium or long work (4+ chapters):** Select a **Lead Author writing chapters sequentially** plus an optional fresh **Continuity & Repetition Auditor** subagent (auditing each finished chapter against `references/story-bible.md`, `references/continuity-ledger.md`, prior chapter phrasing, and the Arisium `.md` format contract) plus **multi-pass batching** (for example, Chapters 1 to 4 in Pass 2, Chapters 5 to 8 in Pass 3) so context never degrades.',
    '- Create `.agents/pass-2-authoring/` worker spec files ONLY if a fresh auditor subagent is genuinely justified by context boundaries. Skip `.agents/` entirely for Lead-only passes.',
    '',
    '### 7.2 Update `fic-manifest.json` (Spoiler-Free)',
    '',
    '- Update `fic-manifest.json` with the finalized `title`, a concise spoiler-free `summary` (1 to 3 grounded sentences setting premise and mood with ZERO plot twists or late-arc reveals), and refined `tags` so arisium Library Import reads them cleanly.',
    '- Preserve `"schema": "arisium-fic-project/v1"`, `"projectId"`, `"slug"`, `"chaptersDir": "chapters"`, `"spoilerPolicy"`, and `"createdAt"` untouched.',
    '',
    '### 7.3 Author Standalone `docs/prompts/pass-2-authoring.md`',
    '',
    'Write a complete, self-contained `docs/prompts/pass-2-authoring.md` modeled on the standard multi-pass prompt template:',
    '1. **Header & Session Posture:** Pass 2 Authoring Lead, finalized title, exact chapter batch to write in Pass 2, and spoiler posture.',
    '2. **Lean Preflights:** Read `AGENTS.md`, `brief.md`, `.cursor/rules/role.mdc`, `fic-manifest.json`, `references/story-bible.md`, `references/style-guide.md`, `references/continuity-ledger.md`, and `outline/master-outline.md`.',
    '3. **Orchestration Decision:** Name the exact topology chosen in 7.1 (Lead-only or Lead Author + fresh Continuity & Repetition Auditor, referencing `.agents/pass-2-authoring/` only if created) and enforce sequential chapter drafting.',
    '4. **Sequential Chapter Authoring Loop:** Draft one complete chapter at a time into `chapters/chapter-01.md`..N (meeting or exceeding the word-count floor with zero summarizing or truncation), update `references/continuity-ledger.md` after every chapter, and run the repetition and continuity check before moving to the next chapter.',
    '5. **Hard Verification Gates:** Verify every chapter file against the Arisium Clean Markdown Contract (`chapters/chapter-NN.md`, single leading `# Chapter N: Title`, blank-line paragraphs with ZERO 4-space indents, clean `*italic*`/`**bold**` flanking, `---` scene breaks, clean UTF-8 punctuation with zero HTML entities, word-count floor, and trailing `Word count: N,NNN`).',
    '6. **Spoiler-Free Reporting Contract & Next-Pass Handoff:** Define ALLOWED vs FORBIDDEN chat report fields and, if multi-pass batching applies, instruct Pass 2 to generate `docs/prompts/pass-3-authoring.md` before closing.',
    '',
    '## 8. Spoiler-Free Reporting Contract & Definition of Done (DoD)',
    '',
    '**ALLOWED in your Session 1 final report:**',
    '- Exact list of files created or updated (paths only)',
    '- Resolved high-level metadata (finalized title, fandoms, rating, planned chapter count, word-count floor; ZERO plot/twist reveals)',
    '- Recommended Authoring Pass orchestration topology and concise rationale',
    '- Confirmation that the Phase 4 fresh skeptic audit passed and `chapters/` remains untouched',
    '- Exact path to `docs/prompts/pass-2-authoring.md` ready to run in Session 2',
    '',
    '**FORBIDDEN in your Session 1 final report:**',
    isStrictSurprise
      ? '- Any drafted chapter text or files inside `chapters/`\n- Any summary of plot events, character fates, twists, hidden motivations, or outline beats\n- Quotes or excerpts from `outline/master-outline.md` or secret lore notes'
      : '- Any drafted chapter text or files inside `chapters/`\n- Scene-by-scene spoilers, plot twists, or excerpts from `outline/master-outline.md`',
    '',
    '**Definition of Done (DoD):**',
    '- [ ] ZERO chapter files created inside `chapters/` during Session 1.',
    '- [ ] `references/story-bible.md`, `references/style-guide.md`, `references/continuity-ledger.md`, `outline/master-outline.md`, and refined `.cursor/rules/role.mdc` are written and pass the Phase 4 skeptic audit.',
    '- [ ] `fic-manifest.json` is valid JSON matching `arisium-fic-project/v1` with spoiler-free metadata.',
    '- [ ] `docs/prompts/pass-2-authoring.md` is written and ready for Session 2 (plus `.agents/pass-2-authoring/` only if subagents are justified).',
    '- [ ] Final reply strictly obeys the Spoiler-Free Reporting Contract above.',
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
      path: '.cursor/rules/role.mdc',
      content: buildRoleRulesMdc(draft),
    },
    {
      path: 'docs/prompts/pass-1-pre-authoring.md',
      content: promptContent,
    },
    {
      path: 'chapters/.gitkeep',
      content: '',
    },
    {
      path: 'outline/.gitkeep',
      content: '',
    },
    {
      path: 'references/.gitkeep',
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
