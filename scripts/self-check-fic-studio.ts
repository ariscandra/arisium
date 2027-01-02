import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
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
  buildContinuityAuditorSpecMd,
  buildContinuityLedgerMd,
  buildFicBriefMarkdown,
  buildFicInitialPrompt,
  buildFicManifestJson,
  buildPassPromptTemplateMd,
  buildPreAuthoringPrompt,
  buildProjectVerifierScript,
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

  // Required multi-pass Act-sliced workflow sections and paths
  assert.match(brief, /## 1\. Story Concept & Core Inputs/);
  assert.match(brief, /## 2\. Multi-Pass Act-Sliced Agent Workflow Architecture/);
  assert.match(brief, /docs\/prompts\/TEMPLATE\.md/);
  assert.match(brief, /docs\/prompts\/pass-1-pre-authoring\.md/);
  assert.match(brief, /docs\/prompts\/pass-2-act-1\.md/);
  assert.match(brief, /pass-<N\+1>-final-verification\.md/);
  assert.match(brief, /ZERO chapters written/);
  assert.match(brief, /tools\/verify-chapters\.mjs/);
  assert.match(brief, /\.agents\/continuity-auditor\.md/);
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
  assert.match(brief, /consecutive non-blank prose lines/i);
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
    assert.match(prompt, /docs\/prompts\/TEMPLATE\.md/, `${name}: canonical template reference`);
    assert.match(prompt, /## 1\. Header & Session Mode Recommendation/, `${name}: Section 1`);
    assert.match(prompt, /ZERO chapters written in Pass 1/, `${name}: Pass 1 no-chapter rule`);
    assert.match(prompt, /## 2\. Lean Preflights \(Explicit Read \/ Skip Slices\)/, `${name}: Section 2`);
    assert.match(prompt, /## 3\. Orchestration Decision/, `${name}: Section 3`);
    assert.match(
      prompt,
      /NEVER spawn parallel chapter writers/i,
      `${name}: explicit warning against parallel chapter drafting`,
    );
    assert.match(prompt, /\.agents\/continuity-auditor\.md/, `${name}: single reusable auditor`);
    assert.match(prompt, /ONCE per Act pass/, `${name}: 1x per Act cadence`);
    assert.match(prompt, /Never spawn per-chapter reviewers/i, `${name}: forbid per-chapter reviewers`);
    assert.match(prompt, /## 4\. Rules, Doctrine & Tool Routing/, `${name}: Section 4`);
    assert.match(prompt, /## 5\. Ordered TODOs/, `${name}: Section 5`);
    assert.match(prompt, /references\/story-bible\.md/, `${name}: story-bible`);
    assert.match(prompt, /Timeline \/ Canon Point/, `${name}: delegated Agent choice listed`);
    assert.match(prompt, /references\/continuity-ledger\.md/, `${name}: continuity ledger`);
    assert.match(prompt, /FOR WRITER REFERENCE ONLY/, `${name}: writer-only header`);
    assert.match(prompt, /docs\/prompts\/pass-2-act-1\.md/, `${name}: Act-sliced prompt generation`);
    assert.match(prompt, /pass-<N\+1>-final-verification\.md/, `${name}: Final verification prompt generation`);
    assert.match(prompt, /## 6\. Hard Gates & Deterministic Verification Commands/, `${name}: Section 6`);
    assert.match(prompt, /node tools\/verify-chapters\.mjs --allow-empty/, `${name}: Pass 1 verifier gate`);
    assert.match(prompt, /## 7\. Pass Audit & Cross-Check Requirement/, `${name}: Section 7`);
    assert.match(prompt, /## 8\. Definition of Done & Spoiler-Free Reporting/, `${name}: Section 8`);
    assert.match(prompt, /fic-manifest\.json/, `${name}: manifest update`);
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
  assert.equal(bundle.files.length, 11, 'Starter kit must contain exactly 11 files');

  const expectedPaths = [
    'AGENTS.md',
    'brief.md',
    'fic-manifest.json',
    'rules/story-rules.md',
    'docs/prompts/TEMPLATE.md',
    'docs/prompts/pass-1-pre-authoring.md',
    'references/continuity-ledger.md',
    'tools/verify-chapters.mjs',
    '.agents/continuity-auditor.md',
    'chapters/.gitkeep',
    'outline/.gitkeep',
  ];
  assert.deepEqual(
    bundle.files.map((f) => f.path),
    expectedPaths,
  );

  // Validate canonical TEMPLATE.md, continuity-ledger.md, continuity-auditor.md, and verify-chapters.mjs
  const templateMd = buildPassPromptTemplateMd(draft);
  assert.match(templateMd, /### 1\. Header & Session Mode Recommendation/);
  assert.match(templateMd, /### 2\. Lean Preflights \(Explicit Read \/ Skip Slices\)/);
  assert.match(templateMd, /### 3\. Orchestration Decision/);
  assert.match(templateMd, /### 4\. Rules, Doctrine & Tool Routing/);
  assert.match(templateMd, /### 5\. Ordered TODOs/);
  assert.match(templateMd, /### 6\. Hard Gates & Deterministic Verification Commands/);
  assert.match(templateMd, /### 7\. Pass Audit & Cross-Check Requirement/);
  assert.match(templateMd, /### 8\. Definition of Done & Spoiler-Free Reporting/);
  assert.match(templateMd, /closing ~30 lines/);
  assert.match(templateMd, /Act-boundary seams \(~25/);
  assert.doesNotMatch(templateMd, /\.cursor|role\.mdc|\bCursor\b/);
  assertNoBannedCopy(templateMd, 'docs/prompts/TEMPLATE.md');

  const ledgerMd = buildContinuityLedgerMd(draft);
  assert.match(ledgerMd, /## 1\. World & Timeline Anchor/);
  assert.match(ledgerMd, /## 2\. Character State, Injuries & Inventory/);
  assert.match(ledgerMd, /## 3\. Promises, Debts & Per-Character Knowledge Matrix/);
  assert.match(ledgerMd, /## 4\. Relationship Progression/);
  assert.match(ledgerMd, /## 5\. Permanent Casualties & Irreversible World-State Ledger/);
  assert.match(ledgerMd, /### Injury & Physical Symmetry Guards/);
  assert.match(ledgerMd, /## 6\. Deterministic Verifier Rules/);
  assert.match(ledgerMd, /### Locked Terminology & Spelling/);
  assert.match(ledgerMd, /### Banned Phrases/);
  assert.match(ledgerMd, /### Act-Capped Phrases/);
  assert.match(ledgerMd, /### Spent-Motif Watchlist/);
  assert.match(ledgerMd, /## 7\. Compact Chapter Delta Log/);
  assertNoBannedCopy(ledgerMd, 'references/continuity-ledger.md');

  const auditorMd = buildContinuityAuditorSpecMd(draft);
  assert.match(auditorMd, /ONCE per Act pass/);
  assert.match(auditorMd, /Strictly Read-Only/);
  assert.match(auditorMd, /NEVER re-check/);
  assert.match(auditorMd, /at most 5/);
  assert.match(auditorMd, /VERDICT: PASS \| FAIL/);
  assert.doesNotMatch(auditorMd, /\.cursor|role\.mdc|\bCursor\b/);
  assertNoBannedCopy(auditorMd, '.agents/continuity-auditor.md');

  const verifierJs = buildProjectVerifierScript(draft);
  assert.match(verifierJs, /DEFAULT_MIN_WORDS = 2800/);
  assertNoBannedCopy(verifierJs, 'tools/verify-chapters.mjs');

  // Validate rules/story-rules.md and AGENTS.md (zero Cursor references)
  const storyRules = buildStoryRulesMarkdown(draft);
  assert.match(storyRules, /^# Authoring Rules: /);
  assert.match(storyRules, /No-Spoiler Law/);
  assert.match(storyRules, /Arisium Chapter Markdown Contract/);
  assert.match(storyRules, /consecutive non-blank prose lines/i);
  assert.match(storyRules, /No time-travel resets\./);
  assert.doesNotMatch(storyRules, /\.cursor|role\.mdc|alwaysApply|\bCursor\b/);
  assertNoBannedCopy(storyRules, 'rules/story-rules.md');

  const agentsMd = buildAgentsMd(draft);
  assert.match(agentsMd, /docs\/prompts\/TEMPLATE\.md/);
  assert.match(agentsMd, /brief\.md/);
  assert.match(agentsMd, /rules\/story-rules\.md/);
  assert.match(agentsMd, /fic-manifest\.json/);
  assert.match(agentsMd, /pass-1-pre-authoring\.md/);
  assert.match(agentsMd, /tools\/verify-chapters\.mjs/);
  assert.match(agentsMd, /\.agents\/continuity-auditor\.md/);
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

function runVerifier(cwd: string, args: string[]): { code: number; stdout: string } {
  try {
    const stdout = execFileSync(process.execPath, ['tools/verify-chapters.mjs', ...args], {
      cwd,
      encoding: 'utf8',
    });
    return { code: 0, stdout };
  } catch (err) {
    const execErr = err as { status?: number; stdout?: string; stderr?: string };
    return {
      code: typeof execErr.status === 'number' ? execErr.status : 1,
      stdout: `${execErr.stdout ?? ''}${execErr.stderr ?? ''}`,
    };
  }
}

function checkGeneratedVerifierSmoke() {
  const draft = createDefaultFicDraft();
  draft.title = 'Iron Harbor';
  draft.fandoms = 'Original';
  draft.minWordsPerChapter = 300;

  const bundle = buildStarterKitFiles(draft);
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'arisium-verifier-smoke-'));

  try {
    for (const file of bundle.files) {
      const targetPath = path.join(tmpRoot, file.path);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, file.content, 'utf8');
    }

    // 1. Pass 1 pre-authoring smoke check (--allow-empty)
    const emptyRes = runVerifier(tmpRoot, ['--allow-empty']);
    assert.equal(emptyRes.code, 0, `Pass 1 --allow-empty must exit 0:\n${emptyRes.stdout}`);
    assert.match(emptyRes.stdout, /VERDICT: PASS/);

    // 2. Populate realistic ledger rules and spoiler-free manifest summary
    const manifestPath = path.join(tmpRoot, 'fic-manifest.json');
    const manifestObj = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    manifestObj.summary = 'Two coastal surveyors chart an abandoned breakwater before winter closes the strait.';
    fs.writeFileSync(manifestPath, JSON.stringify(manifestObj, null, 2) + '\n', 'utf8');

    const populatedLedger = [
      '# Continuity Ledger: Iron Harbor',
      '',
      '## 5. Permanent Casualties & Irreversible World-State Ledger',
      '',
      '| Entity / Event | Death or Change Chapter | Irreversible Rule / Post-Chapter Guard |',
      '|---|---|---|',
      '| Captain Bram | Ch 1 | Deceased in Ch 1; never alive post-Ch 1 |',
      '',
      '### Injury & Physical Symmetry Guards',
      '',
      '| Character | Since Chapter | Forbidden Intact Cue |',
      '|---|---|---|',
      '| Mira | Ch 1 | unscarred left cheek |',
      '',
      '## 6. Deterministic Verifier Rules (Parsed by tools/verify-chapters.mjs)',
      '',
      '### Locked Terminology & Spelling',
      '',
      '| Forbidden Variant | Canonical Form |',
      '|---|---|',
      '| Break-water | breakwater |',
      '',
      '### Banned Phrases (0 Allowed)',
      '',
      '- shiver down her spine',
      '',
      '### Act-Capped Phrases',
      '',
      '| Phrase | Max Per Act |',
      '|---|---|',
      '| salt wind | 1 |',
      '',
      '### Spent-Motif Watchlist',
      '',
      '| Motif / Signature Image | Spent In Chapter |',
      '|---|---|',
      '| drowned lantern | Ch 1 |',
      '',
      '### Forbidden Retcon / Trope Leaks',
      '',
      '- magic reset amulet',
    ].join('\n');
    fs.writeFileSync(
      path.join(tmpRoot, 'references/continuity-ledger.md'),
      populatedLedger + '\n',
      'utf8',
    );

    const buildBody = (extraParagraphs: string[], padCount: number) => {
      const filler = Array.from(
        { length: padCount },
        (_, i) => `Lantern beam ${i + 1} crossed wet timber beside quiet moorings under steady fog.`,
      ).join(' ');
      const bodyParas = [...extraParagraphs, filler];
      const wordCount = bodyParas.join(' ').trim().split(/\s+/).filter(Boolean).length;
      return { bodyParas, wordCount };
    };

    // Valid Chapter 1 (includes valid multi-paragraph dialogue continuation and "had had")
    const ch1Data = buildBody(
      [
        '"Hold the rope steady before the swell hits the pier.',
        '"And watch the mooring iron," Mira called across the salt wind.',
        'She had had enough of broken gauges and *quiet* warnings beside the drowned lantern.',
      ],
      30,
    );
    const ch1Md = [
      '# Chapter 1: Salt Line',
      '',
      ch1Data.bodyParas[0],
      '',
      ch1Data.bodyParas[1],
      '',
      '---',
      '',
      ch1Data.bodyParas[2],
      '',
      ch1Data.bodyParas[3],
      '',
      `Word count: ${ch1Data.wordCount.toLocaleString('en-US')}`,
      '',
    ].join('\n');
    fs.writeFileSync(path.join(tmpRoot, 'chapters/chapter-01.md'), ch1Md, 'utf8');

    // Valid Chapter 2 (remembers Captain Bram in memory context -> must NOT false-positive)
    const ch2Data = buildBody(
      [
        'Mira remembered how Captain Bram used to smile before the storm took the barge.',
        'The harbor stayed calm through dawn as gulls wheeled over the breakwater.',
      ],
      30,
    );
    const ch2Md = [
      '# Chapter 2: Low Tide',
      '',
      ch2Data.bodyParas[0],
      '',
      ch2Data.bodyParas[1],
      '',
      ch2Data.bodyParas[2],
      '',
      `Word count: ${ch2Data.wordCount.toLocaleString('en-US')}`,
      '',
    ].join('\n');
    fs.writeFileSync(path.join(tmpRoot, 'chapters/chapter-02.md'), ch2Md, 'utf8');

    const ch1Pass = runVerifier(tmpRoot, ['chapters/chapter-01.md', '--act', '1']);
    assert.equal(ch1Pass.code, 0, `Valid Chapter 1 must exit 0:\n${ch1Pass.stdout}`);

    const actPass = runVerifier(tmpRoot, ['--act', '1']);
    assert.equal(actPass.code, 0, `Valid Act 1 must exit 0:\n${actPass.stdout}`);

    const finalPass = runVerifier(tmpRoot, ['--final']);
    assert.equal(finalPass.code, 0, `Valid --final sweep must exit 0:\n${finalPass.stdout}`);
    assert.match(finalPass.stdout, /VERDICT: PASS/);

    // 3. Inject real defects into Chapter 2 + stray file and verify ALL are caught
    fs.writeFileSync(path.join(tmpRoot, 'chapters/stray-notes.md'), 'stray\n', 'utf8');
    const badCh2 = [
      '# Chapter 2: Low Tide',
      '',
      '    Indented prose line with &mdash; and <em>tag</em>.',
      'Consecutive non-blank line right after without a blank line.',
      '',
      'She checked the the *"Wait!"*he yelled under the Break-water.',
      '',
      'A shiver down her spine hit in the salt wind near the drowned lantern.',
      '',
      'Captain Bram stepped forward and nodded at her unscarred left cheek with the magic reset amulet.',
      '',
      '"Unclosed dialogue line without continuation.',
      '',
      'He stood up. He looked out. He turned back.',
      '',
      'Word count: 999',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(tmpRoot, 'chapters/chapter-02.md'), badCh2, 'utf8');

    const badFinal = runVerifier(tmpRoot, ['--final']);
    assert.equal(badFinal.code, 1, 'Defective manuscript must fail with exit 1');
    assert.match(badFinal.stdout, /stray-notes\.md: Non-chapter/);
    assert.match(badFinal.stdout, /Leading indentation detected/);
    assert.match(badFinal.stdout, /Consecutive non-blank lines/);
    assert.match(badFinal.stdout, /HTML entity "&mdash;"/);
    assert.match(badFinal.stdout, /Raw HTML tag "<em>"/);
    assert.match(badFinal.stdout, /Doubled consecutive word "the the"/);
    assert.match(badFinal.stdout, /Fused closing emphasis delimiter/);
    assert.match(badFinal.stdout, /Locked terminology violation "Break-water"/);
    assert.match(badFinal.stdout, /Banned phrase detected: "shiver down her spine"/);
    assert.match(badFinal.stdout, /Act 1: Act-capped phrase "salt wind" used 2 times/);
    assert.match(badFinal.stdout, /Spent motif leak "drowned lantern"/);
    assert.match(badFinal.stdout, /Cross-act casualty guard: "Captain Bram"/);
    assert.match(badFinal.stdout, /Cross-act injury symmetry guard for Mira/);
    assert.match(badFinal.stdout, /Cross-act forbidden retcon\/trope leak: "magic reset amulet"/);
    assert.match(badFinal.stdout, /Uneven straight double quotation marks/);
    assert.match(badFinal.stdout, /Word count footer .* does not match/);
    assert.match(badFinal.stdout, /Style crutch: 3\+ consecutive sentences start with "He"/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function main() {
  checkPresetsInventory();
  checkAgentChoiceFields();
  checkDefaultBriefGeneration();
  checkRuleTogglesOverridesAndCustomRules();
  checkPreAuthoringPromptContract();
  await checkStarterKitFilesAndZip();
  checkUiSourceHygiene();
  checkGeneratedVerifierSmoke();
  console.log('self-check-fic-studio: all assertions passed');
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
