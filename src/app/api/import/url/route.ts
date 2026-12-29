import { Readability } from '@mozilla/readability';
import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOwnerSession } from '@/lib/auth';
import { isAo3Markup, parseHtmlDocument } from '@/lib/import/ao3-html';
import {
  countWords,
  COVER_ACCENTS,
  htmlToMarkdown,
  type SanitizerInstance,
} from '@/lib/import/sanitize';
import { safeFetchHtml, SsrfError } from '@/lib/import/ssrf';

export const runtime = 'nodejs';

const requestSchema = z.object({
  url: z.string().trim().min(1).max(2048),
});

const BLOCKED_FETCH_MESSAGE =
  'This site blocked direct fetching. Download the .html or .epub from the page and drop it in the File tab.';

function isCloudflareChallenge(html: string): boolean {
  const lower = html.toLowerCase();
  return (
    lower.includes('cf-browser-verification') ||
    lower.includes('just a moment...') ||
    lower.includes('checking your browser before accessing')
  );
}

function pickAccent(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COVER_ACCENTS[Math.abs(hash) % COVER_ACCENTS.length];
}

export async function POST(request: Request) {
  const { error: authError } = await requireOwnerSession();
  if (authError) return authError;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Enter a full URL starting with https://.' },
      { status: 400 },
    );
  }

  let fetchTarget = parsed.data.url;
  try {
    const u = new URL(fetchTarget);
    if (
      u.hostname.includes('archiveofourown.org') &&
      /\/works\/\d+/.test(u.pathname) &&
      !u.searchParams.has('view_full_work')
    ) {
      u.searchParams.set('view_full_work', 'true');
      fetchTarget = u.toString();
    }
  } catch {
    return NextResponse.json(
      { error: 'Enter a full URL starting with https://.' },
      { status: 400 },
    );
  }

  try {
    const fetched = await safeFetchHtml(fetchTarget);

    if (
      fetched.status === 429 ||
      fetched.status === 525 ||
      fetched.status === 403 ||
      isCloudflareChallenge(fetched.html)
    ) {
      return NextResponse.json({ error: BLOCKED_FETCH_MESSAGE }, { status: 422 });
    }

    const dom = new JSDOM(fetched.html, { url: fetched.finalUrl });
    const sanitizer = createDOMPurify(
      dom.window as unknown as Parameters<typeof createDOMPurify>[0],
    ) as unknown as SanitizerInstance;

    const fallbackTitle = (() => {
      try {
        return new URL(fetched.finalUrl).hostname.replace(/^www\./, '');
      } catch {
        return 'Imported article';
      }
    })();

    if (isAo3Markup(dom.window.document)) {
      const ao3 = parseHtmlDocument(fetched.html, {
        fallbackTitle,
        parseHtml: (h) => new JSDOM(h, { url: fetched.finalUrl }).window.document,
        sanitizer,
      });

      if (ao3.isLocked) {
        return NextResponse.json(
          {
            error:
              'This AO3 work is locked to logged-in readers. Download the .html or .epub and drop it in the File tab.',
          },
          { status: 422 },
        );
      }

      if (ao3.chapters.length > 0) {
        const totalWordCount = ao3.chapters.reduce((sum, c) => sum + c.wordCount, 0);
        return NextResponse.json({
          title: ao3.title,
          author: ao3.author,
          sourceType: 'url',
          sourceUrl: fetched.finalUrl,
          summary: ao3.summary,
          tags: ao3.tags,
          chapters: ao3.chapters,
          totalWordCount,
          coverAccent: pickAccent(ao3.title),
        });
      }
    }

    const reader = new Readability(dom.window.document);
    const article = reader.parse();
    const articleHtml = article?.content ?? dom.window.document.body?.innerHTML ?? '';
    const markdown = htmlToMarkdown(articleHtml, sanitizer);

    if (!markdown) {
      return NextResponse.json(
        { error: 'Could not extract readable text from that page.' },
        { status: 422 },
      );
    }

    const title = (article?.title || dom.window.document.title || fallbackTitle).trim();
    const wordCount = countWords(markdown);

    return NextResponse.json({
      title,
      author: article?.byline?.trim() || null,
      sourceType: 'url',
      sourceUrl: fetched.finalUrl,
      summary: article?.excerpt?.trim() || null,
      tags: [],
      chapters: [
        {
          title: 'Chapter 1',
          contentMarkdown: markdown,
          rawSnapshot: markdown,
          wordCount,
        },
      ],
      totalWordCount: wordCount,
      coverAccent: pickAccent(title),
    });
  } catch (err) {
    if (err instanceof SsrfError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: 'Could not fetch that URL. Try dropping a downloaded file instead.' },
      { status: 502 },
    );
  }
}
