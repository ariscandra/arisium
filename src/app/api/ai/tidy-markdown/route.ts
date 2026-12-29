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
  'Strictly forbidden:',
  '- Do not summarize, omit, paraphrase, translate, or censor any sentence.',
  '- Do not add commentary, preambles, apologies, or wrapping code fences.',
  '- Output only the tidied Markdown text.',
].join('\n');

const OCR_EXTRA_INSTRUCTIONS =
  '\nFor OCR input, also repair obvious stray hyphenated line-break splits while preserving original wording and spelling.';

function chunkMarkdown(input: string): Array<{ context: string; body: string }> {
  if (input.length <= CHUNK_LIMIT) {
    return [{ context: '', body: input }];
  }

  const paragraphs = input.split(/\n{2,}/);
  const chunks: Array<{ context: string; body: string }> = [];
  let current: string[] = [];
  let currentLen = 0;
  let lastParagraph = '';

  const flush = () => {
    const body = current.join('\n\n').trim();
    if (!body) return;
    chunks.push({ context: lastParagraph, body });
    lastParagraph = current[current.length - 1]?.trim() ?? '';
    current = [];
    currentLen = 0;
  };

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    if (currentLen > 0 && currentLen + trimmed.length + 2 > CHUNK_LIMIT) {
      flush();
    }
    current.push(trimmed);
    currentLen += trimmed.length + 2;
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
