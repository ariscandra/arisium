import assert from 'node:assert/strict';
import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { parseHtmlDocument } from '@/lib/import/ao3-html';
import { importDocxBuffer } from '@/lib/import/docx';
import { importEpubBuffer } from '@/lib/import/epub';
import { parseMarkdownImport, parseTextImport } from '@/lib/import';
import {
  COVER_ACCENTS,
  COVER_ACCENT_HEX,
  getCoverColors,
  htmlToMarkdown,
  renderMarkdownToSafeHtml,
  repairMojibake,
  sanitizeHtml,
  type SanitizerInstance,
} from '@/lib/import/sanitize';
import {
  extractAo3Chapters,
  isCloudflareChallenge,
  normalizeAo3Url,
  parseAo3ChaptersMeta,
  parseServerHtml,
  sanitizeServerHtml,
} from '@/lib/import/server-html-parser';
import {
  assertSafeUrl,
  isBlockedIp,
  MAX_FETCH_BYTES,
  parseRetryAfterHeader,
  safeFetchHtml,
  SsrfError,
} from '@/lib/import/ssrf';

function createNodeSanitizer(): SanitizerInstance {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  return createDOMPurify(
    dom.window as unknown as Parameters<typeof createDOMPurify>[0],
  ) as unknown as SanitizerInstance;
}

const parseHtmlNode = (html: string): Document => new JSDOM(html).window.document;
const parseXmlNode = (xml: string): Document =>
  new JSDOM(xml, { contentType: 'text/xml' }).window.document;

async function buildMinimalDocx(): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`,
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:r><w:t>Hello from minimal DOCX with cafe notes.</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:rPr><w:b/></w:rPr><w:t>Second paragraph</w:t></w:r>
      <w:r><w:t> kept intact.</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`,
  );
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function buildMinimalEpub(): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Midnight Rain Study</dc:title>
    <dc:creator>Aris Author</dc:creator>
    <dc:subject>fiction</dc:subject>
    <dc:description>Two-chapter test EPUB.</dc:description>
  </metadata>
  <manifest>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch2"/>
    <itemref idref="ch1"/>
  </spine>
</package>`,
  );
  zip.file(
    'OEBPS/text/ch1.xhtml',
    `<html><head><title>First Written</title></head><body><h1>First Written</h1><p>This is placed second in spine.</p></body></html>`,
  );
  zip.file(
    'OEBPS/text/ch2.xhtml',
    `<html><head><title>Spine Leader</title></head><body><h1>Spine Leader</h1><p>This must appear first according to spine order.</p><script>alert(1)</script></body></html>`,
  );

  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function run() {
  const sanitizer = createNodeSanitizer();

  // 1. Markdown parsing (YAML frontmatter + # H1 fallback)
  const mdWithYaml = `\uFEFF---\ntitle: "Rainy Desk"\nauthor: "Clara"\ntags: [study, late-night]\n---\r\n# Ignored H1\r\n\r\nBody text here.`;
  const parsedMdYaml = parseMarkdownImport(mdWithYaml, 'fallback');
  assert.equal(parsedMdYaml.title, 'Rainy Desk');
  assert.equal(parsedMdYaml.author, 'Clara');
  assert.deepEqual(parsedMdYaml.tags, ['study', 'late-night']);
  assert.equal(parsedMdYaml.chapters.length, 1);
  assert.ok(parsedMdYaml.chapters[0].rawSnapshot.includes('Body text here.'));

  const parsedMdH1 = parseMarkdownImport('# Leading Heading\n\nParagraph content.', 'fallback');
  assert.equal(parsedMdH1.title, 'Leading Heading');
  assert.equal(parsedMdH1.sourceType, 'md');
  console.log('PASS 1: .md parsing (YAML frontmatter + # H1 fallback)');

  // 2. TXT parsing (exact UTF-8 preservation + mojibake + >25k auto split)
  const french = 'Le château, été, français, cœur, naïve, façade — â€™testâ€œhiâ€\u009d';
  const repaired = repairMojibake(french);
  assert.ok(repaired.includes('château'), 'Must preserve â in château');
  assert.ok(repaired.includes('été'), 'Must preserve é in été');
  assert.ok(repaired.includes('français'), 'Must preserve ç in français');
  assert.ok(repaired.includes('façade'), 'Must preserve ç in façade');
  assert.ok(repaired.includes('’test“hi”'), 'Must repair exact multi-byte mojibake');

  const shortTxt = parseTextImport('Un château en été près de la façade.', 'French Note');
  assert.ok(shortTxt.chapters[0].contentMarkdown.includes('château en été près de la façade'));

  const longParagraph = 'A quiet sentence about midnight rain beside the desk lamp. '.repeat(260);
  const longTxt = `Chapter 1: First\n\n${longParagraph}\n\nChapter 2: Second\n\n${longParagraph}`;
  assert.ok(longTxt.length > 25_000, 'Test text should exceed 25k chars');
  const parsedLongTxt = parseTextImport(longTxt, 'Long Story');
  assert.equal(parsedLongTxt.chapters.length, 2, 'Long TXT must auto-split on chapter headings');
  assert.equal(parsedLongTxt.chapters[0].title, 'Chapter 1: First');
  assert.equal(parsedLongTxt.chapters[1].title, 'Chapter 2: Second');
  console.log('PASS 2: .txt UTF-8 preservation & >25k auto-chapter split');

  // 3. DOCX parsing (minimal OOXML -> mammoth -> DOMPurify -> turndown)
  const docxBuf = await buildMinimalDocx();
  const parsedDocx = await importDocxBuffer(docxBuf, 'sample_notes.docx', sanitizer);
  assert.equal(parsedDocx.chapters.length, 1);
  assert.ok(parsedDocx.chapters[0].contentMarkdown.includes('Hello from minimal DOCX'));
  assert.ok(parsedDocx.chapters[0].contentMarkdown.includes('**Second paragraph**'));
  assert.equal(parsedDocx.chapters[0].rawSnapshot, parsedDocx.chapters[0].contentMarkdown);
  console.log('PASS 3: .docx parsing via mammoth -> DOMPurify -> turndown');

  // 4. EPUB parsing (ordered spine: ch2 then ch1, script stripped)
  const epubBuf = await buildMinimalEpub();
  const parsedEpub = await importEpubBuffer(epubBuf, 'study.epub', {
    parseHtml: parseHtmlNode,
    parseXml: parseXmlNode,
    sanitizer,
  });
  assert.equal(parsedEpub.title, 'Midnight Rain Study');
  assert.equal(parsedEpub.author, 'Aris Author');
  assert.equal(parsedEpub.chapters.length, 2);
  assert.equal(parsedEpub.chapters[0].title, 'Spine Leader');
  assert.equal(parsedEpub.chapters[1].title, 'First Written');
  assert.ok(!parsedEpub.chapters[0].contentMarkdown.includes('alert(1)'));
  console.log('PASS 4: .epub parsing (2 chapters in exact OPF spine order)');

  // 5. AO3 HTML all 3 chapter-extraction strategies + chrome stripping
  const ao3Strategy1 = `
    <html><body>
      <div class="preface group">
        <h2 class="title">Rain On Glass</h2>
        <h3 class="byline"><a rel="author">NightOwl</a></h3>
        <div class="summary"><blockquote class="userstuff">Short summary</blockquote></div>
      </div>
      <dl class="work meta"><dd class="freeform tags"><a class="tag">Quiet Study</a></dd></dl>
      <div id="chapters">
        <div class="chapter" id="chapter-1">
          <h3 class="title"><a href="/c1">Chapter 1: Dawn</a>:</h3>
          <div class="userstuff module">
            <h3 class="landmark heading" id="work">Chapter Text</h3>
            <p>First chapter prose.</p>
            <div class="kudos">Kudos chrome</div>
            <div class="navigation">Nav chrome</div>
          </div>
        </div>
        <div class="chapter" id="chapter-2">
          <h3 class="title"><a href="/c2">Chapter 2: Dusk</a></h3>
          <div class="userstuff module">
            <p>Second chapter prose.</p>
          </div>
        </div>
      </div>
    </body></html>`;
  const s1 = parseHtmlDocument(ao3Strategy1, { parseHtml: parseHtmlNode, sanitizer });
  assert.equal(s1.isAo3, true);
  assert.equal(s1.title, 'Rain On Glass');
  assert.equal(s1.author, 'NightOwl');
  assert.deepEqual(s1.tags, ['Quiet Study']);
  assert.equal(s1.chapters.length, 2);
  assert.equal(s1.chapters[0].title, 'Chapter 1: Dawn');
  assert.ok(!s1.chapters[0].contentMarkdown.includes('Kudos chrome'));
  assert.ok(!s1.chapters[0].contentMarkdown.includes('Nav chrome'));

  const ao3Strategy2 = `
    <html><body>
      <div id="chapters" class="userstuff">
        <div class="meta group"><h2 class="heading">Chapter 1: Exported</h2></div>
        <div class="userstuff"><p>Exported body one.</p></div>
        <div class="meta group"><h2 class="heading">Chapter 2: Continued</h2></div>
        <div class="userstuff"><p>Exported body two.</p></div>
      </div>
    </body></html>`;
  const s2 = parseHtmlDocument(ao3Strategy2, { parseHtml: parseHtmlNode, sanitizer });
  assert.equal(s2.chapters.length, 2);
  assert.equal(s2.chapters[0].title, 'Chapter 1: Exported');
  assert.equal(s2.chapters[1].title, 'Chapter 2: Continued');

  const ao3Strategy3 = `
    <html><body>
      <div id="workskin">
        <section>
          <h2 class="heading">Chapter 1: Fallback One</h2>
          <div class="userstuff"><p>Fallback prose one.</p></div>
        </section>
        <section>
          <h2 class="heading">Chapter 2: Fallback Two</h2>
          <div class="userstuff"><p>Fallback prose two.</p></div>
        </section>
      </div>
    </body></html>`;
  const s3 = parseHtmlDocument(ao3Strategy3, { parseHtml: parseHtmlNode, sanitizer });
  assert.equal(s3.chapters.length, 2);
  assert.equal(s3.chapters[0].title, 'Chapter 1: Fallback One');
  assert.equal(s3.chapters[1].title, 'Chapter 2: Fallback Two');
  console.log('PASS 5: AO3 HTML all 3 extraction strategies & chrome stripping');

  // 6. DOMPurify XSS stripping
  const xssHtml = `
    <div>
      <p onclick="alert('x')" onmouseover="evil()">Safe copy</p>
      <script>window.pwned = true;</script>
      <img src="x" onerror="alert(1)" onload="alert(2)" />
      <a href="javascript:alert('xss')">Bad link</a>
      <a href="https://example.com">Good link</a>
      <iframe src="https://evil.example"></iframe>
    </div>`;
  const cleanedHtml = sanitizeHtml(xssHtml, sanitizer);
  assert.ok(!/<script/i.test(cleanedHtml), 'Must strip <script>');
  assert.ok(!/<iframe/i.test(cleanedHtml), 'Must strip <iframe>');
  assert.ok(!/onerror|onload|onclick|onmouseover/i.test(cleanedHtml), 'Must strip event attrs');
  assert.ok(!/javascript:/i.test(cleanedHtml), 'Must strip javascript: URI');
  const safeMd = htmlToMarkdown(xssHtml, sanitizer);
  assert.ok(safeMd.includes('Safe copy'));
  assert.ok(!safeMd.includes('javascript:'));
  const readerHtml = renderMarkdownToSafeHtml(
    '[Bad](javascript:alert(1)) [Good](https://example.com)',
    sanitizer,
  );
  assert.ok(!/javascript:/i.test(readerHtml));
  assert.ok(readerHtml.includes('rel="noopener noreferrer"'));
  assert.ok(readerHtml.includes('target="_blank"'));
  console.log('PASS 6: DOMPurify XSS stripping & safe reader links');

  // 7. SSRF guard checks
  const blockedUrls = [
    'http://example.com',
    'file:///etc/passwd',
    'data:text/html,<script>alert(1)</script>',
    'https://user:pass@example.com/page',
    'https://localhost/admin',
    'https://127.0.0.1/secret',
    'https://10.0.0.1/',
    'https://172.16.0.1/',
    'https://192.168.1.1/',
    'https://169.254.169.254/latest/meta-data/',
    'https://100.64.0.1/',
    'https://[::1]/',
    'https://[fc00::1]/',
    'https://[fe80::1]/',
    'https://[::ffff:127.0.0.1]/',
    'https://[::ffff:169.254.169.254]/',
    'https://[::ffff:7f00:1]/',
  ];

  for (const url of blockedUrls) {
    let threw = false;
    try {
      await assertSafeUrl(url, async () => ['93.184.216.34']);
    } catch (err) {
      threw = err instanceof SsrfError;
    }
    assert.ok(threw, `Expected SSRF block for ${url}`);
  }

  for (const ip of [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '::1',
    'fc00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:7f00:1',
  ]) {
    assert.equal(isBlockedIp(ip), true, `Expected blocked IP: ${ip}`);
  }
  assert.equal(isBlockedIp('93.184.216.34'), false, 'Public IPv4 should be allowed');

  // Redirect hop targeting 127.0.0.1
  let redirectBlocked = false;
  try {
    await safeFetchHtml('https://example.com/start', {
      lookupFn: async (host) => (host === 'example.com' ? ['93.184.216.34'] : ['127.0.0.1']),
      fetchImpl: async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://127.0.0.1/internal' },
        }),
    });
  } catch (err) {
    redirectBlocked = err instanceof SsrfError;
  }
  assert.ok(redirectBlocked, 'Redirect hop to 127.0.0.1 must be blocked');

  // Streaming 5 MB byte cutoff
  let sizeBlocked = false;
  try {
    await safeFetchHtml('https://example.com/huge', {
      lookupFn: async () => ['93.184.216.34'],
      fetchImpl: async () => {
        const chunk = new Uint8Array(1024 * 1024); // 1 MB
        let sent = 0;
        const body = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent >= 6) {
              controller.close();
              return;
            }
            sent += 1;
            controller.enqueue(chunk);
          },
        });
        return new Response(body, { status: 200 });
      },
    });
  } catch (err) {
    sizeBlocked = err instanceof SsrfError && err.status === 413;
  }
  assert.ok(sizeBlocked, `Body exceeding ${MAX_FETCH_BYTES} bytes must abort with 413`);
  console.log('PASS 7: SSRF IPv4/IPv6/redirect/5MB streaming cutoff');

  // 8. AO3 URL normalization
  assert.equal(
    normalizeAo3Url('https://archiveofourown.org/works/98922976/'),
    'https://archiveofourown.org/works/98922976?view_full_work=true&view_adult=true',
  );
  assert.equal(
    normalizeAo3Url('https://www.archiveofourown.org/works/12345/chapters/67890?view_full_work=false&foo=bar'),
    'https://archiveofourown.org/works/12345?foo=bar&view_full_work=true&view_adult=true',
  );
  assert.equal(
    normalizeAo3Url('https://example.com/works/123'),
    'https://example.com/works/123',
  );
  console.log('PASS 8: AO3 URL normalization');

  // 9. Cheerio server-html-parser: AO3 multi-chapter, locked, adult-consent, generic article, XSS
  const ao3Server = parseServerHtml(
    `<html><head><title>AO3 Fallback</title></head><body>
      <div class="preface group">
        <h2 class="title heading">Winter Tea</h2>
        <h3 class="byline"><a rel="author">MidnightWriter</a></h3>
        <div class="summary"><blockquote class="userstuff">Warm tea on a cold night.</blockquote></div>
      </div>
      <dl class="work meta"><dd class="freeform tags"><a class="tag">Comfort</a><a class="tag">Rain</a></dd></dl>
      <div id="chapters">
        <div class="chapter" id="chapter-1">
          <h3 class="title"><a href="/works/1/chapters/1">Chapter 1: Steam</a></h3>
          <div class="userstuff module">
            <p onclick="evil()" style="color:red">First sip.</p>
            <script>alert('xss')</script>
            <div class="kudos">Ignore kudos</div>
          </div>
        </div>
        <div class="chapter" id="chapter-2">
          <h3 class="title"><a href="/works/1/chapters/2">Chapter 2: Quiet</a></h3>
          <div class="userstuff module">
            <p>Second sip with <a href="javascript:alert(1)">bad</a> and <a href="https://example.com/ok">good</a>.</p>
            <img src="data:image/svg+xml,<svg onload=alert(1)>" alt="bad" />
            <img src="https://example.com/pic.png" alt="tea" onerror="alert(2)" />
          </div>
        </div>
      </div>
    </body></html>`,
    'https://archiveofourown.org/works/1?view_full_work=true&view_adult=true',
  );
  assert.equal(ao3Server.isAo3, true);
  assert.equal(ao3Server.isLocked, false);
  assert.equal(ao3Server.isAdultConsent, false);
  assert.equal(ao3Server.title, 'Winter Tea');
  assert.equal(ao3Server.author, 'MidnightWriter');
  assert.deepEqual(ao3Server.tags, ['Comfort', 'Rain']);
  assert.equal(ao3Server.chapters.length, 2);
  assert.equal(ao3Server.chapters[0].title, 'Chapter 1: Steam');
  assert.ok(ao3Server.chapters[0].contentMarkdown.includes('First sip.'));
  assert.ok(!ao3Server.chapters[0].contentMarkdown.includes('Ignore kudos'));
  assert.ok(!ao3Server.chapters[0].contentMarkdown.includes('alert'));
  assert.ok(!ao3Server.chapters[1].contentMarkdown.includes('javascript:'));
  assert.ok(!ao3Server.chapters[1].contentMarkdown.includes('data:image'));
  assert.ok(ao3Server.chapters[1].contentMarkdown.includes('https://example.com/ok'));
  assert.ok(ao3Server.chapters[1].contentMarkdown.includes('https://example.com/pic.png'));

  const ao3Locked = parseServerHtml(
    `<html><body><div class="locked"><p>This work is only available to registered users.</p></div></body></html>`,
    'https://archiveofourown.org/works/2?view_full_work=true&view_adult=true',
  );
  assert.equal(ao3Locked.isAo3, true);
  assert.equal(ao3Locked.isLocked, true);
  assert.equal(ao3Locked.chapters.length, 0);

  const ao3Adult = parseServerHtml(
    `<html><body><p class="caution">This work could have adult content.</p><a href="/works/3?view_adult=true">Proceed</a></body></html>`,
    'https://archiveofourown.org/works/3?view_full_work=true',
  );
  assert.equal(ao3Adult.isAo3, true);
  assert.equal(ao3Adult.isAdultConsent, true);
  assert.equal(ao3Adult.isLocked, false);
  assert.equal(ao3Adult.chapters.length, 0);

  const genericArticle = parseServerHtml(
    `<html><head>
      <meta property="og:title" content="Deep Focus Notes" />
      <meta name="author" content="Aris" />
    </head><body>
      <nav>Top menu noise</nav>
      <aside>Sidebar ads</aside>
      <article>
        <p>Readable body paragraph.</p>
        <iframe src="https://evil.example"></iframe>
        <svg><script>alert(9)</script></svg>
      </article>
      <footer>Copyright noise</footer>
    </body></html>`,
    'https://blog.example.com/focus',
  );
  assert.equal(genericArticle.isAo3, false);
  assert.equal(genericArticle.title, 'Deep Focus Notes');
  assert.equal(genericArticle.author, 'Aris');
  assert.equal(genericArticle.chapters.length, 1);
  assert.ok(genericArticle.chapters[0].contentMarkdown.includes('Readable body paragraph.'));
  assert.ok(!genericArticle.chapters[0].contentMarkdown.includes('Top menu noise'));
  assert.ok(!genericArticle.chapters[0].contentMarkdown.includes('Sidebar ads'));
  assert.ok(!genericArticle.chapters[0].contentMarkdown.includes('Copyright noise'));

  const sanitizedFrag = sanitizeServerHtml(
    `<div style="color:red" onclick="boom()"><script>bad()</script><svg><path/></svg><a href="vbscript:evil()">link</a><img src="javascript:alert(1)" alt="x" /><span data-foo="bar">clean</span></div>`,
  );
  assert.ok(!/<script|<svg|onclick|style=|vbscript:|javascript:|data-foo/i.test(sanitizedFrag));
  assert.ok(sanitizedFrag.includes('clean'));
  assert.equal(isCloudflareChallenge('<html><title>Just a moment...</title></html>'), true);
  assert.equal(isCloudflareChallenge('<html><body>Normal page</body></html>'), false);
  console.log('PASS 9: Cheerio server-html-parser (AO3, locked, adult-consent, generic, XSS)');

  // 10. Retry behavior on transient 525 + Chrome headers + 404/429 non-retry
  const sleeps: number[] = [];
  let attempts525 = 0;
  let seenHeaders: Headers | null = null;
  const retried = await safeFetchHtml('https://archiveofourown.org/works/98922976?view_full_work=true&view_adult=true', {
    lookupFn: async () => ['93.184.216.34'],
    sleepFn: async (ms) => {
      sleeps.push(ms);
    },
    fetchImpl: async (_input, init) => {
      attempts525 += 1;
      seenHeaders = new Headers(init?.headers);
      if (attempts525 < 3) {
        return new Response('SSL handshake failed', { status: 525 });
      }
      return new Response('<html><body>ok</body></html>', { status: 200 });
    },
  });
  assert.equal(attempts525, 3, 'Should retry transient 525 up to 3 attempts');
  assert.deepEqual(sleeps, [1500, 3000], 'Should use 1500ms, 3000ms backoff');
  assert.equal(retried.status, 200);
  assert.ok(seenHeaders !== null);
  const hdrs = seenHeaders as Headers;
  assert.match(hdrs.get('user-agent') ?? '', /Chrome\/131/);
  assert.equal(hdrs.get('referer'), 'https://archiveofourown.org/');

  for (const status of [403, 404, 429] as const) {
    let attempts = 0;
    const res = await safeFetchHtml('https://example.com/resource', {
      lookupFn: async () => ['93.184.216.34'],
      sleepFn: async () => {
        throw new Error(`Must not retry HTTP ${status}`);
      },
      fetchImpl: async () => {
        attempts += 1;
        return new Response('error', { status });
      },
    });
    assert.equal(attempts, 1, `Must not retry HTTP ${status}`);
    assert.equal(res.status, status);
    assert.equal(res.html, '');
  }
  console.log('PASS 10: Transient 525 retry, Chrome headers, AO3 Referer & 403/404/429 non-retry');

  // 11. Pass 16A: 14 cover re-exports, Retry-After surfacing, exported AO3 helpers
  assert.equal(COVER_ACCENTS.length, 14);
  assert.equal(Object.keys(COVER_ACCENT_HEX).length, 14);
  assert.equal(getCoverColors('#3B5B6E').body, '#3B5B6E');
  assert.equal(typeof extractAo3Chapters, 'function');
  assert.deepEqual(
    parseAo3ChaptersMeta('<dd class="chapters">3/10</dd>'),
    { published: 3, expected: 10, isComplete: false },
  );
  assert.equal(parseRetryAfterHeader('420'), 420);
  const rateRes = await safeFetchHtml('https://archiveofourown.org/works/1/navigate', {
    lookupFn: async () => ['93.184.216.34'],
    fetchImpl: async () =>
      new Response('rate limited', { status: 429, headers: { 'retry-after': '180' } }),
  });
  assert.equal(rateRes.status, 429);
  assert.equal(rateRes.retryAfterSeconds, 180);
  console.log('PASS 11: 14 cover presets re-export, Retry-After & AO3 chapter meta helper');

  console.log('ALL IMPORT & SECURITY SELF-CHECKS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
