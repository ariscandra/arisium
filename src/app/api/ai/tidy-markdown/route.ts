import { createTextStreamResponse, streamText, toTextStream } from 'ai';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isDirectGoogleAiEnabled, resolveAiModel } from '@/lib/ai-model';
import { requireOwnerSession } from '@/lib/auth';

export const runtime = 'nodejs';

const CHUNK_LIMIT = 12_000;

const requestSchema = z.object({
  markdown: z.string().min(1).max(200_000),
  mode: z.enum(['default', 'ocr']).optional().default('default'),
});

const TIDY_INSTRUCTIONS = [
  'You are a careful Markdown copy-editor.',
  'Reformat the provided Markdown or pasted prose without altering wording, voice, meaning, or language.',
  'Allowed edits only:',
  '- Fix broken hard line wraps inside paragraphs.',
  '- Restore clean ATX heading hierarchy (#, ##, ###).',
  '- Separate dialogue turns and paragraphs cleanly.',
  '- Normalize scene breaks (---) and lists/tables into valid GFM Markdown.',
  '- Use clean CommonMark emphasis flanking (*italic*, **bold**) with no spaces inside delimiters and proper spacing around punctuation.',
  '- Decode stray HTML entities (&amp;, &nbsp;, &quot;, &#39;) into plain UTF-8 characters outside code blocks.',
  'Strictly forbidden:',
  '- Do not indent prose paragraphs with 4 or more spaces or leading tabs (never use indented code blocks for prose).',
  '- Do not summarize, omit, paraphrase, translate, or censor any sentence.',
  '- Do not add commentary, preambles, apologies, or wrapping code fences.',
  '- Do not introduce HTML entities or unnecessary prose backslash escapes (\\&, \\\', \\").',
  '- Output only the tidied Markdown text.',
].join('\n');

const OCR_EXTRA_INSTRUCTIONS =
  '\nFor OCR input, also repair obvious stray hyphenated line-break splits while preserving original wording and spelling.';

function splitIntoFenceSafeBlocks(input: string): string[] {
  const lines = input.replace(/\r\n/g, '\n').split('\n');
  const blocks: string[] = [];
  let buf: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  const flushProse = () => {
    if (buf.length === 0) return;
    const text = buf.join('\n').trim();
    if (text) blocks.push(text);
    buf = [];
  };

  for (const line of lines) {
    if (!inFence) {
      const btMatch = line.match(/^ {0,3}(`{3,})([^`]*)$/);
      const tildeMatch = !btMatch ? line.match(/^ {0,3}(~{3,})(.*)$/) : null;
      const openMatch = btMatch ?? tildeMatch;

      if (openMatch) {
        flushProse();
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        buf.push(line);
        continue;
      }

      if (line.trim() === '') {
        flushProse();
      } else {
        buf.push(line);
      }
    } else {
      buf.push(line);
      const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (
        closeMatch &&
        closeMatch[1][0] === fenceChar &&
        closeMatch[1].length >= fenceLen
      ) {
        blocks.push(buf.join('\n'));
        buf = [];
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }

  if (buf.length > 0) {
    const tail = inFence ? buf.join('\n') : buf.join('\n').trim();
    if (tail) blocks.push(tail);
  }

  return blocks;
}

function isFencedBlock(block: string): boolean {
  return /^ {0,3}(?:`{3,}|~{3,})/.test(block);
}

function chunkMarkdown(
  input: string,
  chunkLimit = CHUNK_LIMIT,
): Array<{ context: string; body: string }> {
  if (input.length <= chunkLimit) {
    return [{ context: '', body: input }];
  }

  const blocks = splitIntoFenceSafeBlocks(input);
  const chunks: Array<{ context: string; body: string }> = [];
  let current: string[] = [];
  let currentLen = 0;
  let lastContext = '';

  const flush = () => {
    const body = current.join('\n\n').trim();
    if (!body) return;
    chunks.push({ context: lastContext, body });
    const tail = current[current.length - 1]?.trim() ?? '';
    // Avoid placing an oversized fenced code block into <previous_context>.
    lastContext =
      isFencedBlock(tail) && tail.length > 1_500
        ? ''
        : tail.length > 1_500
          ? tail.slice(-1_500)
          : tail;
    current = [];
    currentLen = 0;
  };

  for (const block of blocks) {
    if (!block.trim()) continue;
    if (currentLen > 0 && currentLen + block.length + 2 > chunkLimit) {
      flush();
    }
    current.push(block);
    currentLen += block.length + 2;
  }
  flush();

  return chunks;
}

export async function POST(request: Request) {
  const { error: authError } = await requireOwnerSession();
  if (authError) return authError;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Provide Markdown text between 1 and 200,000 characters.' },
      { status: 400 },
    );
  }

  const { markdown, mode } = parsed.data;
  const modelId = isDirectGoogleAiEnabled()
    ? process.env.MOCHI_DIRECT_MODEL ||
      process.env.MOCHI_FAST_MODEL ||
      'google/gemini-3.5-flash-lite'
    : mode === 'ocr'
      ? process.env.MOCHI_MODEL || 'google/gemini-3.8-flash'
      : process.env.MOCHI_FAST_MODEL || 'google/gemini-3.5-flash-lite';

  const instructions =
    mode === 'ocr' ? TIDY_INSTRUCTIONS + OCR_EXTRA_INSTRUCTIONS : TIDY_INSTRUCTIONS;

  const chunks = chunkMarkdown(markdown);

  const resolvedModel = resolveAiModel(modelId);

  try {
    if (chunks.length === 1) {
      const result = streamText({
        model: resolvedModel,
        instructions,
        prompt: chunks[0].body,
        abortSignal: request.signal,
      });

      return createTextStreamResponse({
        stream: toTextStream({ stream: result.stream }),
      });
    }

    const stream = new ReadableStream<string>({
      async start(controller) {
        try {
          for (let i = 0; i < chunks.length; i += 1) {
            if (request.signal.aborted) break;
            const { context, body } = chunks[i];
            if (i > 0) {
              controller.enqueue('\n\n');
            }

            const prompt = context
              ? [
                  'Previous paragraph for formatting continuity only (DO NOT repeat this in output):',
                  '<previous_context>',
                  context,
                  '</previous_context>',
                  '',
                  'Tidy ONLY the following section:',
                  body,
                ].join('\n')
              : body;

            const result = streamText({
              model: resolvedModel,
              instructions,
              prompt,
              abortSignal: request.signal,
            });

            const textStream = toTextStream({ stream: result.stream });
            const reader = textStream.getReader();
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) controller.enqueue(value);
              }
            } finally {
              reader.releaseLock();
            }
          }
          controller.close();
        } catch (err) {
          controller.error(err);
        }
      },
    });

    return createTextStreamResponse({ stream });
  } catch {
    return NextResponse.json(
      {
        error:
          'Could not reach the Markdown tidy service right now. Your original text is untouched.',
      },
      { status: 503 },
    );
  }
}
