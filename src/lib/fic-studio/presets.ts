export type FicRuleCategory =
  | 'workflow'
  | 'worldbuilding'
  | 'formatting'
  | 'style'
  | 'quality'
  | 'content';

export interface FicRulePreset {
  id: string;
  title: string;
  category: FicRuleCategory;
  defaultEnabled: boolean;
  summary: string;
  body: string;
}

export const FIC_RULE_CATEGORY_LABELS: Readonly<Record<FicRuleCategory, string>> = {
  workflow: 'Workflow',
  worldbuilding: 'Research',
  formatting: 'Format',
  style: 'Prose',
  quality: 'Quality',
  content: 'Content',
};

export const FIC_RULE_PRESETS: readonly FicRulePreset[] = [
  {
    id: 'no_spoiler_protocol',
    title: 'No-Spoiler / Surprise-Me Protocol',
    category: 'workflow',
    defaultEnabled: true,
    summary:
      'Keep outlines and story bibles writer-only; never leak plot twists, fates, or upcoming beats in chat.',
    body: [
      '- Treat `outline/master-outline.md` and `references/story-bible.md` as strictly writer-only working documents.',
      '- Never reveal upcoming plot twists, character fates, hidden motivations, foreshadowing payoffs, or future chapter summaries in chat or progress updates.',
      '- Keep every status report strictly spoiler-free: report only chapter number, chapter title, word count, content warnings (if any), and files created or updated.',
      '- Commit to creative choices privately instead of polling the reader on story turns.',
    ].join('\n'),
  },
  {
    id: 'fandom_canon_research',
    title: 'Fandom & Canon Research First',
    category: 'worldbuilding',
    defaultEnabled: true,
    summary:
      'Research canon lore, timeline facts, voices, and world mechanics before outlining; log divergences in story-bible.md.',
    body: [
      '- Research the source fandom(s) thoroughly before outlining or drafting: canon timeline placement, character voices and speech habits, world mechanics, terminology, and naming conventions.',
      '- Verify canon facts rather than guessing or blending details from unrelated arcs.',
      '- Document canon anchor points, character profiles, and intentional AU or canon-divergence changes cleanly in `references/story-bible.md`.',
    ].join('\n'),
  },
  {
    id: 'arisium_markdown_contract',
    title: 'Arisium Clean Markdown Contract',
    category: 'formatting',
    defaultEnabled: true,
    summary:
      'Write chapters to chapters/chapter-NN.md with clean CommonMark emphasis, blank-line paragraphs, and zero 4-space indents.',
    body: [
      '- Save every authored chapter inside `chapters/` using zero-padded sequential filenames: `chapters/chapter-01.md`, `chapters/chapter-02.md`, and so on (with optional `chapters/prologue.md` and `chapters/epilogue.md`).',
      '- Start each chapter file with a single H1 heading in the form `# Chapter N: Title`.',
      '- Separate paragraphs with a single blank line and use ZERO leading spaces or tabs at the start of any paragraph (never indent paragraphs by 4 spaces, which CommonMark treats as code blocks).',
      '- Keep inline emphasis strictly flanking text with proper surrounding spaces: `*italic*` and `**bold**` with no internal leading or trailing spaces inside delimiters.',
      '- Use `---` on its own blank-line-separated line for scene breaks.',
      '- Write clean UTF-8 punctuation directly with zero HTML entity escapes (such as `&ldquo;`, `&mdash;`, or `&nbsp;`) and zero raw HTML wrapper tags.',
      '- Keep all non-chapter workspace documents (`AGENTS.md`, `brief.md`, `fic-manifest.json`, `.cursor/rules/`, `docs/`, `outline/`, `references/`) outside `chapters/`.',
    ].join('\n'),
  },
  {
    id: 'grounded_prose',
    title: 'Grounded Prose & Controlled Description',
    category: 'style',
    defaultEnabled: true,
    summary:
      'Cinematic, sensory-grounded narration with varied sentence rhythm and zero purple prose or lecture-y exposition.',
    body: [
      '- Write cinematic, human, sensory-grounded prose anchored in concrete physical detail rather than abstract summary.',
      '- Vary sentence length and paragraph rhythm intentionally: tight, sharp beats for tension and action; unhurried, reflective phrasing for quiet scenes.',
      '- Deliver rich description in controlled bursts, then return cleanly to direct narration.',
      '- Avoid repetitive sentence openings, purple prose, or robotic, lecture-y narration.',
    ].join('\n'),
  },
  {
    id: 'natural_dialogue',
    title: 'Natural Dialogue',
    category: 'style',
    defaultEnabled: true,
    summary:
      'Use contractions, interruptions, subtext, and unfinished lines; keep exposition out of spoken dialogue.',
    body: [
      '- Write speech that sounds human and specific to each character: use contractions, interruptions, pauses, subtext, and unfinished sentences.',
      '- Never use dialogue as an expository info-dump explaining lore or mechanics the speakers already know.',
      '- Show gear, abilities, and world systems through action and consequence rather than verbal lectures.',
    ].join('\n'),
  },
  {
    id: 'repetition_control',
    title: 'Repetition Control',
    category: 'quality',
    defaultEnabled: true,
    summary:
      'Never recycle signature metaphors, similes, or distinctive phrasing across chapters; audit prior chapters after drafting.',
    body: [
      '- Reserve striking images, similes, metaphors, and distinctive sentence constructions for a single moment.',
      '- Avoid repeating the same verbs, adjectives, or body-language tics within a paragraph or across adjacent scenes.',
      '- After drafting each chapter, check it against previous chapters and `references/continuity-ledger.md` for recycled phrasing and tighten repeats before finalizing.',
    ].join('\n'),
  },
  {
    id: 'narrative_continuity',
    title: 'Narrative Continuity Check',
    category: 'quality',
    defaultEnabled: true,
    summary:
      'Verify emotional state, injuries, promises, time of day, locations, and relationship state before each chapter.',
    body: [
      '- Before writing a new chapter, review prior chapters, `references/story-bible.md`, and `references/continuity-ledger.md` to verify:',
      '  - Emotional continuity and unresolved tensions',
      '  - Injuries, fatigue, and physical state',
      '  - Promises, debts, and information each character actually knows',
      '  - Time of day, weather, and environmental consistency',
      '  - Exact locations, inventory, and relationship progression',
      '  - Consequences of prior chapter outcomes',
    ].join('\n'),
  },
  {
    id: 'avoid_tropes_crutches',
    title: 'Avoid Tropes & Plot Crutches',
    category: 'quality',
    defaultEnabled: true,
    summary:
      'No deus ex machina, unforeshadowed power-ups, unjustified OOC turns, meta humor, anachronistic slang, or moralizing.',
    body: [
      '- Do not rely on deus ex machina rescues or sudden power-ups without prior setup and foreshadowing.',
      '- Keep canon characters faithful to their established psychology unless the story earns a shift on the page.',
      '- Avoid fourth-wall breaks, meta humor, modern internet slang in non-modern settings, and authorial moralizing.',
      '- Never pad chapters with filler loops or repeated internal monologues.',
    ].join('\n'),
  },
  {
    id: 'subtle_romance',
    title: 'Earned, Subtle Romance',
    category: 'content',
    defaultEnabled: false,
    summary:
      'Keep romance organic and atmospheric through small gestures and shared trust without overtaking the core plot.',
    body: [
      '- Build romantic bonds organically through earned trust, quiet competence, and small physical or verbal gestures rather than melodramatic declarations.',
      '- Keep romance grounded and atmospheric with zero cheesy fanservice.',
      '- Let the relationship deepen alongside the main plot without hijacking stakes or character agency.',
    ].join('\n'),
  },
  {
    id: 'full_chapter_commitment',
    title: 'Full-Chapter Commitment',
    category: 'workflow',
    defaultEnabled: true,
    summary:
      'Draft complete chapters meeting the word-count floor without summarizing, truncating, or pausing mid-chapter.',
    body: [
      '- Always write the complete chapter meeting or exceeding the target minimum word count.',
      '- Never summarize late scenes, skip transitions with placeholder brackets, or truncate endings to save output length.',
      '- Do not stop mid-chapter to ask for permission or outline approval; commit fully to the scene and finish cleanly.',
    ].join('\n'),
  },
  {
    id: 'mature_content_guardrails',
    title: 'Mature Content & Consent Guardrails',
    category: 'content',
    defaultEnabled: false,
    summary:
      'Permit explicit scenes and coarse language strictly for consenting adults when serving character and plot, with front content warnings for heavy themes.',
    body: [
      '- Mature or explicit scenes and coarse language are permitted strictly between consenting adults when they serve character depth or plot momentum.',
      '- Strictly prohibited: minors in sexual situations or gratuitous objectification.',
      '- Open a chapter with a concise content warning line at the top ONLY when heavy themes or distressing material appear in that chapter.',
    ].join('\n'),
  },
] as const;

export function getDefaultEnabledRuleIds(): string[] {
  return FIC_RULE_PRESETS.filter((preset) => preset.defaultEnabled).map(
    (preset) => preset.id,
  );
}

export function getPresetById(id: string): FicRulePreset | undefined {
  return FIC_RULE_PRESETS.find((preset) => preset.id === id);
}
