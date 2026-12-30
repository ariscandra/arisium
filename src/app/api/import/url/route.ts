import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOwnerSession } from '@/lib/auth';
import {
  isCloudflareChallenge,
  normalizeAo3Url,
  parseServerHtml,
  pickCoverAccent,
} from '@/lib/import/server-html-parser';
import { safeFetchHtml, SsrfError } from '@/lib/import/ssrf';

export const runtime = 'nodejs';
export const maxDuration = 60;

const requestSchema = z.object({
  url: z.string().trim().min(1).max(2048),
});

export async function POST(request: Request) {
  const { error: authError } = await requireOwnerSession();
  if (authError) return authError;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.', code: 'invalid_body' },
      { status: 400 },
    );
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Enter a full URL starting with https://.', code: 'invalid_url' },
      { status: 400 },
    );
  }

  const fetchTarget = normalizeAo3Url(parsed.data.url);

  try {
    const fetched = await safeFetchHtml(fetchTarget);

    if (fetched.status === 404) {
      return NextResponse.json(
        {
          error: 'That page could not be found (HTTP 404). Check the URL and try again.',
          code: 'not_found',
        },
        { status: 404 },
      );
    }

    if (fetched.status === 429) {
      return NextResponse.json(
        {
          error:
            'The source site is rate-limiting requests right now. Wait a minute or drop the downloaded .html or .epub in the File tab.',
          code: 'rate_limited',
        },
        { status: 429 },
      );
    }

    if (fetched.status === 403 || isCloudflareChallenge(fetched.html)) {
      return NextResponse.json(
        {
          error:
            'The source site blocked automated access. Download the .html or .epub and drop it in the File tab.',
          code: 'blocked',
        },
        { status: 422 },
      );
    }

    if (fetched.status === 525 || fetched.status >= 500) {
      return NextResponse.json(
        {
          error: `Import failed (HTTP ${fetched.status}). Download the .html or .epub and drop it in the File tab.`,
          code: 'upstream_error',
        },
        { status: 502 },
      );
    }

    const result = parseServerHtml(fetched.html, fetched.finalUrl);

    if (result.isAo3 && result.isLocked) {
      return NextResponse.json(
        {
          error:
            'This AO3 work requires a signed-in account. Download the .html or .epub from AO3 and drop it in the File tab.',
          code: 'ao3_locked',
        },
        { status: 422 },
      );
    }

    if (result.isAo3 && result.isAdultConsent) {
      return NextResponse.json(
        {
          error:
            'This AO3 work requires adult content confirmation. Download the .html or .epub from AO3 and drop it in the File tab.',
          code: 'ao3_adult_consent',
        },
        { status: 422 },
      );
    }

    if (result.chapters.length === 0) {
      return NextResponse.json(
        {
          error: 'Could not extract readable text from that page.',
          code: 'empty_content',
        },
        { status: 422 },
      );
    }

    const totalWordCount = result.chapters.reduce((sum, ch) => sum + ch.wordCount, 0);

    return NextResponse.json({
      title: result.title,
      author: result.author,
      sourceType: 'url',
      sourceUrl: fetched.finalUrl,
      summary: result.summary,
      tags: result.tags,
      chapters: result.chapters,
      totalWordCount,
      coverAccent: pickCoverAccent(result.title),
    });
  } catch (err) {
    if (err instanceof SsrfError) {
      return NextResponse.json(
        { error: err.message, code: 'ssrf_or_fetch_error' },
        { status: err.status },
      );
    }
    return NextResponse.json(
      {
        error: 'Could not fetch that URL. Download the .html or .epub and drop it in the File tab.',
        code: 'fetch_failed',
      },
      { status: 502 },
    );
  }
}
