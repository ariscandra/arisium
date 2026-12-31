import assert from 'node:assert/strict';
import {
  computeTagFacets,
  filterLibraryDocs,
  getVisibleTagFacets,
  matchesStatusFilter,
} from '@/lib/library/tag-filter';

interface MockDoc {
  id: string;
  title: string;
  author: string | null;
  tags: string[];
  isBookmarked: boolean;
  scrollProgress: number;
}

const SAMPLE_DOCS: MockDoc[] = [
  {
    id: '1',
    title: 'Lanterns Over Harbor',
    author: 'E. Vance',
    tags: ['fantasy', 'slow-burn', 'completed'],
    isBookmarked: true,
    scrollProgress: 0.45,
  },
  {
    id: '2',
    title: 'Midnight Almanac',
    author: 'K. Sato',
    tags: ['fantasy', 'angst'],
    isBookmarked: true,
    scrollProgress: 0,
  },
  {
    id: '3',
    title: 'Linear Algebra Notes',
    author: 'Strang',
    tags: ['study', 'math', 'study'], // intentional duplicate to verify per-doc dedupe
    isBookmarked: false,
    scrollProgress: 0.25,
  },
  {
    id: '4',
    title: 'Winter Letters',
    author: 'M. Hale',
    tags: ['slow-burn', 'completed'],
    isBookmarked: false,
    scrollProgress: 1,
  },
  {
    id: '5',
    title: 'Starfall Archive',
    author: 'R. Chen',
    tags: ['sci-fi', 'slow-burn'],
    isBookmarked: true,
    scrollProgress: 0.72,
  },
];

function checkComposableFiltering() {
  assert.equal(matchesStatusFilter(SAMPLE_DOCS[0], 'all'), true);
  assert.equal(matchesStatusFilter(SAMPLE_DOCS[0], 'reading'), true);
  assert.equal(matchesStatusFilter(SAMPLE_DOCS[1], 'reading'), false);
  assert.equal(matchesStatusFilter(SAMPLE_DOCS[3], 'reading'), false);
  assert.equal(matchesStatusFilter(SAMPLE_DOCS[1], 'bookmarked'), true);
  assert.equal(matchesStatusFilter(SAMPLE_DOCS[2], 'bookmarked'), false);

  // bookmarked + ['fantasy', 'slow-burn'] with matchMode 'all' -> only doc 1
  const allMatch = filterLibraryDocs(SAMPLE_DOCS, {
    statusFilter: 'bookmarked',
    query: '',
    selectedTags: ['fantasy', 'slow-burn'],
    matchMode: 'all',
  });
  assert.deepEqual(
    allMatch.map((d) => d.id),
    ['1'],
  );

  // bookmarked + ['fantasy', 'slow-burn'] with matchMode 'any' -> docs 1, 2, 5
  const anyMatch = filterLibraryDocs(SAMPLE_DOCS, {
    statusFilter: 'bookmarked',
    query: '',
    selectedTags: ['fantasy', 'slow-burn'],
    matchMode: 'any',
  });
  assert.deepEqual(
    anyMatch.map((d) => d.id),
    ['1', '2', '5'],
  );

  // Composable status + query + tags
  const withQuery = filterLibraryDocs(SAMPLE_DOCS, {
    statusFilter: 'bookmarked',
    query: 'chen',
    selectedTags: ['slow-burn'],
    matchMode: 'all',
  });
  assert.deepEqual(
    withQuery.map((d) => d.id),
    ['5'],
  );

  // Reading status excludes completed (1.0) and unread (0)
  const readingSlowBurn = filterLibraryDocs(SAMPLE_DOCS, {
    statusFilter: 'reading',
    query: '',
    selectedTags: ['slow-burn'],
    matchMode: 'all',
  });
  assert.deepEqual(
    readingSlowBurn.map((d) => d.id),
    ['1', '5'],
  );
}

function checkContextualFacetsAndSorting() {
  const bookmarkedFacets = computeTagFacets(SAMPLE_DOCS, 'bookmarked', [
    'study',
  ]);

  // Selected tag ('study') must sort first even when its contextual count is 0
  assert.equal(bookmarkedFacets[0]?.tag, 'study');
  assert.equal(bookmarkedFacets[0]?.selected, true);
  assert.equal(bookmarkedFacets[0]?.count, 0);
  // Deduplicated per doc: doc 3 had ['study', 'math', 'study'] -> totalCount must be 1
  assert.equal(bookmarkedFacets[0]?.totalCount, 1);

  // Next highest contextual counts among bookmarked docs: fantasy (2), slow-burn (2) -> alphabetical tie-breaker
  assert.equal(bookmarkedFacets[1]?.tag, 'fantasy');
  assert.equal(bookmarkedFacets[1]?.count, 2);
  assert.equal(bookmarkedFacets[2]?.tag, 'slow-burn');
  assert.equal(bookmarkedFacets[2]?.count, 2);

  // Count = 1 ties sorted alphabetically: angst, completed, sci-fi
  const countOneTags = bookmarkedFacets
    .filter((f) => !f.selected && f.count === 1)
    .map((f) => f.tag);
  assert.deepEqual(countOneTags, ['angst', 'completed', 'sci-fi']);

  // Count = 0 unselected tag ('math') remains present at bottom with totalCount = 1
  const mathFacet = bookmarkedFacets.find((f) => f.tag === 'math');
  assert.ok(mathFacet, 'Expected zero-contextual-count tag to remain in facets');
  assert.equal(mathFacet.count, 0);
  assert.equal(mathFacet.totalCount, 1);

  // Under 'all' status, slow-burn has count 3 and is first when nothing is selected
  const allFacets = computeTagFacets(SAMPLE_DOCS, 'all', []);
  assert.equal(allFacets[0]?.tag, 'slow-burn');
  assert.equal(allFacets[0]?.count, 3);
}

function check250TagStressTest() {
  const docs: MockDoc[] = [];
  for (let i = 0; i < 250; i += 1) {
    const tag = `tag-${String(i).padStart(3, '0')}`;
    // Give early tags higher frequency and tag-249 frequency 1
    const copies = i < 10 ? 20 - i : 1;
    for (let c = 0; c < copies; c += 1) {
      docs.push({
        id: `${i}-${c}`,
        title: `Work ${i}-${c}`,
        author: null,
        tags: [tag],
        isBookmarked: i % 2 === 0,
        scrollProgress: 0.5,
      });
    }
  }

  // Select two low-frequency tail tags (tag-248, tag-249)
  const facets = computeTagFacets(docs, 'all', ['tag-248', 'tag-249']);
  assert.equal(facets.length, 250);

  const unfiltered = getVisibleTagFacets(facets, '', 80);
  assert.equal(unfiltered.truncated, true);
  assert.equal(unfiltered.totalCount, 250);
  assert.equal(unfiltered.items.length, 80);
  assert.equal(unfiltered.popularQuickPicks.length, 6);
  assert.equal(unfiltered.popularQuickPicks[0]?.tag, 'tag-000');

  // Selected tail tags must be guaranteed visible in the capped 80-item window
  const visibleTagNames = new Set(unfiltered.items.map((f) => f.tag));
  assert.equal(visibleTagNames.has('tag-248'), true);
  assert.equal(visibleTagNames.has('tag-249'), true);

  // Search query scans all 250 tags instantaneously and suppresses popular strip
  const searchResult = getVisibleTagFacets(facets, 'tag-249', 80);
  assert.equal(searchResult.popularQuickPicks.length, 0);
  assert.equal(searchResult.truncated, false);
  assert.equal(searchResult.totalCount, 1);
  assert.deepEqual(
    searchResult.items.map((f) => f.tag),
    ['tag-249'],
  );
}

checkComposableFiltering();
checkContextualFacetsAndSorting();
check250TagStressTest();

console.log(
  'self-check-library-tags: OK (composable filter, contextual facets, sorting, and 250-tag stress test passed)',
);
