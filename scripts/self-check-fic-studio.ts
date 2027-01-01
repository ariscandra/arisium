import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {
  FIC_RULE_CATEGORY_LABELS,
  FIC_RULE_PRESETS,
  getDefaultEnabledRuleIds,
} from '../src/lib/fic-studio/presets';
import {
  AGENT_CHOICE_DIRECTIVE,
  AGENT_CHOICE_FIELDS,
  buildAgentsMd,
  buildFicBriefMarkdown,
  buildFicInitialPrompt,
  buildFicManifestJson,
  buildPreAuthoringPrompt,
  buildStarterKitFiles,
  buildStarterKitZipBlob,
  buildStoryRulesMarkdown,
  createDefaultFicDraft,
  deriveFandomTags,
  deriveFicFolderSlug,
  markEmptyFieldsAsAgentChoice,
  normalizeFicDraft,
  resolveActiveRules,
  toggleAgentChoiceField,
  wrapAntigravityPrompt,
} from '../src/lib/fic-studio/generator';

const BANNED_C2_PATTERNS: ReadonlyArray<RegExp> = [
  /\bseamless(?:ly)?\b/i,
  /\beffortless(?:ly)?\b/i,
  /\belevate\b/i,
  /\bdelightful\b/i,
  /\bsupercharge\b/i,
  /\bturbocharge\b/i,
  /\bstreamline\b/i,
  /\bunlock\b/i,
  /\bharness\b/i,
  /\bempower\b/i,
  /\brevolutionize\b/i,
  /\blevel up\b/i,
  /\bdive in\b/i,
  /\breimagine\b/i,
  /\bmagical?\b/i,
  /\bcurated\b/i,
  /\bbespoke\b/i,
  /\bholistic\b/i,
  /\bnext-level\b/i,
  /\bgame-changing\b/i,
  /\bsynergy\b/i,
  /\becosystem\b/i,
  /\bworkspace hub\b/i,
  /\bcommand center\b/i,
  /\ball-in-one\b/i,
  /\bsuperpowers\b/i,
  /\bproductivity suite\b/i,
  /\bai-powered\b/i,
  /\bpowered by ai\b/i,
  /\boops\b/i,
  /\buh-oh\b/i,
  /\bwhoops\b/i,
  /\byikes\b/i,
  /\bhang tight\b/i,
];

function assertNoBannedCopy(text: string, label: string) {
  for (const pattern of BANNED_C2_PATTERNS) {
    assert.equal(
      pattern.test(text),
      false,
      `${label} must not contain C2 banned pattern ${pattern}`,
    );
  }
  assert.equal(
    text.includes('—'),
    false,
    `${label} must not contain em-dash characters`,
  );
}

function checkPresetsInventory() {
  assert.equal(FIC_RULE_PRESETS.length, 11, 'Expected 11 fic rule presets');

  const ids = new Set(FIC_RULE_PRESETS.map((p) => p.id));
  assert.equal(ids.size, 11, 'Preset IDs must be unique');

  const defaults = new Set(getDefaultEnabledRuleIds());
  assert.equal(defaults.has('no_spoiler_protocol'), true);
  assert.equal(defaults.has('fandom_canon_research'), true);
  assert.equal(defaults.has('arisium_markdown_contract'), true);
  assert.equal(defaults.has('grounded_prose'), true);
  assert.equal(defaults.has('natural_dialogue'), true);
  assert.equal(defaults.has('repetition_control'), true);
  assert.equal(defaults.has('narrative_continuity'), true);
  assert.equal(defaults.has('avoid_tropes_crutches'), true);
  assert.equal(defaults.has('full_chapter_commitment'), true);
  assert.equal(defaults.has('subtle_romance'), false, 'Romance preset defaults OFF');
  assert.equal(
    defaults.has('mature_content_guardrails'),
    false,
    'Mature guardrails preset defaults OFF',
  );

  for (const preset of FIC_RULE_PRESETS) {
    assert.ok(preset.title.trim().length > 0);
    assert.ok(preset.summary.trim().length > 0);
    assert.ok(preset.body.trim().length > 20);
    assert.ok(FIC_RULE_CATEGORY_LABELS[preset.category]);
    assertNoBannedCopy(preset.title, `preset.title(${preset.id})`);
    assertNoBannedCopy(preset.summary, `preset.summary(${preset.id})`);
    assertNoBannedCopy(preset.body, `preset.body(${preset.id})`);
  }
}

function checkAgentChoiceFields() {
  assert.equal(AGENT_CHOICE_FIELDS.length, 8, 'Expected 8 Agent choice fields');

  let draft = createDefaultFicDraft();
  draft.title = 'Temporary Rough Title';
  draft.fandoms = 'Attack on Titan';
  draft.premise = 'A scout discovers a hidden map.';

  // Toggling title ON preserves manual text while emitting internalisation directive
  draft = toggleAgentChoiceField(draft, 'title');
  assert.equal(
    draft.title,
    'Temporary Rough Title',
    'Toggling Agent choice ON must preserve typed title non-destructively',
  );
  assert.equal(
    deriveFicFolderSlug(draft),
    'attack-on-titan',
    'Folder slug must fall back to fandoms when title is Agent choice',
  );

  const briefOn = buildFicBriefMarkdown(draft);
  assert.match(
    briefOn,
    new RegExp(
      `- \\*\\*Working Title:\\*\\* ${AGENT_CHOICE_DIRECTIVE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
    ),
    'Agent choice field must emit explicit internalisation directive',
  );
  assert.equal(
    briefOn.includes('Temporary Rough Title'),
    false,
    'Delegated field must not leak ignored draft text into brief.md',
  );

  // Toggling title OFF immediately restores the preserved manual text
  draft = toggleAgentChoiceField(draft, 'title');
  assert.equal(draft.title, 'Temporary Rough Title');
  const briefOff = buildFicBriefMarkdown(draft);
  assert.match(briefOff, /- \*\*Working Title:\*\* Temporary Rough Title/);

  // Bulk delegate all currently-empty creative fields
  const { nextDraft, addedFields } = markEmptyFieldsAsAgentChoice(draft);
  assert.equal(
    addedFields.includes('canonPoint'),
    true,
    'Empty canonPoint should be marked',
  );
  assert.equal(
    addedFields.includes('charactersAndPairings'),
    true,
    'Empty charactersAndPairings should be marked',
  );
  assert.equal(
    addedFields.includes('toneAndGenre'),
    true,
    'Empty toneAndGenre should be marked',
  );
  assert.equal(
    addedFields.includes('mustHaves'),
    true,
    'Empty mustHaves should be marked',
  );
  assert.equal(
    addedFields.includes('premise'),
    false,
    'Non-empty premise must NOT be overwritten by Leave open fields to agent',
  );
  assert.equal(
    addedFields.includes('title'),
    false,
    'Non-empty title must NOT be overwritten',
  );

  const bulkBrief = buildFicBriefMarkdown(nextDraft);
  assert.match(
    bulkBrief,
    new RegExp(
      `- \\*\\*Timeline / Canon Point:\\*\\* ${AGENT_CHOICE_DIRECTIVE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
    ),
  );
  assert.match(bulkBrief, /A scout discovers a hidden map\./);

  // Backward-compatible normalization for legacy drafts lacking projectId & agentChoiceFields
  const normalizedLegacy = normalizeFicDraft({
    title: 'Legacy Fic',
    fandoms: 'Dune',
    rating: 'Mature',
    agentChoiceFields: ['premise', 'invalid_field', 'premise'],
  });
  assert.ok(normalizedLegacy.projectId.length > 8, 'Legacy draft gets stable projectId');
  assert.deepEqual(normalizedLegacy.agentChoiceFields, ['premise']);
}

function checkDefaultBriefGeneration() {
  const draft = createDefaultFicDraft();
  draft.title = 'Gravity Beyond the Walls';
  draft.fandoms = 'Attack on Titan';
  draft.canonPoint = 'Six months after retaking Shiganshina';
  draft.premise = 'A reconnaissance specialist uncovers evidence of scouts outside Wall Maria.';
  draft.charactersAndPairings = 'Aris Vallois, Historia Reiss, Levi Ackerman, Hange Zoe';
  draft.toneAndGenre = 'Grounded, tactical tension, quiet domesticity';

  const brief = buildFicBriefMarkdown(draft);

  // Clean YAML frontmatter readable by arisium folder uploader
  assert.match(brief, /^---\n/, 'brief.md must begin with YAML frontmatter');
  assert.match(brief, /^title: "Gravity Beyond the Walls"$/m);
  assert.match(brief, /^author: "Aris"$/m);
  assert.match(brief, /^tags: \["attack-on-titan", "mature"\]$/m);

  // Required v2 two-pass sections and paths
  assert.match(brief, /## 1\. Story Concept & Core Inputs/);
  assert.match(brief, /## 2\. Two-Pass Agent Workflow Architecture/);
  assert.match(brief, /docs\/prompts\/pass-1-pre-authoring\.md/);
  assert.match(brief, /docs\/prompts\/pass-2-authoring\.md/);
  assert.match(brief, /ZERO chapters are written in Session 1/);
  assert.match(brief, /references\/story-bible\.md/);
  assert.match(brief, /references\/style-guide\.md/);
  assert.match(brief, /references\/continuity-ledger\.md/);
  assert.match(brief, /AGENTS\.md/);
  assert.match(brief, /fic-manifest\.json/);
  assert.match(brief, /rules\/story-rules\.md/);
  assert.doesNotMatch(brief, /\.cursor|role\.mdc|\bCursor\b/);
  assert.match(brief, /outline\/master-outline\.md/);
  assert.match(brief, /FOR WRITER REFERENCE ONLY/);
  assert.match(brief, /STRICT NO-SPOILER \/ SURPRISE-ME RULE/);

  // Arisium clean Markdown contract specifics
  assert.match(brief, /chapter-01\.md/);
  assert.match(brief, /# Chapter N: Title/);
  assert.match(brief, /4 spaces/i, 'Must explicitly forbid 4-space paragraph indents');
  assert.match(brief, /Word count: N,NNN/);

  assertNoBannedCopy(brief, 'default brief.md');
}

function checkRuleTogglesOverridesAndCustomRules() {
  const draft = createDefaultFicDraft();
  draft.fandoms = 'Attack on Titan, Fullmetal Alchemist';
  assert.deepEqual(deriveFandomTags(draft.fandoms), [
    'attack-on-titan',
    'fullmetal-alchemist',
  ]);

  // Toggle off natural_dialogue
  draft.enabledRuleIds = draft.enabledRuleIds.filter(
    (id) => id !== 'natural_dialogue',
  );
  // Override grounded_prose body
  const customGrounded = '- Keep sentences crisp, cold, and weather-worn.';
  draft.ruleOverrides = { grounded_prose: customGrounded };
  // Add a custom rule
  draft.customRules = [
    {
      id: 'custom-1',
      title: 'Zero Internal Monologue Loops',
      body: '- Show doubt through hesitation and action rather than repeated interior questions.',
    },
  ];

  const active = resolveActiveRules(draft);
  assert.equal(
    active.some((r) => r.id === 'natural_dialogue'),
    false,
    'Disabled preset must be omitted from active rules',
  );
  const brief = buildFicBriefMarkdown(draft);
  assert.equal(
    brief.includes('### Natural Dialogue'),
    false,
    'Disabled preset must not render in brief.md',
  );
  assert.equal(
    brief.includes(customGrounded),
    true,
    'Overridden preset body must emit customized text',
  );
  assert.equal(
    brief.includes('### Zero Internal Monologue Loops'),
    true,
    'Custom rule title must emit in brief.md',
  );
  assert.equal(
    brief.includes('Show doubt through hesitation and action'),
    true,
    'Custom rule body must emit in brief.md',
  );

  // Normalization resilience
  const normalized = normalizeFicDraft({
    rating: 'InvalidRating',
    minWordsPerChapter: 50,
    enabledRuleIds: ['no_spoiler_protocol', 'nonexistent_rule'],
  });
  assert.equal(normalized.rating, 'Mature');
  assert.equal(normalized.minWordsPerChapter, 300);
  assert.deepEqual(normalized.enabledRuleIds, ['no_spoiler_protocol']);
}

function checkPreAuthoringPromptContract() {
  const draft = createDefaultFicDraft();
  draft.title = 'Ash & Iron';
  draft.fandoms = 'Attack on Titan';
  draft.minWordsPerChapter = 3200;
  draft.agentChoiceFields = ['canonPoint', 'mustHaves'];

  const standard = buildFicInitialPrompt(draft, 'standard');
  const aliasStandard = buildPreAuthoringPrompt(draft, 'standard');
  assert.equal(
    standard,
    aliasStandard,
    'buildFicInitialPrompt must emit the exact Session 1 Pre-Authoring Pass prompt',
  );

  const antigravity = buildFicInitialPrompt(draft, 'antigravity');

  for (const [name, prompt] of [
    ['standard', standard],
    ['antigravity', antigravity],
  ] as const) {
    assert.match(prompt, /## 1\. Header & Session Posture/, `${name}: Section 1`);
    assert.match(prompt, /ZERO chapters written in Session 1/, `${name}: Session 1 no-chapter rule`);
    assert.match(prompt, /## 2\. Lean Preflights/, `${name}: Section 2`);
    assert.match(prompt, /## 3\. Phase 1: Fandom & Source-Work Research/, `${name}: Phase 1`);
    assert.match(prompt, /references\/story-bible\.md/, `${name}: story-bible`);
    assert.match(prompt, /Timeline \/ Canon Point/, `${name}: delegated Agent choice listed`);
    assert.match(prompt, /## 4\. Phase 2: Rules Refinement, Style Guide & Continuity Ledger/, `${name}: Phase 2`);
    assert.match(prompt, /references\/continuity-ledger\.md/, `${name}: continuity ledger`);
    assert.match(prompt, /## 5\. Phase 3: Writer-Only Master Outline/, `${name}: Phase 3`);
    assert.match(prompt, /FOR WRITER REFERENCE ONLY/, `${name}: writer-only header`);
    assert.match(prompt, /## 6\. Phase 4: Fresh Skeptic Pre-Authoring Audit/, `${name}: Phase 4 audit`);
    assert.match(prompt, /## 7\. Phase 5: Critical Authoring Orchestration Sizing & Pass 2 Handoff/, `${name}: Phase 5`);
    assert.match(
      prompt,
      /NEVER blindly spawn parallel chapter writers/i,
      `${name}: explicit warning against parallel chapter drafting`,
    );
    assert.match(prompt, /Lead-only Authoring Pass/, `${name}: short-work Lead-only`);
    assert.match(prompt, /Continuity & Repetition Auditor/, `${name}: fresh auditor subagent option`);
    assert.match(prompt, /docs\/prompts\/pass-2-authoring\.md/, `${name}: Pass 2 generation`);
    assert.match(prompt, /fic-manifest\.json/, `${name}: manifest update`);
    assert.match(prompt, /## 8\. Spoiler-Free Reporting Contract & Definition of Done/, `${name}: Section 8`);
    assert.match(prompt, /3,200/, `${name}: formatted min word count`);
    assertNoBannedCopy(prompt, `preAuthoringPrompt(${name})`);
  }

  assert.match(
    antigravity,
    /^<!-- arisium fic studio handoff -->/,
    'Antigravity variant must include handoff envelope header',
  );
  assert.match(antigravity, /> Project: Ash & Iron/);

  const wrappedManual = wrapAntigravityPrompt('# Custom Prompt Body\n', draft);
  assert.match(wrappedManual, /^<!-- arisium fic studio handoff -->/);
  assert.match(wrappedManual, /# Custom Prompt Body/);
}

async function checkStarterKitFilesAndZip() {
  const draft = createDefaultFicDraft();
  draft.title = 'Gravity Beyond the Walls';
  draft.fandoms = 'Attack on Titan, Vinland Saga';
  draft.authorLabel = 'Aris';
  draft.hardNos = 'No time-travel resets.';

  const slug = deriveFicFolderSlug(draft);
  assert.equal(slug, 'gravity-beyond-the-walls');

  const bundle = buildStarterKitFiles(draft);
  assert.equal(bundle.rootSlug, slug);
  assert.equal(bundle.files.length, 8, 'Starter kit must contain exactly 8 files');

  const expectedPaths = [
    'AGENTS.md',
    'brief.md',
    'fic-manifest.json',
    'rules/story-rules.md',
    'docs/prompts/pass-1-pre-authoring.md',
    'chapters/.gitkeep',
    'outline/.gitkeep',
    'references/.gitkeep',
  ];
  assert.deepEqual(
    bundle.files.map((f) => f.path),
    expectedPaths,
  );

  // Validate rules/story-rules.md and AGENTS.md (zero Cursor references)
  const storyRules = buildStoryRulesMarkdown(draft);
  assert.match(storyRules, /^# Authoring Rules: /);
  assert.match(storyRules, /No-Spoiler Law/);
  assert.match(storyRules, /Arisium Chapter Markdown Contract/);
  assert.match(storyRules, /No time-travel resets\./);
  assert.doesNotMatch(storyRules, /\.cursor|role\.mdc|alwaysApply|\bCursor\b/);
  assertNoBannedCopy(storyRules, 'rules/story-rules.md');

  const agentsMd = buildAgentsMd(draft);
  assert.match(agentsMd, /brief\.md/);
  assert.match(agentsMd, /rules\/story-rules\.md/);
  assert.match(agentsMd, /fic-manifest\.json/);
  assert.match(agentsMd, /pass-1-pre-authoring\.md/);
  assert.doesNotMatch(agentsMd, /\.cursor|role\.mdc|\bCursor\b/);
  assertNoBannedCopy(agentsMd, 'AGENTS.md');

  // Validate frozen fic-manifest.json contract
  const manifestRaw = buildFicManifestJson(draft);
  const manifest = JSON.parse(manifestRaw) as Record<string, unknown>;
  assert.equal(manifest.schema, 'arisium-fic-project/v1');
  assert.equal(manifest.projectId, draft.projectId);
  assert.equal(manifest.slug, 'gravity-beyond-the-walls');
  assert.equal(manifest.title, 'Gravity Beyond the Walls');
  assert.equal(manifest.author, 'Aris');
  assert.deepEqual(manifest.fandoms, ['Attack on Titan', 'Vinland Saga']);
  assert.deepEqual(manifest.tags, ['attack-on-titan', 'vinland-saga', 'mature']);
  assert.equal(manifest.summary, null);
  assert.equal(manifest.chaptersDir, 'chapters');
  assert.equal(manifest.spoilerPolicy, 'strict_surprise');
  assert.equal(typeof manifest.createdAt, 'string');
  assert.equal(Number.isNaN(Date.parse(manifest.createdAt as string)), false);

  // Validate .zip generation and readability with JSZip.loadAsync
  const zipBlob = await buildStarterKitZipBlob(draft);
  assert.ok(zipBlob.size > 0, 'Starter kit zip blob must be non-empty');
  const loaded = await JSZip.loadAsync(await zipBlob.arrayBuffer());

  for (const relPath of expectedPaths) {
    const fullZipPath: string = `${slug}/${relPath}`;
    const entry: JSZip.JSZipObject | null = loaded.file(fullZipPath);
    if (!entry) {
      assert.fail(`Zip archive must contain ${fullZipPath}`);
    }
    if (relPath === 'fic-manifest.json') {
      const zippedManifest = JSON.parse(await entry.async('string')) as Record<
        string,
        unknown
      >;
      assert.equal(zippedManifest.schema, 'arisium-fic-project/v1');
      assert.equal(zippedManifest.projectId, draft.projectId);
    }
    if (relPath === 'rules/story-rules.md') {
      const zippedRules: string = await entry.async('string');
      assert.equal(zippedRules.includes('No-Spoiler Law'), true);
      assert.equal(zippedRules.includes('.cursor'), false);
    }
  }

  // Verify overrides flow into starter kit files cleanly
  const overriddenBundle = buildStarterKitFiles(draft, {
    briefMarkdown: '# Custom Brief\n',
    preAuthoringPrompt: '# Custom Pass 1\n',
  });
  assert.equal(
    overriddenBundle.files.find((f) => f.path === 'brief.md')?.content,
    '# Custom Brief\n',
  );
  assert.equal(
    overriddenBundle.files.find(
      (f) => f.path === 'docs/prompts/pass-1-pre-authoring.md',
    )?.content,
    '# Custom Pass 1\n',
  );
}

function checkUiSourceHygiene() {
  const studioPath = path.resolve(
    __dirname,
    '../src/components/library/FicIdeaStudio.tsx',
  );
  const pagePath = path.resolve(
    __dirname,
    '../src/app/(workspace)/library/studio/page.tsx',
  );
  const studioSrc = fs.readFileSync(studioPath, 'utf8');
  const pageSrc = fs.readFileSync(pagePath, 'utf8');

  assertNoBannedCopy(studioSrc, 'FicIdeaStudio.tsx');
  assertNoBannedCopy(pageSrc, 'studio/page.tsx');

  for (const forbidden of ['layoutId', 'domMax', 'animate-spin']) {
    assert.equal(
      studioSrc.includes(forbidden),
      false,
      `FicIdeaStudio.tsx must not contain ${forbidden}`,
    );
  }
  assert.equal(
    studioSrc.includes('useSyncExternalStore'),
    true,
    'FicIdeaStudio.tsx must use useSyncExternalStore for supportsDirectFolderExport',
  );
  assert.equal(
    studioSrc.includes('data-lenis-prevent'),
    true,
    'FicIdeaStudio.tsx must mark scrollable preview containers with data-lenis-prevent',
  );
  assert.equal(
    pageSrc.includes('RoomCanvas'),
    true,
    'studio/page.tsx must wrap content in RoomCanvas',
  );
}

async function main() {
  checkPresetsInventory();
  checkAgentChoiceFields();
  checkDefaultBriefGeneration();
  checkRuleTogglesOverridesAndCustomRules();
  checkPreAuthoringPromptContract();
  await checkStarterKitFilesAndZip();
  checkUiSourceHygiene();
  console.log('self-check-fic-studio: all assertions passed');
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
