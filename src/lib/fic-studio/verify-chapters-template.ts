export function buildVerifyChaptersScript(
  defaultMinWords: number,
  defaultActSize = 4,
): string {
  const safeMinWords = Math.max(300, Math.round(defaultMinWords));
  const safeActSize = Math.max(1, Math.round(defaultActSize));

  return `#!/usr/bin/env node
/**
 * Deterministic Chapter Verifier for Arisium Fic Projects (0 LLM tokens).
 *
 * Usage:
 *   node tools/verify-chapters.mjs                        # Verify all chapters in chapters/
 *   node tools/verify-chapters.mjs chapters/chapter-01.md # Verify specific chapter(s)
 *   node tools/verify-chapters.mjs --act 1                # Verify Act 1 chapter window
 *   node tools/verify-chapters.mjs --final                # Full manuscript + manifest + cross-act sweeps
 *   node tools/verify-chapters.mjs --allow-empty          # Smoke check in Pass 1 before chapters exist
 *
 * Options:
 *   --act <N>            Scope verification and Act-capped phrase counters to Act N
 *   --act-size <N>       Chapters per Act (default: ${safeActSize})
 *   --min-words <N>      Minimum body words per chapter (default: ${safeMinWords})
 *   --final              Run fic-manifest.json validation and cross-act sweeps
 *   --strict-warnings    Exit non-zero if any style-crutch warnings are emitted
 *   --allow-empty        Allow zero chapter files (for Pass 1 pre-authoring checks)
 */

import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_MIN_WORDS = ${safeMinWords};
const DEFAULT_ACT_SIZE = ${safeActSize};
const DOUBLE_WORD_ALLOWLIST = new Set(['had', 'that']);
const ALIVE_VERB_PATTERN =
  '(?:said|asked|replied|whispered|shouted|murmured|answered|walked|stepped|turned|smiled|nodded|laughed|ran|grabbed|stood|sat|looked|stared|breathed|exhaled|reached|spoke|called)';
const MEMORY_CONTEXT_RE =
  /\\b(?:remembered|remembering|memory|memories|ghost|dream|dreamed|dreamt|nightmare|used to|once|before he died|before she died|before they died|flashback|grave|corpse|body)\\b/i;

function parseArgs(argv) {
  const opts = {
    targets: [],
    act: null,
    actSize: DEFAULT_ACT_SIZE,
    minWords: DEFAULT_MIN_WORDS,
    final: false,
    strictWarnings: false,
    allowEmpty: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--final') {
      opts.final = true;
    } else if (arg === '--strict-warnings') {
      opts.strictWarnings = true;
    } else if (arg === '--allow-empty') {
      opts.allowEmpty = true;
    } else if (arg === '--act' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 1) opts.act = parsed;
      i += 1;
    } else if (arg === '--act-size' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 1) opts.actSize = parsed;
      i += 1;
    } else if (arg === '--min-words' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 1) opts.minWords = parsed;
      i += 1;
    } else if (!arg.startsWith('--')) {
      opts.targets.push(arg);
    }
  }
  return opts;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
}

function isPlaceholderCell(value) {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (/^[-:]+$/.test(trimmed)) return true;
  if (/^(?:\\(|<|none\\b|n\\/a\\b|tbd\\b|example\\b|placeholder\\b)/i.test(trimmed)) {
    return true;
  }
  return false;
}

function parseTableRows(sectionText) {
  const rows = [];
  for (const rawLine of sectionText.split('\\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = trimmed
      .replace(/^\\|/, '')
      .replace(/\\|$/, '')
      .split('|')
      .map((cell) => cell.trim());
    if (cells.length < 2) continue;
    if (cells.every((cell) => /^[-:]+$/.test(cell))) continue;
    rows.push(cells);
  }
  // Drop header row if present.
  return rows.length > 0 ? rows.slice(1) : [];
}

function parseBulletItems(sectionText) {
  const items = [];
  for (const rawLine of sectionText.split('\\n')) {
    const match = rawLine.match(/^\\s*[-*]\\s+(.+)$/);
    if (!match) continue;
    const value = match[1].trim().replace(/^\`|\`$/g, '').trim();
    if (!isPlaceholderCell(value)) {
      items.push(value);
    }
  }
  return items;
}

function extractSection(markdown, headingRe) {
  const lines = markdown.split('\\n');
  let startIdx = -1;
  let headingLevel = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^(#{2,4})\\s+(.+)$/);
    if (!m) continue;
    if (headingRe.test(m[2].trim())) {
      startIdx = i + 1;
      headingLevel = m[1].length;
      break;
    }
  }
  if (startIdx === -1) return '';

  const collected = [];
  for (let i = startIdx; i < lines.length; i += 1) {
    const m = lines[i].match(/^(#{1,4})\\s+/);
    if (m && m[1].length <= headingLevel) break;
    collected.push(lines[i]);
  }
  return collected.join('\\n');
}

function parseLedgerRules(rootDir) {
  const ledgerPath = path.join(rootDir, 'references', 'continuity-ledger.md');
  const rules = {
    terminology: [],
    bannedPhrases: [],
    actCappedPhrases: [],
    spentMotifs: [],
    casualties: [],
    injuryGuards: [],
    forbiddenLeaks: [],
    ledgerFound: false,
  };

  if (!fs.existsSync(ledgerPath)) return rules;
  rules.ledgerFound = true;
  const text = fs.readFileSync(ledgerPath, 'utf8').replace(/\\r\\n?/g, '\\n');

  // Locked terminology & spelling
  const termSec = extractSection(text, /^Locked Terminology/i);
  for (const row of parseTableRows(termSec)) {
    const [forbidden, canonical] = row;
    if (!forbidden || !canonical || isPlaceholderCell(forbidden)) continue;
    rules.terminology.push({
      forbidden: forbidden.replace(/^\`|\`$/g, '').trim(),
      canonical: canonical.replace(/^\`|\`$/g, '').trim(),
    });
  }

  // Banned phrases
  const bannedSec = extractSection(text, /^Banned Phrases/i);
  rules.bannedPhrases = parseBulletItems(bannedSec);

  // Act-capped phrases
  const cappedSec = extractSection(text, /^Act-Capped Phrases/i);
  for (const row of parseTableRows(cappedSec)) {
    const [phrase, maxRaw] = row;
    const maxCount = Number.parseInt(maxRaw ?? '', 10);
    if (!phrase || isPlaceholderCell(phrase) || !Number.isFinite(maxCount) || maxCount < 0) {
      continue;
    }
    rules.actCappedPhrases.push({
      phrase: phrase.replace(/^\`|\`$/g, '').trim(),
      maxPerAct: maxCount,
    });
  }

  // Spent-motif watchlist
  const motifSec = extractSection(text, /^Spent-Motif Watchlist/i);
  for (const row of parseTableRows(motifSec)) {
    const [motif, chRaw] = row;
    const chMatch = (chRaw ?? '').match(/\\d+/);
    const spentChapter = chMatch ? Number.parseInt(chMatch[0], 10) : NaN;
    if (!motif || isPlaceholderCell(motif) || !Number.isFinite(spentChapter)) {
      continue;
    }
    rules.spentMotifs.push({
      motif: motif.replace(/^\`|\`$/g, '').trim(),
      spentChapter,
    });
  }

  // Permanent casualties
  const casualtySec = extractSection(text, /^(?:\\d+\\.\\s*)?Permanent Casualties/i);
  for (const row of parseTableRows(casualtySec)) {
    const [entity, chRaw, guard] = row;
    const chMatch = (chRaw ?? '').match(/\\d+/);
    const chapter = chMatch ? Number.parseInt(chMatch[0], 10) : NaN;
    if (!entity || isPlaceholderCell(entity) || !Number.isFinite(chapter)) continue;
    rules.casualties.push({
      entity: entity.trim(),
      chapter,
      guard: (guard ?? '').trim(),
    });
  }

  // Injury & physical symmetry guards
  const injurySec = extractSection(text, /^Injury\\s*&\\s*Physical Symmetry/i);
  for (const row of parseTableRows(injurySec)) {
    const [character, chRaw, forbiddenCue] = row;
    const chMatch = (chRaw ?? '').match(/\\d+/);
    const chapter = chMatch ? Number.parseInt(chMatch[0], 10) : NaN;
    if (
      !character ||
      !forbiddenCue ||
      isPlaceholderCell(character) ||
      isPlaceholderCell(forbiddenCue) ||
      !Number.isFinite(chapter)
    ) {
      continue;
    }
    rules.injuryGuards.push({
      character: character.trim(),
      chapter,
      forbiddenCue: forbiddenCue.replace(/^\`|\`$/g, '').trim(),
    });
  }

  // Forbidden retcon / trope leaks
  const leakSec = extractSection(text, /^Forbidden Retcon/i);
  rules.forbiddenLeaks = parseBulletItems(leakSec);

  return rules;
}

function classifyChapterFilename(name) {
  if (name === 'prologue.md') {
    return { kind: 'prologue', number: 0 };
  }
  if (name === 'epilogue.md') {
    return { kind: 'epilogue', number: Number.MAX_SAFE_INTEGER };
  }
  const match = name.match(/^chapter-(\\d{2,})\\.md$/);
  if (match) {
    const num = Number.parseInt(match[1], 10);
    if (num >= 1) return { kind: 'chapter', number: num };
  }
  return null;
}

function countBodyWords(text) {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\\s+/).filter(Boolean).length;
}

function isContentWarningLine(trimmed) {
  return /^(?:>\\s*)?(?:\\*{1,2})?Content [Ww]arning(?:\\*{1,2})?:/i.test(trimmed);
}

function checkEmphasisLine(line, relPath, lineNum, errors) {
  if (/\\\\\\*/.test(line)) {
    errors.push(\`\${relPath}:\${lineNum} Escaped asterisk \\\\* detected\`);
    return;
  }

  const stack = [];
  const tokenRe = /\\*+/g;
  let match;
  while ((match = tokenRe.exec(line)) !== null) {
    const run = match[0];
    const len = run.length;
    const pos = match.index;
    const prevChar = pos > 0 ? line[pos - 1] : '';
    const nextChar = pos + len < line.length ? line[pos + len] : '';

    if (len > 3) {
      errors.push(\`\${relPath}:\${lineNum} Malformed asterisk run "\${run}"\`);
      return;
    }

    const top = stack.length > 0 ? stack[stack.length - 1] : null;
    if (top !== null && top === len) {
      // Closing delimiter
      if (prevChar === ' ' || prevChar === '\\t') {
        errors.push(\`\${relPath}:\${lineNum} Trailing space inside emphasis delimiter\`);
      }
      if (/[A-Za-z0-9]/.test(nextChar) && /["'\\u201D\\u2019!?,.;:]/.test(prevChar)) {
        errors.push(\`\${relPath}:\${lineNum} Fused closing emphasis delimiter before word\`);
      }
      stack.pop();
    } else {
      // Opening delimiter
      if (nextChar === '' || nextChar === ' ' || nextChar === '\\t') {
        errors.push(\`\${relPath}:\${lineNum} Leading space or dangling emphasis delimiter\`);
      }
      if (/[A-Za-z0-9]/.test(prevChar) && /["'\\u201C\\u2018]/.test(nextChar)) {
        errors.push(\`\${relPath}:\${lineNum} Fused opening emphasis delimiter after word\`);
      }
      stack.push(len);
    }
  }

  if (stack.length > 0) {
    errors.push(\`\${relPath}:\${lineNum} Unbalanced emphasis delimiters (* or **)\`);
  }
}

function checkQuotesOnLine(line, nextProseLine, relPath, lineNum, errors) {
  const straightCount = (line.match(/"/g) ?? []).length;
  const nextStartsQuote =
    typeof nextProseLine === 'string' && /^["\\u201C]/.test(nextProseLine.trim());

  if (straightCount % 2 !== 0 && !nextStartsQuote) {
    errors.push(\`\${relPath}:\${lineNum} Uneven straight double quotation marks\`);
  }

  let curlyDepth = 0;
  for (const ch of line) {
    if (ch === '\\u201C') {
      curlyDepth += 1;
      if (curlyDepth > 1) {
        errors.push(\`\${relPath}:\${lineNum} Nested unclosed opening curly quotation mark\`);
        break;
      }
    } else if (ch === '\\u201D') {
      if (curlyDepth === 0) {
        errors.push(\`\${relPath}:\${lineNum} Unexpected closing curly quotation mark\`);
        break;
      }
      curlyDepth -= 1;
    }
  }
  if (curlyDepth === 1 && !nextStartsQuote) {
    errors.push(\`\${relPath}:\${lineNum} Unclosed curly quotation mark\`);
  }
}

function checkStyleCrutches(proseEntries, relPath, warnings) {
  let negParallelHits = 0;
  const negParallelRe =
    /\\b(?:it\\s+wasn['\\u2019]t\\s+[^.!?\\n]{1,60},\\s*it\\s+was|not\\s+[^.!?\\n]{1,40},\\s*but\\s+[^.!?\\n]{1,40}|didn['\\u2019]t\\s+just\\s+[^.!?\\n]{1,50},\\s*(?:it|he|she|they)\\s+)/gi;

  for (const { line, lineNum } of proseEntries) {
    const matches = line.match(negParallelRe);
    if (matches) negParallelHits += matches.length;

    const sentences = line
      .split(/(?<=[.!?]["'\\u201D\\u2019]?)\\s+/)
      .map((s) => s.replace(/^["'\\u201C\\u2018*]+/, '').trim())
      .filter(Boolean);

    if (sentences.length >= 3) {
      let streakWord = '';
      let streakCount = 0;
      for (const sentence of sentences) {
        const wordMatch = sentence.match(/^([A-Za-z]+)/);
        const opener = wordMatch ? wordMatch[1].toLowerCase() : '';
        if (opener && opener === streakWord) {
          streakCount += 1;
          if (streakCount === 3) {
            warnings.push(
              \`\${relPath}:\${lineNum} Style crutch: 3+ consecutive sentences start with "\${wordMatch[1]}"\`,
            );
          }
        } else {
          streakWord = opener;
          streakCount = opener ? 1 : 0;
        }
      }
    }
  }

  if (negParallelHits > 3) {
    warnings.push(
      \`\${relPath}: Style crutch: \${negParallelHits} negative-parallelism constructions (threshold: 3)\`,
    );
  }
}

function validateManifest(rootDir, errors, warnings) {
  const manifestPath = path.join(rootDir, 'fic-manifest.json');
  if (!fs.existsSync(manifestPath)) {
    errors.push('fic-manifest.json: Missing required project manifest');
    return { chaptersDir: 'chapters' };
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    errors.push(\`fic-manifest.json: Invalid JSON (\${err.message})\`);
    return { chaptersDir: 'chapters' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    errors.push('fic-manifest.json: Root value must be a JSON object');
    return { chaptersDir: 'chapters' };
  }

  if (parsed.schema !== 'arisium-fic-project/v1') {
    errors.push(\`fic-manifest.json: schema must be "arisium-fic-project/v1" (got \${JSON.stringify(parsed.schema)})\`);
  }
  if (typeof parsed.projectId !== 'string' || parsed.projectId.trim().length < 4) {
    errors.push('fic-manifest.json: projectId must be a non-empty string');
  }
  if (typeof parsed.slug !== 'string' || parsed.slug.trim().length === 0) {
    errors.push('fic-manifest.json: slug must be a non-empty string');
  }
  if (typeof parsed.title !== 'string' || parsed.title.trim().length === 0) {
    errors.push('fic-manifest.json: title must be a non-empty string');
  }
  if (typeof parsed.chaptersDir !== 'string' || parsed.chaptersDir.trim().length === 0) {
    errors.push('fic-manifest.json: chaptersDir must be a non-empty string');
  }
  if (parsed.spoilerPolicy !== 'strict_surprise' && parsed.spoilerPolicy !== 'high_level_only') {
    errors.push(\`fic-manifest.json: invalid spoilerPolicy \${JSON.stringify(parsed.spoilerPolicy)}\`);
  }
  if (typeof parsed.createdAt !== 'string' || Number.isNaN(Date.parse(parsed.createdAt))) {
    errors.push('fic-manifest.json: createdAt must be a valid ISO timestamp');
  }

  if (parsed.summary === null || typeof parsed.summary !== 'string' || parsed.summary.trim().length < 10) {
    errors.push('fic-manifest.json: summary must be populated with a spoiler-free 1 to 3 sentence blurb before final import');
  } else if (
    /\\b(?:plot twist|dies in chapter|killed in chapter|betrays\\s+\\w+\\s+in chapter|ending reveals|final chapter reveals)\\b/i.test(
      parsed.summary,
    )
  ) {
    errors.push('fic-manifest.json: summary contains explicit spoiler language');
  } else if (parsed.summary.trim().length > 600) {
    warnings.push('fic-manifest.json: summary exceeds 600 characters; keep blurbs concise and spoiler-free');
  }

  const chaptersDir =
    typeof parsed.chaptersDir === 'string' && parsed.chaptersDir.trim().length > 0
      ? parsed.chaptersDir.trim()
      : 'chapters';
  return { chaptersDir };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const rootDir = process.cwd();
  const errors = [];
  const warnings = [];

  let chaptersDirRel = 'chapters';
  const manifestPath = path.join(rootDir, 'fic-manifest.json');
  if (opts.final) {
    chaptersDirRel = validateManifest(rootDir, errors, warnings).chaptersDir;
  } else if (fs.existsSync(manifestPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (typeof m?.chaptersDir === 'string' && m.chaptersDir.trim()) {
        chaptersDirRel = m.chaptersDir.trim();
      }
    } catch {
      errors.push('fic-manifest.json: Invalid JSON syntax');
    }
  }

  const chaptersDirAbs = path.join(rootDir, chaptersDirRel);
  if (!fs.existsSync(chaptersDirAbs) || !fs.statSync(chaptersDirAbs).isDirectory()) {
    errors.push(\`\${chaptersDirRel}/: Chapters directory does not exist\`);
    reportAndExit(errors, warnings, opts, 0);
    return;
  }

  // 1. Directory purity check
  const dirEntries = fs.readdirSync(chaptersDirAbs, { withFileTypes: true });
  const allChapters = [];
  for (const entry of dirEntries) {
    if (entry.isDirectory()) {
      errors.push(\`\${chaptersDirRel}/\${entry.name}/: Subdirectories are forbidden inside \${chaptersDirRel}/\`);
      continue;
    }
    if (entry.name === '.gitkeep') continue;
    const classified = classifyChapterFilename(entry.name);
    if (!classified) {
      errors.push(
        \`\${chaptersDirRel}/\${entry.name}: Non-chapter or improperly named file inside \${chaptersDirRel}/ (allowed: prologue.md, chapter-NN.md, epilogue.md, .gitkeep)\`,
      );
      continue;
    }
    allChapters.push({
      name: entry.name,
      relPath: \`\${chaptersDirRel}/\${entry.name}\`,
      absPath: path.join(chaptersDirAbs, entry.name),
      kind: classified.kind,
      number: classified.number,
      act: classified.kind === 'chapter' ? Math.ceil(classified.number / opts.actSize) : 1,
    });
  }

  allChapters.sort((a, b) => a.number - b.number);
  const numbered = allChapters.filter((ch) => ch.kind === 'chapter');
  for (let i = 0; i < numbered.length; i += 1) {
    const expected = i + 1;
    if (numbered[i].number !== expected) {
      errors.push(
        \`\${chaptersDirRel}/: Chapter numbering gap or mismatch (expected chapter-\${String(expected).padStart(2, '0')}.md before \${numbered[i].name})\`,
      );
      break;
    }
  }

  if (allChapters.length === 0) {
    if (!opts.allowEmpty) {
      errors.push(\`\${chaptersDirRel}/: No chapter files found (pass --allow-empty during Pass 1 pre-authoring)\`);
    }
    reportAndExit(errors, warnings, opts, 0);
    return;
  }

  // Resolve target subset
  let chaptersToCheck = allChapters;
  if (opts.targets.length > 0) {
    const wantedAbs = new Set(opts.targets.map((t) => path.resolve(rootDir, t)));
    chaptersToCheck = allChapters.filter((ch) => wantedAbs.has(ch.absPath));
    for (const target of opts.targets) {
      const resolved = path.resolve(rootDir, target);
      if (!allChapters.some((ch) => ch.absPath === resolved)) {
        errors.push(\`\${target}: Target file is missing or outside \${chaptersDirRel}/\`);
      }
    }
  } else if (opts.act !== null) {
    chaptersToCheck = allChapters.filter((ch) => ch.act === opts.act);
    if (chaptersToCheck.length === 0) {
      errors.push(\`No chapters found for Act \${opts.act} (act-size=\${opts.actSize})\`);
    }
  }

  const ledger = parseLedgerRules(rootDir);
  if (!ledger.ledgerFound) {
    warnings.push('references/continuity-ledger.md: File not found; skipping ledger-driven checks');
  }

  const actPhraseCounts = new Map();
  const chapterSummaries = [];

  for (const chapter of chaptersToCheck) {
    const raw = fs.readFileSync(chapter.absPath, 'utf8').replace(/\\r\\n?/g, '\\n');
    const lines = raw.split('\\n');

    // Trim trailing empty lines only for footer lookup
    let firstNonBlankIdx = lines.findIndex((l) => l.trim().length > 0);
    let lastNonBlankIdx = -1;
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (lines[i].trim().length > 0) {
        lastNonBlankIdx = i;
        break;
      }
    }

    if (firstNonBlankIdx === -1) {
      errors.push(\`\${chapter.relPath}:1 Chapter file is empty\`);
      continue;
    }

    // Leading H1 check
    const firstLine = lines[firstNonBlankIdx].trim();
    if (chapter.kind === 'chapter') {
      const h1Match = firstLine.match(/^# Chapter (\\d+):\\s+.+/);
      if (!h1Match) {
        errors.push(\`\${chapter.relPath}:\${firstNonBlankIdx + 1} First non-blank line must be "# Chapter \${chapter.number}: Title"\`);
      } else if (Number.parseInt(h1Match[1], 10) !== chapter.number) {
        errors.push(
          \`\${chapter.relPath}:\${firstNonBlankIdx + 1} H1 chapter number (\${h1Match[1]}) does not match filename (\${chapter.number})\`,
        );
      }
    } else if (chapter.kind === 'prologue' && !/^# Prologue(?::\\s+.+)?$/.test(firstLine)) {
      errors.push(\`\${chapter.relPath}:\${firstNonBlankIdx + 1} Prologue must open with "# Prologue" or "# Prologue: Title"\`);
    } else if (chapter.kind === 'epilogue' && !/^# Epilogue(?::\\s+.+)?$/.test(firstLine)) {
      errors.push(\`\${chapter.relPath}:\${firstNonBlankIdx + 1} Epilogue must open with "# Epilogue" or "# Epilogue: Title"\`);
    }

    // Trailing Word count footer
    const lastLine = lines[lastNonBlankIdx].trim();
    const wcMatch = lastLine.match(/^Word count:\\s*([0-9][0-9,]*)\\s*$/);
    let reportedWords = null;
    if (!wcMatch) {
      errors.push(\`\${chapter.relPath}:\${lastNonBlankIdx + 1} Missing trailing "Word count: N,NNN" footer\`);
    } else {
      reportedWords = Number.parseInt(wcMatch[1].replace(/,/g, ''), 10);
    }

    // Line-by-line structural & prose checks
    let inFence = false;
    const proseEntries = [];
    const bodyLines = [];

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const trimmed = line.trim();
      const lineNum = i + 1;

      if (/^(?:\`\`\`|~~~)/.test(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;

      // Consecutive non-blank lines check
      if (trimmed.length > 0 && i + 1 < lines.length && lines[i + 1].trim().length > 0) {
        errors.push(
          \`\${chapter.relPath}:\${lineNum + 1} Consecutive non-blank lines (insert a blank line to prevent CommonMark paragraph collapse)\`,
        );
      }

      if (trimmed.length === 0) continue;

      // Zero indented prose lines
      if (/^[ \\t\\u3000]+/.test(line)) {
        errors.push(\`\${chapter.relPath}:\${lineNum} Leading indentation detected; prose paragraphs must start at column 1\`);
      }

      // Single H1 only
      if (i !== firstNonBlankIdx && /^#\\s+/.test(trimmed)) {
        errors.push(\`\${chapter.relPath}:\${lineNum} Duplicate H1 heading found inside chapter\`);
      }

      // Scene breaks
      if (/^(?:\\*\\s*){3,}$/.test(trimmed) || /^(?:_\\s*){3,}$/.test(trimmed)) {
        errors.push(\`\${chapter.relPath}:\${lineNum} Invalid scene break "\${trimmed}"; use blank-line-padded "---"\`);
        continue;
      }
      if (trimmed === '---') {
        const prevBlank = i > 0 && lines[i - 1].trim().length === 0;
        const nextBlank = i + 1 < lines.length && lines[i + 1].trim().length === 0;
        if (!prevBlank || !nextBlank) {
          errors.push(\`\${chapter.relPath}:\${lineNum} Scene break "---" must have a blank line above and below\`);
        }
        continue;
      }

      // HTML entities & raw HTML tags
      const entityMatch = line.match(/&(?:[a-zA-Z]{2,12}|#\\d{1,6}|#x[0-9a-fA-F]{1,6});/);
      if (entityMatch) {
        errors.push(\`\${chapter.relPath}:\${lineNum} HTML entity "\${entityMatch[0]}" detected; write UTF-8 punctuation directly\`);
      }
      const htmlTagMatch = line.match(
        /<\\/?(?:p|div|span|em|i|b|strong|br|hr|h[1-6]|blockquote|ul|ol|li|a|img|table|tr|td|th|pre|code|sup|sub|u|s|del|ins)\\b[^>]*>/i,
      );
      if (htmlTagMatch) {
        errors.push(\`\${chapter.relPath}:\${lineNum} Raw HTML tag "\${htmlTagMatch[0]}" detected\`);
      }

      if (i === firstNonBlankIdx || (wcMatch && i === lastNonBlankIdx)) continue;
      if (i <= firstNonBlankIdx + 3 && isContentWarningLine(trimmed)) continue;

      bodyLines.push(trimmed);
      proseEntries.push({ line: trimmed, lineNum });

      // Emphasis flanking & balance
      checkEmphasisLine(trimmed, chapter.relPath, lineNum, errors);

      // Doubled consecutive words
      const doubleWordRe = /\\b([A-Za-z]+)\\s+\\1\\b/gi;
      let dw;
      while ((dw = doubleWordRe.exec(trimmed)) !== null) {
        if (!DOUBLE_WORD_ALLOWLIST.has(dw[1].toLowerCase())) {
          errors.push(\`\${chapter.relPath}:\${lineNum} Doubled consecutive word "\${dw[0]}"\`);
        }
      }
    }

    // Uneven quotation marks across prose entries
    for (let p = 0; p < proseEntries.length; p += 1) {
      const nextProse = p + 1 < proseEntries.length ? proseEntries[p + 1].line : null;
      checkQuotesOnLine(
        proseEntries[p].line,
        nextProse,
        chapter.relPath,
        proseEntries[p].lineNum,
        errors,
      );
    }

    // Word-count floor & exact footer parity
    const computedWords = countBodyWords(bodyLines.join(' '));
    if (computedWords < opts.minWords) {
      errors.push(
        \`\${chapter.relPath}: Body word count (\${computedWords.toLocaleString('en-US')}) is below minimum floor (\${opts.minWords.toLocaleString('en-US')})\`,
      );
    }
    if (reportedWords !== null && reportedWords !== computedWords) {
      errors.push(
        \`\${chapter.relPath}:\${lastNonBlankIdx + 1} Word count footer (\${reportedWords.toLocaleString('en-US')}) does not match computed body (\${computedWords.toLocaleString('en-US')})\`,
      );
    }

    // Style-crutch warnings
    checkStyleCrutches(proseEntries, chapter.relPath, warnings);

    // Ledger-driven per-chapter rules
    for (const { line, lineNum } of proseEntries) {
      for (const term of ledger.terminology) {
        const re = new RegExp(\`\\\\b\${escapeRegExp(term.forbidden)}\\\\b\`, 'i');
        if (re.test(line)) {
          errors.push(
            \`\${chapter.relPath}:\${lineNum} Locked terminology violation "\${term.forbidden}" (use "\${term.canonical}")\`,
          );
        }
      }

      for (const phrase of ledger.bannedPhrases) {
        const re = new RegExp(escapeRegExp(phrase), 'i');
        if (re.test(line)) {
          errors.push(\`\${chapter.relPath}:\${lineNum} Banned phrase detected: "\${phrase}"\`);
        }
      }

      for (const motif of ledger.spentMotifs) {
        if (chapter.number > motif.spentChapter) {
          const re = new RegExp(escapeRegExp(motif.motif), 'i');
          if (re.test(line)) {
            errors.push(
              \`\${chapter.relPath}:\${lineNum} Spent motif leak "\${motif.motif}" (spent in Ch \${motif.spentChapter})\`,
            );
          }
        }
      }

      for (const capped of ledger.actCappedPhrases) {
        const re = new RegExp(escapeRegExp(capped.phrase), 'gi');
        const hits = line.match(re);
        if (hits && hits.length > 0) {
          const key = \`act\${chapter.act}::\${capped.phrase.toLowerCase()}\`;
          const prev = actPhraseCounts.get(key) ?? {
            act: chapter.act,
            phrase: capped.phrase,
            maxPerAct: capped.maxPerAct,
            count: 0,
            locations: [],
          };
          prev.count += hits.length;
          prev.locations.push(\`\${chapter.relPath}:\${lineNum}\`);
          actPhraseCounts.set(key, prev);
        }
      }

      // Always evaluate Act-capped phrase windows across existing chapters in the same Act(s).
      // Cross-act casualty, injury symmetry, and forbidden retcon sweeps run both per-chapter and on --final.
      for (const casualty of ledger.casualties) {
        if (chapter.number <= casualty.chapter) continue;
        const nameEsc = escapeRegExp(casualty.entity);
        const aliveRe = new RegExp(
          \`(?:\\\\b\${nameEsc}\\\\b[^.!?\\\\n]{0,24}\\\\b\${ALIVE_VERB_PATTERN}\\\\b|\\\\b\${ALIVE_VERB_PATTERN}\\\\b[^.!?\\\\n]{0,24}\\\\b\${nameEsc}\\\\b)\`,
          'i',
        );
        if (aliveRe.test(line) && !MEMORY_CONTEXT_RE.test(line)) {
          errors.push(
            \`\${chapter.relPath}:\${lineNum} Cross-act casualty guard: "\${casualty.entity}" (deceased Ch \${casualty.chapter}) appears in live action/speech\`,
          );
        }
      }

      for (const guard of ledger.injuryGuards) {
        if (chapter.number <= guard.chapter) continue;
        const cueRe = new RegExp(escapeRegExp(guard.forbiddenCue), 'i');
        if (cueRe.test(line)) {
          errors.push(
            \`\${chapter.relPath}:\${lineNum} Cross-act injury symmetry guard for \${guard.character} (since Ch \${guard.chapter}): "\${guard.forbiddenCue}"\`,
          );
        }
      }

      if (opts.final) {
        for (const leak of ledger.forbiddenLeaks) {
          const leakRe = new RegExp(escapeRegExp(leak), 'i');
          if (leakRe.test(line)) {
            errors.push(\`\${chapter.relPath}:\${lineNum} Cross-act forbidden retcon/trope leak: "\${leak}"\`);
          }
        }
      }
    }

    chapterSummaries.push(\`\${chapter.relPath} (\${computedWords.toLocaleString('en-US')} words)\`);
  }

  // Evaluate Act-capped phrase totals across the full Act window of every checked Act
  if (ledger.actCappedPhrases.length > 0 && opts.targets.length > 0) {
    const checkedActs = new Set(chaptersToCheck.map((ch) => ch.act));
    const checkedPaths = new Set(chaptersToCheck.map((ch) => ch.absPath));
    for (const sibling of allChapters) {
      if (!checkedActs.has(sibling.act) || checkedPaths.has(sibling.absPath)) continue;
      const siblingRaw = fs.readFileSync(sibling.absPath, 'utf8').replace(/\\r\\n?/g, '\\n');
      const siblingLines = siblingRaw.split('\\n');
      for (let i = 0; i < siblingLines.length; i += 1) {
        const trimmed = siblingLines[i].trim();
        if (!trimmed || trimmed.startsWith('# ') || trimmed === '---' || /^Word count:/i.test(trimmed)) {
          continue;
        }
        for (const capped of ledger.actCappedPhrases) {
          const re = new RegExp(escapeRegExp(capped.phrase), 'gi');
          const hits = trimmed.match(re);
          if (hits && hits.length > 0) {
            const key = \`act\${sibling.act}::\${capped.phrase.toLowerCase()}\`;
            const prev = actPhraseCounts.get(key) ?? {
              act: sibling.act,
              phrase: capped.phrase,
              maxPerAct: capped.maxPerAct,
              count: 0,
              locations: [],
            };
            prev.count += hits.length;
            prev.locations.push(\`\${sibling.relPath}:\${i + 1}\`);
            actPhraseCounts.set(key, prev);
          }
        }
      }
    }
  }

  for (const entry of actPhraseCounts.values()) {
    if (entry.count > entry.maxPerAct) {
      errors.push(
        \`Act \${entry.act}: Act-capped phrase "\${entry.phrase}" used \${entry.count} times (max \${entry.maxPerAct}; hits: \${entry.locations.slice(0, 5).join(', ')})\`,
      );
    }
  }

  reportAndExit(errors, warnings, opts, chapterSummaries.length, chapterSummaries);
}

function reportAndExit(errors, warnings, opts, checkedCount, summaries = []) {
  console.log(
    \`verify-chapters (\${opts.final ? 'FINAL' : opts.act ? \`ACT \${opts.act}\` : 'STANDARD'}): checked \${checkedCount} chapter(s), \${errors.length} error(s), \${warnings.length} warning(s)\`,
  );
  if (summaries.length > 0) {
    console.log(\`Chapters: \${summaries.join(', ')}\`);
  }
  if (errors.length > 0) {
    console.log('\\nERRORS:');
    for (const err of errors) console.log(\`  - \${err}\`);
  }
  if (warnings.length > 0) {
    console.log('\\nWARNINGS:');
    for (const warn of warnings) console.log(\`  - \${warn}\`);
  }

  const failed = errors.length > 0 || (opts.strictWarnings && warnings.length > 0);
  console.log(\`\\nVERDICT: \${failed ? 'FAIL' : 'PASS'}\`);
  process.exit(failed ? 1 : 0);
}

main();
`;
}
