import dns from 'node:dns/promises';
import net from 'node:net';

export const MAX_FETCH_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_REDIRECT_HOPS = 5;
export const FETCH_TIMEOUT_MS = 25_000;
const MAX_RETRY_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = [1500, 3000] as const;

const CHROME_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class SsrfError extends Error {
  public readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'SsrfError';
    this.status = status;
  }
}

export type DnsLookupFn = (hostname: string) => Promise<string[]>;

async function defaultLookupAll(hostname: string): Promise<string[]> {
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => r.address);
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0], nums[1], nums[2], nums[3]];
}

function isBlockedIpv4(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224 && a <= 239) return true; // 224.0.0.0/4 multicast
  if (a >= 240) return true; // 240.0.0.0/4 reserved
  return false;
}

function expandIpv6Groups(raw: string): number[] | null {
  const withoutZone = raw.split('%')[0]?.trim().toLowerCase() ?? '';
  if (!withoutZone) return null;

  // Handle dotted IPv4 tail (e.g. ::ffff:127.0.0.1)
  let ipv6Text = withoutZone;
  const lastColon = ipv6Text.lastIndexOf(':');
  if (lastColon !== -1 && ipv6Text.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4Octets(ipv6Text.slice(lastColon + 1));
    if (!v4) return null;
    const high = ((v4[0] << 8) | v4[1]).toString(16);
    const low = ((v4[2] << 8) | v4[3]).toString(16);
    ipv6Text = `${ipv6Text.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = ipv6Text.split('::');
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      out.push(parseInt(token, 16));
    }
    return out;
  };

  const left = parseSide(halves[0]);
  const right = halves.length === 2 ? parseSide(halves[1]) : [];
  if (!left || !right) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isBlockedIp(rawIp: string): boolean {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  const family = net.isIP(cleaned);

  if (family === 4) {
    const octets = parseIpv4Octets(cleaned);
    return !octets || isBlockedIpv4(octets);
  }

  if (family === 6) {
    const groups = expandIpv6Groups(cleaned);
    if (!groups) return true;

    const allZero = groups.every((g) => g === 0);
    if (allZero) return true; // ::

    const isLoopback =
      groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
    if (isLoopback) return true; // ::1

    const first = groups[0];
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast

    // IPv4-mapped IPv6 ::ffff:a.b.c.d or ::ffff:7f00:1
    const isIpv4Mapped =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0xffff;
    if (isIpv4Mapped) {
      const octets: [number, number, number, number] = [
        (groups[6] >> 8) & 0xff,
        groups[6] & 0xff,
        (groups[7] >> 8) & 0xff,
        groups[7] & 0xff,
      ];
      return isBlockedIpv4(octets);
    }

    // Also block deprecated IPv4-compatible IPv6 ::a.b.c.d
    const isIpv4Compatible =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0;
    if (isIpv4Compatible) {
      const octets: [number, number, number, number] = [
        (groups[6] >> 8) & 0xff,
        groups[6] & 0xff,
        (groups[7] >> 8) & 0xff,
        groups[7] & 0xff,
      ];
      return isBlockedIpv4(octets);
    }

    return false;
  }

  // Fallback check if input looks like an unnormalized IPv4-mapped IPv6 string
  const groups = expandIpv6Groups(cleaned);
  if (groups) {
    return isBlockedIp(
      groups.map((g) => g.toString(16)).join(':'),
    );
  }

  return true;
}

export async function assertSafeUrl(
  rawUrl: string,
  lookupFn: DnsLookupFn = defaultLookupAll,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SsrfError('Enter a valid URL starting with https://.', 400);
  }

  if (parsed.protocol !== 'https:') {
    throw new SsrfError('Only https:// URLs are supported for direct fetching.', 400);
  }

  if (parsed.username || parsed.password) {
    throw new SsrfError('URLs with embedded credentials are not allowed.', 400);
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost')) {
    throw new SsrfError('This destination address is not allowed.', 400);
  }

  if (net.isIP(host) !== 0) {
    if (isBlockedIp(host)) {
      throw new SsrfError('This destination address is not allowed.', 400);
    }
    return parsed;
  }

  let addresses: string[];
  try {
    addresses = await lookupFn(host);
  } catch {
    throw new SsrfError('Could not resolve that hostname.', 400);
  }

  if (addresses.length === 0) {
    throw new SsrfError('Could not resolve that hostname.', 400);
  }

  for (const addr of addresses) {
    if (isBlockedIp(addr)) {
      throw new SsrfError('This destination address is not allowed.', 400);
    }
  }

  return parsed;
}

export interface SafeFetchOptions {
  fetchImpl?: typeof fetch;
  lookupFn?: DnsLookupFn;
  sleepFn?: (ms: number) => Promise<void>;
  maxBytes?: number;
  maxRedirects?: number;
  timeoutMs?: number;
}

export interface SafeFetchResult {
  html: string;
  finalUrl: string;
  status: number;
  contentType: string;
  retryAfterSeconds?: number;
}

const MAX_RETRY_AFTER_SECONDS = 86_400;

export function parseRetryAfterHeader(
  headerValue: string | null | undefined,
  nowMs = Date.now(),
): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
    return Math.min(MAX_RETRY_AFTER_SECONDS, seconds);
  }

  const parsedDate = Date.parse(trimmed);
  if (!Number.isFinite(parsedDate)) return undefined;
  const deltaSeconds = Math.ceil((parsedDate - nowMs) / 1000);
  if (deltaSeconds <= 0) return undefined;
  return Math.min(MAX_RETRY_AFTER_SECONDS, deltaSeconds);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 525 || status === 502 || status === 503 || status === 504;
}

function isRetryableNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
  const code = (err as { code?: unknown; cause?: { code?: unknown } }).code
    ?? (err as { cause?: { code?: unknown } }).cause?.code;
  if (
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'ENOTFOUND'
  ) {
    return true;
  }
  const msg = err.message.toUpperCase();
  return (
    msg.includes('ETIMEDOUT') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ENOTFOUND') ||
    msg.includes('TIMEOUT')
  );
}

function buildRequestHeaders(targetUrl: string): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': CHROME_USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Upgrade-Insecure-Requests': '1',
  };
  try {
    const host = new URL(targetUrl).hostname.toLowerCase();
    if (host === 'archiveofourown.org' || host.endsWith('.archiveofourown.org')) {
      headers.Referer = 'https://archiveofourown.org/';
    }
  } catch {
    // Ignore malformed URL here; assertSafeUrl already validated it.
  }
  return headers;
}

export async function safeFetchHtml(
  rawUrl: string,
  options?: SafeFetchOptions,
): Promise<SafeFetchResult> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const lookupFn = options?.lookupFn ?? defaultLookupAll;
  const sleepFn = options?.sleepFn ?? defaultSleep;
  const maxBytes = options?.maxBytes ?? MAX_FETCH_BYTES;
  const maxRedirects = options?.maxRedirects ?? MAX_REDIRECT_HOPS;
  const timeoutMs = options?.timeoutMs ?? FETCH_TIMEOUT_MS;

  let currentUrl = (await assertSafeUrl(rawUrl, lookupFn)).toString();

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    let response: Response | null = null;
    let lastNetworkError: unknown = null;

    for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt += 1) {
      try {
        response = await fetchImpl(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
          headers: buildRequestHeaders(currentUrl),
        });
        lastNetworkError = null;
      } catch (err) {
        if (err instanceof SsrfError) throw err;
        lastNetworkError = err;
        if (attempt < MAX_RETRY_ATTEMPTS && isRetryableNetworkError(err)) {
          await sleepFn(RETRY_BACKOFF_MS[attempt - 1] ?? 3000);
          continue;
        }
        throw err;
      }

      if (isRetryableStatus(response.status) && attempt < MAX_RETRY_ATTEMPTS) {
        await response.body?.cancel().catch(() => {});
        await sleepFn(RETRY_BACKOFF_MS[attempt - 1] ?? 3000);
        continue;
      }
      break;
    }

    if (!response) {
      throw lastNetworkError ?? new SsrfError('Could not fetch that URL.', 502);
    }

    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      if (hop >= maxRedirects) {
        throw new SsrfError('Too many redirects while fetching that URL.', 400);
      }
      const location = response.headers.get('location');
      if (!location) {
        throw new SsrfError('Redirect response was missing a Location header.', 400);
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = (await assertSafeUrl(nextUrl, lookupFn)).toString();
      continue;
    }

    if (
      response.status === 403 ||
      response.status === 404 ||
      response.status === 429 ||
      isRetryableStatus(response.status)
    ) {
      await response.body?.cancel().catch(() => {});
      const retryAfterSeconds =
        response.status === 429
          ? parseRetryAfterHeader(response.headers.get('retry-after'))
          : undefined;
      return {
        html: '',
        finalUrl: currentUrl,
        status: response.status,
        contentType: response.headers.get('content-type') ?? '',
        ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      };
    }

    if (!response.ok) {
      throw new SsrfError(`Remote site returned HTTP ${response.status}.`, 502);
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > maxBytes) {
        await response.body?.cancel().catch(() => {});
        throw new SsrfError('Page exceeds the 5 MB import size limit.', 413);
      }
    }

    if (!response.body) {
      return {
        html: '',
        finalUrl: currentUrl,
        status: response.status,
        contentType: response.headers.get('content-type') ?? '',
      };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new SsrfError('Page exceeds the 5 MB import size limit.', 413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const html = new TextDecoder('utf-8').decode(combined);
    return {
      html,
      finalUrl: currentUrl,
      status: response.status,
      contentType: response.headers.get('content-type') ?? '',
    };
  }

  throw new SsrfError('Too many redirects while fetching that URL.', 400);
}
