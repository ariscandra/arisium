import { cleanPlainText } from '@/lib/text/clean-markdown';

export type DefineLookupMode = 'auto' | 'context';

export interface DefineLookupResult {
  term: string;
  phonetic: string | null;
  partOfSpeech: string | null;
  definition: string;
  secondaryDefinition: string | null;
  source: 'dictionary' | 'context';
}

const EDGE_PUNCT_RE =
  /^[\s"'`\u201C\u201D\u2018\u2019()[\]{}<>,.;:!?*_\u2014\u2013-]+|[\s"'`\u201C\u201D\u2018\u2019()[\]{}<>,.;:!?*_\u2014\u2013-]+$/g;

const SINGLE_ENGLISH_WORD_RE = /^[a-zA-Z][a-zA-Z'-]{0,40}$/;

export function normalizeLookupTerm(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  const stripped = collapsed.replace(EDGE_PUNCT_RE, '').trim();
  return stripped;
}

export function isSingleDictionaryWord(term: string): boolean {
  if (!SINGLE_ENGLISH_WORD_RE.test(term)) return false;
  const letterCount = (term.match(/[a-zA-Z]/g) ?? []).length;
  return letterCount >= 2;
}

export function shouldAutoDefineSelection(rawSelection: string): boolean {
  if (/[\r\n]/.test(rawSelection)) return false;
  const term = normalizeLookupTerm(rawSelection);
  if (term.length < 2 || term.length > 80) return false;
  if (!/[\p{L}]/u.test(term)) return false;
  const words = term.split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 6;
}

export function canManualDefineSelection(rawSelection: string): boolean {
  const term = normalizeLookupTerm(rawSelection);
  if (term.length < 2 || term.length > 240) return false;
  return /[\p{L}]/u.test(term);
}

export function extractSelectionContext(
  blockText: string,
  selectedText: string,
  maxChars = 280,
): string {
  const cleanBlock = blockText.replace(/\s+/g, ' ').trim();
  if (!cleanBlock) return '';
  if (cleanBlock.length <= maxChars) return cleanBlock;

  const cleanNeedle = selectedText.replace(/\s+/g, ' ').trim();
  let matchIdx = cleanNeedle ? cleanBlock.indexOf(cleanNeedle) : -1;
  if (matchIdx === -1 && cleanNeedle) {
    matchIdx = cleanBlock.toLowerCase().indexOf(cleanNeedle.toLowerCase());
  }

  if (matchIdx === -1) {
    return cleanBlock.slice(0, maxChars).trim();
  }

  const halfWindow = Math.floor((maxChars - cleanNeedle.length) / 2);
  let start = Math.max(0, matchIdx - Math.max(40, halfWindow));
  let end = Math.min(cleanBlock.length, start + maxChars);

  if (end === cleanBlock.length) {
    start = Math.max(0, end - maxChars);
  }

  if (start > 0) {
    const nextSpace = cleanBlock.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < matchIdx) {
      start = nextSpace + 1;
    }
  }

  if (end < cleanBlock.length) {
    const prevSpace = cleanBlock.lastIndexOf(' ', end);
    if (prevSpace > matchIdx + cleanNeedle.length) {
      end = prevSpace;
    }
  }

  return cleanBlock.slice(start, end).trim();
}

export function buildDefineCacheKey(
  term: string,
  mode: DefineLookupMode,
  context: string,
): string {
  const normalized = normalizeLookupTerm(term).toLowerCase();
  if (mode === 'auto' && isSingleDictionaryWord(normalized)) {
    return `dict:${normalized}`;
  }
  const ctxKey = context.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 100);
  return `${mode}:${normalized}:${ctxKey}`;
}

export function escapeXmlTagContent(value: string): string {
  return value.replace(/<\//g, '<\\/');
}

function clampString(value: string | null | undefined, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = cleanPlainText(value).replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}...`;
}

export function parseFreeDictionaryPayload(
  raw: unknown,
  fallbackTerm: string,
): DefineLookupResult | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;

  let headword = cleanPlainText(fallbackTerm);
  let phonetic: string | null = null;
  let primaryPos: string | null = null;
  let primaryDef: string | null = null;
  let secondaryDef: string | null = null;

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;

    if (typeof entry.word === 'string' && entry.word.trim() && headword === cleanPlainText(fallbackTerm)) {
      headword = cleanPlainText(entry.word.trim());
    }

    if (!phonetic) {
      const direct = clampString(entry.phonetic as string | undefined, 48);
      if (direct) {
        phonetic = direct;
      } else if (Array.isArray(entry.phonetics)) {
        for (const p of entry.phonetics) {
          if (!p || typeof p !== 'object') continue;
          const candidate = clampString(
            (p as Record<string, unknown>).text as string | undefined,
            48,
          );
          if (candidate) {
            phonetic = candidate;
            break;
          }
        }
      }
    }

    if (!Array.isArray(entry.meanings)) continue;
    for (const m of entry.meanings) {
      if (!m || typeof m !== 'object') continue;
      const meaning = m as Record<string, unknown>;
      const pos = clampString(meaning.partOfSpeech as string | undefined, 28);
      if (!Array.isArray(meaning.definitions)) continue;

      for (const d of meaning.definitions) {
        if (!d || typeof d !== 'object') continue;
        const defText = clampString(
          (d as Record<string, unknown>).definition as string | undefined,
          240,
        );
        if (!defText) continue;

        if (!primaryDef) {
          primaryPos = pos;
          primaryDef = defText;
        } else if (
          !secondaryDef &&
          defText.toLowerCase() !== primaryDef.toLowerCase() &&
          defText.length <= 150
        ) {
          secondaryDef = pos && pos !== primaryPos ? `(${pos}) ${defText}` : defText;
          break;
        }
      }
      if (primaryDef && secondaryDef) break;
    }
    if (primaryDef && secondaryDef) break;
  }

  if (!primaryDef) return null;

  return {
    term: headword || fallbackTerm,
    phonetic,
    partOfSpeech: primaryPos,
    definition: primaryDef,
    secondaryDefinition: secondaryDef,
    source: 'dictionary',
  };
}

export function parseAiDefinePayload(
  rawText: string,
  fallbackTerm: string,
): DefineLookupResult | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const jsonStart = unwrapped.indexOf('{');
  const jsonEnd = unwrapped.lastIndexOf('}');
  if (jsonStart !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(unwrapped.slice(jsonStart, jsonEnd + 1)) as Record<
        string,
        unknown
      >;
      const definition = clampString(
        typeof parsed.definition === 'string' ? parsed.definition : null,
        320,
      );
      if (definition) {
        return {
          term:
            clampString(typeof parsed.term === 'string' ? parsed.term : null, 80) ??
            fallbackTerm,
          phonetic: clampString(
            typeof parsed.phonetic === 'string' ? parsed.phonetic : null,
            48,
          ),
          partOfSpeech: clampString(
            typeof parsed.partOfSpeech === 'string' ? parsed.partOfSpeech : null,
            32,
          ),
          definition,
          secondaryDefinition: clampString(
            typeof parsed.secondaryDefinition === 'string'
              ? parsed.secondaryDefinition
              : null,
            180,
          ),
          source: 'context',
        };
      }
    } catch {
      // Fall through to plain-text recovery below.
    }
  }

  const fallbackDef = clampString(unwrapped, 300);
  if (!fallbackDef) return null;
  return {
    term: fallbackTerm,
    phonetic: null,
    partOfSpeech: null,
    definition: fallbackDef,
    secondaryDefinition: null,
    source: 'context',
  };
}
