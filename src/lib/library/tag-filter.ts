import type { LibraryItem } from '@/lib/types';

export type LibraryStatusFilter = 'all' | 'reading' | 'bookmarked';
export type TagMatchMode = 'all' | 'any';

export interface TagFacet {
  tag: string;
  /** Matching count under current statusFilter (contextual facet count). */
  count: number;
  /** Global count across all non-deleted books. */
  totalCount: number;
  selected: boolean;
}

export interface LibraryFilterInput {
  statusFilter: LibraryStatusFilter;
  query: string;
  selectedTags: readonly string[];
  matchMode: TagMatchMode;
}

export function matchesStatusFilter(
  doc: Pick<LibraryItem, 'isBookmarked' | 'scrollProgress'>,
  statusFilter: LibraryStatusFilter,
): boolean {
  if (statusFilter === 'reading') {
    return doc.scrollProgress > 0 && doc.scrollProgress < 1;
  }
  if (statusFilter === 'bookmarked') {
    return doc.isBookmarked;
  }
  return true;
}

/** Composable intersection: status AND query AND tags (matchMode 'all' | 'any'). */
export function filterLibraryDocs<
  T extends Pick<
    LibraryItem,
    'title' | 'author' | 'tags' | 'isBookmarked' | 'scrollProgress'
  >,
>(docs: readonly T[], filter: LibraryFilterInput): T[] {
  const needle = filter.query.trim().toLowerCase();
  const selectedTags = filter.selectedTags;

  return docs.filter((doc) => {
    if (!matchesStatusFilter(doc, filter.statusFilter)) {
      return false;
    }

    if (selectedTags.length > 0) {
      const docTagSet = new Set(doc.tags);
      if (filter.matchMode === 'all') {
        for (const tag of selectedTags) {
          if (!docTagSet.has(tag)) return false;
        }
      } else {
        let matchedAny = false;
        for (const tag of selectedTags) {
          if (docTagSet.has(tag)) {
            matchedAny = true;
            break;
          }
        }
        if (!matchedAny) return false;
      }
    }

    if (!needle) return true;

    const inTitle = doc.title.toLowerCase().includes(needle);
    const inAuthor = (doc.author ?? '').toLowerCase().includes(needle);
    const inTags = doc.tags.some((t) => t.toLowerCase().includes(needle));
    return inTitle || inAuthor || inTags;
  });
}

/**
 * Computes contextual facet counts against `statusFilter`, sorted by:
 * (1) selected desc, (2) contextual count desc, (3) alphabetical asc.
 */
export function computeTagFacets(
  docs: readonly Pick<LibraryItem, 'tags' | 'isBookmarked' | 'scrollProgress'>[],
  statusFilter: LibraryStatusFilter,
  selectedTags: readonly string[],
): TagFacet[] {
  const selectedSet = new Set(selectedTags);
  const map = new Map<string, { count: number; totalCount: number }>();

  for (const tag of selectedSet) {
    map.set(tag, { count: 0, totalCount: 0 });
  }

  for (const doc of docs) {
    const inStatus = matchesStatusFilter(doc, statusFilter);
    const uniqueDocTags = new Set(doc.tags);
    for (const tag of uniqueDocTags) {
      const entry = map.get(tag) ?? { count: 0, totalCount: 0 };
      entry.totalCount += 1;
      if (inStatus) {
        entry.count += 1;
      }
      map.set(tag, entry);
    }
  }

  const facets: TagFacet[] = [];
  for (const [tag, counts] of map.entries()) {
    facets.push({
      tag,
      count: counts.count,
      totalCount: counts.totalCount,
      selected: selectedSet.has(tag),
    });
  }

  facets.sort((a, b) => {
    if (a.selected !== b.selected) return a.selected ? -1 : 1;
    if (a.count !== b.count) return b.count - a.count;
    return a.tag.localeCompare(b.tag);
  });

  return facets;
}

/**
 * Filters facets by search query; when query is empty, caps rendered items at `maxUnfiltered` (80)
 * while guaranteeing all selected tags remain visible.
 */
export function getVisibleTagFacets(
  facets: readonly TagFacet[],
  searchQuery: string,
  maxUnfiltered = 80,
): {
  items: TagFacet[];
  totalCount: number;
  truncated: boolean;
  popularQuickPicks: TagFacet[];
} {
  const needle = searchQuery.trim().toLowerCase();
  const limit = Math.max(1, maxUnfiltered);

  if (!needle) {
    const popularQuickPicks =
      facets.length > 8
        ? [...facets]
            .sort((a, b) => {
              if (a.count !== b.count) return b.count - a.count;
              return a.tag.localeCompare(b.tag);
            })
            .slice(0, 6)
        : [];

    if (facets.length <= limit) {
      return {
        items: facets.slice(),
        totalCount: facets.length,
        truncated: false,
        popularQuickPicks,
      };
    }

    const selected = facets.filter((f) => f.selected);
    const unselected = facets.filter((f) => !f.selected);
    const remainingSlots = Math.max(0, limit - selected.length);
    const items = [...selected, ...unselected.slice(0, remainingSlots)];

    return {
      items,
      totalCount: facets.length,
      truncated: items.length < facets.length,
      popularQuickPicks,
    };
  }

  const matched = facets.filter((f) => f.tag.toLowerCase().includes(needle));
  const items = matched.slice(0, limit);
  return {
    items,
    totalCount: matched.length,
    truncated: matched.length > limit,
    popularQuickPicks: [],
  };
}
