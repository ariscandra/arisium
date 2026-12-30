import * as cheerio from 'cheerio';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOwnerSession } from '@/lib/auth';
import {
  extractAo3Chapters,
  extractAo3WorkId,
  isCloudflareChallenge,
  parseAo3ChaptersMeta,
  parseAo3NavigateLinks,
  parseServerHtml,
  type Ao3ChaptersMeta,
  type Ao3NavigateChapterLink,
} from '@/lib/import/server-html-parser';
import { safeFetchHtml, SsrfError } from '@/lib/import/ssrf';

export const runtime = 'nodejs';
export const maxDuration = 60;

const CHAPTER_FETCH_SPACING_MS = 2_000;
const FALLBACK_413_BATCH_SIZE = 5;
const DEFAULT_RATE_LIMIT_SECONDS = 900;

const checkUpdatesRequestSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  knownChapterCount: z.number().int().min(0).max(2000),
  pullNewChapters: z.boolean().default(false),
  batchOffset: z.number().int().min(0).max(2000).optional(),
});

interface SyncedChapterPayload {
  chapterIndex: number;
  title: string;
  contentMarkdown: string;
  rawSnapshot: string;
  wordCount: number;
}

interface CheckUpdatesResponse {
  status:
    | 'up_to_date'
    | 'updates_available'
    | 'synced'
    | 'unsupported'
    | 'locked'
    | 'adult_consent'
    | 'rate_limited'
    | 'not_found'
    | 'error';
  workId: string | null;
  knownChapterCount: number;
  remoteChapterCount: number | null;
  expectedChapters: number | null;
  isComplete: boolean | null;
  newChapters: SyncedChapterPayload[];
  hasMoreChapters: boolean;
  nextBatchOffset: number | null;
  retryAfterSeconds?: number;
  message?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isLoginRedirect(finalUrl: string): boolean {
  try {
    return new URL(finalUrl).pathname.startsWith('/users/login');
  } catch {
    return false;
  }
}

function detectAo3Interstitial(html: string): 'locked' | 'adult_consent' | null {
  const $ = cheerio.load(html);
  const bodyLower = $('body').text().toLowerCase();
  if (
    $('.locked').length > 0 ||
    bodyLower.includes('this work is only available to registered users') ||
    bodyLower.includes('locked work')
  ) {
    return 'locked';
  }
  if (
    $('p.caution').length > 0 ||
    $('a[href*="view_adult=true"]').length > 0 ||
    bodyLower.includes('this work could have adult content')
  ) {
    return 'adult_consent';
  }
  return null;
}

function buildResponse(
  base: Partial<CheckUpdatesResponse> & {
    status: CheckUpdatesResponse['status'];
    knownChapterCount: number;
  },
): NextResponse<CheckUpdatesResponse> {
  const payload: CheckUpdatesResponse = {
    status: base.status,
    workId: base.workId ?? null,
    knownChapterCount: base.knownChapterCount,
    remoteChapterCount: base.remoteChapterCount ?? null,
    expectedChapters: base.expectedChapters ?? null,
    isComplete: base.isComplete ?? null,
    newChapters: base.newChapters ?? [],
    hasMoreChapters: base.hasMoreChapters ?? false,
    nextBatchOffset: base.nextBatchOffset ?? null,
    ...(base.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: base.retryAfterSeconds }
      : {}),
    ...(base.message ? { message: base.message } : {}),
  };
  return NextResponse.json(payload);
}

async function fetchSequentialChapters(
  workId: string,
  links: readonly Ao3NavigateChapterLink[],
  startOffset: number,
  endOffset: number,
  remoteChapterCount: number,
  knownChapterCount: number,
): Promise<NextResponse<CheckUpdatesResponse>> {
  const fetchedChapters: SyncedChapterPayload[] = [];
  let chaptersMeta: Ao3ChaptersMeta | null = null;

  for (let idx = startOffset; idx < endOffset; idx += 1) {
    const link = links[idx];
    if (!link) break;

    if (idx > startOffset) {
      await sleep(CHAPTER_FETCH_SPACING_MS);
    }

    const chapterUrl = `https://archiveofourown.org/works/${workId}/chapters/${link.chapterId}?view_adult=true`;
    const res = await safeFetchHtml(chapterUrl);

    if (res.status === 429) {
      const retryAfterSeconds = res.retryAfterSeconds ?? DEFAULT_RATE_LIMIT_SECONDS;
      if (fetchedChapters.length > 0) {
        return buildResponse({
          status: 'synced',
          workId,
          knownChapterCount,
          remoteChapterCount,
          expectedChapters: chaptersMeta?.expected ?? null,
          isComplete: chaptersMeta?.isComplete ?? null,
          newChapters: fetchedChapters,
          hasMoreChapters: true,
          nextBatchOffset: startOffset + fetchedChapters.length,
          retryAfterSeconds,
        });
      }
      return buildResponse({
        status: 'rate_limited',
        workId,
        knownChapterCount,
        remoteChapterCount,
        retryAfterSeconds,
      });
    }

    if (res.status === 404) {
      return buildResponse({
        status: 'not_found',
        workId,
        knownChapterCount,
        remoteChapterCount,
      });
    }

    if (res.status === 403 || isCloudflareChallenge(res.html)) {
      return buildResponse({
        status: 'error',
        workId,
        knownChapterCount,
        remoteChapterCount,
        message: 'AO3 blocked automated check.',
      });
    }

    if (res.status >= 500) {
      return buildResponse({
        status: 'error',
        workId,
        knownChapterCount,
        remoteChapterCount,
        message: 'AO3 is temporarily unavailable.',
      });
    }

    if (isLoginRedirect(res.finalUrl)) {
      return buildResponse({
        status: 'locked',
        workId,
        knownChapterCount,
        remoteChapterCount,
      });
    }

    const $ = cheerio.load(res.html);
    const extracted = extractAo3Chapters($);
    if (extracted.length === 0) {
      const interstitial = detectAo3Interstitial(res.html);
      if (interstitial) {
        return buildResponse({
          status: interstitial,
          workId,
          knownChapterCount,
          remoteChapterCount,
        });
      }
      return buildResponse({
        status: 'error',
        workId,
        knownChapterCount,
        remoteChapterCount,
        message: 'Could not extract chapter text from AO3.',
      });
    }

    chaptersMeta = parseAo3ChaptersMeta(res.html) ?? chaptersMeta;
    const ch = extracted[0];
    fetchedChapters.push({
      chapterIndex: idx,
      title: (ch.title || link.title || `Chapter ${idx + 1}`).slice(0, 300),
      contentMarkdown: ch.contentMarkdown,
      rawSnapshot: ch.rawSnapshot,
      wordCount: ch.wordCount,
    });
  }

  const nextOffset = startOffset + fetchedChapters.length;
  const hasMoreChapters = nextOffset < remoteChapterCount;

  return buildResponse({
    status: 'synced',
    workId,
    knownChapterCount,
    remoteChapterCount,
    expectedChapters: chaptersMeta?.expected ?? null,
    isComplete: chaptersMeta?.isComplete ?? null,
    newChapters: fetchedChapters,
    hasMoreChapters,
    nextBatchOffset: hasMoreChapters ? nextOffset : null,
  });
}

export async function POST(request: Request) {
  const { error: authError } = await requireOwnerSession();
  if (authError) return authError;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const parsedReq = checkUpdatesRequestSchema.safeParse(rawBody);
  if (!parsedReq.success) {
    return NextResponse.json(
      { error: 'Invalid chapter sync request parameters.' },
      { status: 400 },
    );
  }

  const { url, knownChapterCount, pullNewChapters, batchOffset } = parsedReq.data;
  const workId = extractAo3WorkId(url);
  if (!workId) {
    return buildResponse({
      status: 'unsupported',
      workId: null,
      knownChapterCount,
      message: 'Automatic chapter checks currently support AO3 works only.',
    });
  }

  try {
    const navigateUrl = `https://archiveofourown.org/works/${workId}/navigate?view_adult=true`;
    const navRes = await safeFetchHtml(navigateUrl);

    if (navRes.status === 429) {
      return buildResponse({
        status: 'rate_limited',
        workId,
        knownChapterCount,
        retryAfterSeconds: navRes.retryAfterSeconds ?? DEFAULT_RATE_LIMIT_SECONDS,
      });
    }

    if (navRes.status === 404) {
      return buildResponse({
        status: 'not_found',
        workId,
        knownChapterCount,
      });
    }

    if (navRes.status === 403 || isCloudflareChallenge(navRes.html)) {
      return buildResponse({
        status: 'error',
        workId,
        knownChapterCount,
        message: 'AO3 blocked automated check.',
      });
    }

    if (navRes.status >= 500) {
      return buildResponse({
        status: 'error',
        workId,
        knownChapterCount,
        message: 'AO3 is temporarily unavailable.',
      });
    }

    if (isLoginRedirect(navRes.finalUrl)) {
      return buildResponse({
        status: 'locked',
        workId,
        knownChapterCount,
      });
    }

    const remoteChapters = parseAo3NavigateLinks(navRes.html, workId);
    const startOffset = batchOffset ?? knownChapterCount;

    // Interstitial & single-chapter fallback runs strictly when /navigate returned 0 chapter links.
    if (remoteChapters.length === 0) {
      const navInterstitial = detectAo3Interstitial(navRes.html);
      if (navInterstitial) {
        return buildResponse({
          status: navInterstitial,
          workId,
          knownChapterCount,
        });
      }

      const workUrl = `https://archiveofourown.org/works/${workId}?view_adult=true`;
      const workRes = await safeFetchHtml(workUrl);

      if (workRes.status === 429) {
        return buildResponse({
          status: 'rate_limited',
          workId,
          knownChapterCount,
          retryAfterSeconds: workRes.retryAfterSeconds ?? DEFAULT_RATE_LIMIT_SECONDS,
        });
      }

      if (workRes.status === 404) {
        return buildResponse({
          status: 'not_found',
          workId,
          knownChapterCount,
        });
      }

      if (workRes.status === 403 || isCloudflareChallenge(workRes.html)) {
        return buildResponse({
          status: 'error',
          workId,
          knownChapterCount,
          message: 'AO3 blocked automated check.',
        });
      }

      if (workRes.status >= 500) {
        return buildResponse({
          status: 'error',
          workId,
          knownChapterCount,
          message: 'AO3 is temporarily unavailable.',
        });
      }

      if (isLoginRedirect(workRes.finalUrl)) {
        return buildResponse({
          status: 'locked',
          workId,
          knownChapterCount,
        });
      }

      const parsedWork = parseServerHtml(workRes.html, workRes.finalUrl);
      if (parsedWork.isLocked) {
        return buildResponse({
          status: 'locked',
          workId,
          knownChapterCount,
        });
      }
      if (parsedWork.isAdultConsent) {
        return buildResponse({
          status: 'adult_consent',
          workId,
          knownChapterCount,
        });
      }

      const chaptersMeta = parseAo3ChaptersMeta(workRes.html);
      const remoteCount = chaptersMeta?.published ?? parsedWork.chapters.length;
      if (remoteCount <= 0) {
        return buildResponse({
          status: 'error',
          workId,
          knownChapterCount,
          message: 'Could not read chapter count from AO3.',
        });
      }

      const delta = remoteCount - startOffset;
      if (delta <= 0) {
        return buildResponse({
          status: 'up_to_date',
          workId,
          knownChapterCount,
          remoteChapterCount: remoteCount,
          expectedChapters: chaptersMeta?.expected ?? null,
          isComplete: chaptersMeta?.isComplete ?? null,
        });
      }

      if (!pullNewChapters) {
        return buildResponse({
          status: 'updates_available',
          workId,
          knownChapterCount,
          remoteChapterCount: remoteCount,
          expectedChapters: chaptersMeta?.expected ?? null,
          isComplete: chaptersMeta?.isComplete ?? null,
        });
      }

      const sliced = parsedWork.chapters.slice(startOffset).map((ch, idx) => ({
        chapterIndex: startOffset + idx,
        title: ch.title.slice(0, 300),
        contentMarkdown: ch.contentMarkdown,
        rawSnapshot: ch.rawSnapshot,
        wordCount: ch.wordCount,
      }));

      return buildResponse({
        status: 'synced',
        workId,
        knownChapterCount,
        remoteChapterCount: remoteCount,
        expectedChapters: chaptersMeta?.expected ?? null,
        isComplete: chaptersMeta?.isComplete ?? null,
        newChapters: sliced,
        hasMoreChapters: false,
        nextBatchOffset: null,
      });
    }

    const remoteChapterCount = remoteChapters.length;
    const delta = remoteChapterCount - startOffset;

    if (delta <= 0) {
      return buildResponse({
        status: 'up_to_date',
        workId,
        knownChapterCount,
        remoteChapterCount,
      });
    }

    if (!pullNewChapters) {
      return buildResponse({
        status: 'updates_available',
        workId,
        knownChapterCount,
        remoteChapterCount,
      });
    }

    // Branch A: 1..3 new chapters -> fetch sequentially with 2s spacing
    if (delta <= 3) {
      return await fetchSequentialChapters(
        workId,
        remoteChapters,
        startOffset,
        remoteChapterCount,
        remoteChapterCount,
        knownChapterCount,
      );
    }

    // Branch B: >= 4 new chapters -> try single full-work request first; 413 falls back to 5-ch batch
    const fullWorkUrl = `https://archiveofourown.org/works/${workId}?view_full_work=true&view_adult=true`;
    try {
      const fullRes = await safeFetchHtml(fullWorkUrl);

      if (fullRes.status === 429) {
        return buildResponse({
          status: 'rate_limited',
          workId,
          knownChapterCount,
          remoteChapterCount,
          retryAfterSeconds: fullRes.retryAfterSeconds ?? DEFAULT_RATE_LIMIT_SECONDS,
        });
      }

      if (fullRes.status === 404) {
        return buildResponse({
          status: 'not_found',
          workId,
          knownChapterCount,
          remoteChapterCount,
        });
      }

      if (fullRes.status === 403 || isCloudflareChallenge(fullRes.html)) {
        return buildResponse({
          status: 'error',
          workId,
          knownChapterCount,
          remoteChapterCount,
          message: 'AO3 blocked automated check.',
        });
      }

      if (fullRes.status >= 500) {
        return buildResponse({
          status: 'error',
          workId,
          knownChapterCount,
          remoteChapterCount,
          message: 'AO3 is temporarily unavailable.',
        });
      }

      if (isLoginRedirect(fullRes.finalUrl)) {
        return buildResponse({
          status: 'locked',
          workId,
          knownChapterCount,
          remoteChapterCount,
        });
      }

      const parsedFull = parseServerHtml(fullRes.html, fullRes.finalUrl);
      if (parsedFull.isLocked) {
        return buildResponse({
          status: 'locked',
          workId,
          knownChapterCount,
          remoteChapterCount,
        });
      }
      if (parsedFull.isAdultConsent) {
        return buildResponse({
          status: 'adult_consent',
          workId,
          knownChapterCount,
          remoteChapterCount,
        });
      }

      const chaptersMeta = parseAo3ChaptersMeta(fullRes.html);
      const sliced = parsedFull.chapters.slice(startOffset).map((ch, idx) => ({
        chapterIndex: startOffset + idx,
        title: (ch.title || remoteChapters[startOffset + idx]?.title || `Chapter ${startOffset + idx + 1}`).slice(
          0,
          300,
        ),
        contentMarkdown: ch.contentMarkdown,
        rawSnapshot: ch.rawSnapshot,
        wordCount: ch.wordCount,
      }));

      if (sliced.length === 0) {
        return buildResponse({
          status: 'up_to_date',
          workId,
          knownChapterCount,
          remoteChapterCount: parsedFull.chapters.length,
          expectedChapters: chaptersMeta?.expected ?? null,
          isComplete: chaptersMeta?.isComplete ?? null,
        });
      }

      return buildResponse({
        status: 'synced',
        workId,
        knownChapterCount,
        remoteChapterCount: Math.max(remoteChapterCount, parsedFull.chapters.length),
        expectedChapters: chaptersMeta?.expected ?? null,
        isComplete: chaptersMeta?.isComplete ?? null,
        newChapters: sliced,
        hasMoreChapters: false,
        nextBatchOffset: null,
      });
    } catch (err) {
      if (err instanceof SsrfError && err.status === 413) {
        const endOffset = Math.min(
          remoteChapterCount,
          startOffset + FALLBACK_413_BATCH_SIZE,
        );
        return await fetchSequentialChapters(
          workId,
          remoteChapters,
          startOffset,
          endOffset,
          remoteChapterCount,
          knownChapterCount,
        );
      }
      throw err;
    }
  } catch (err) {
    if (err instanceof SsrfError) {
      return buildResponse({
        status: 'error',
        workId,
        knownChapterCount,
        message: err.message,
      });
    }
    return buildResponse({
      status: 'error',
      workId,
      knownChapterCount,
      message: 'Could not reach AO3 right now.',
    });
  }
}
