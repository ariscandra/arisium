const READER_ROUTE_RE = /^\/library\/[^/]+\/read(?:\/|$)/;
const BOOK_INDEX_ROUTE_RE = /^\/library\/([^/]+)\/?$/;
const BOOK_ID_PATH_RE = /^\/library\/([^/]+)(?:\/|$)/;
const NOTES_STUDIO_ROUTE_RE = /^\/notes\/[^/]+(?:\/|$)/;

export function isReaderRoute(pathname: string): boolean {
  return READER_ROUTE_RE.test(pathname);
}

export function isBookIndexRoute(pathname: string): boolean {
  return BOOK_INDEX_ROUTE_RE.test(pathname);
}

export function extractBookIdFromPath(pathname: string): string | null {
  const match = pathname.match(BOOK_ID_PATH_RE);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function isNotesStudioRoute(pathname: string): boolean {
  return NOTES_STUDIO_ROUTE_RE.test(pathname);
}
