/**
 * Sprite preloading: the list knows the sprite of every row it has loaded, including the rows that
 * are still below the fold, so the browser can fetch and decode them *before* the row scrolls into
 * the viewport. Without this a fast scroll lands on rows whose `<img>` was created in the same frame,
 * and the reader sees empty sprite panels fill in one by one.
 *
 * Two things make it cheap and bounded:
 *
 * - the registry de-duplicates by URL and keeps a bounded number of live `HTMLImageElement`s, so the
 *   decoded bitmaps stay in the browser's memory cache while the reader scrolls around, and the
 *   whole dex cannot be pulled into memory by a long fling (the cap is what keeps a 1025-sprite fling
 *   from becoming a 40 MB leak);
 * - it never calls `.decode()` itself: an `Image` whose `src` is set is fetched, decoded and cached
 *   by the browser, and forcing 240 simultaneous decodes would block the main thread. The `decode()`
 *   that matters is the one {@link Sprite} awaits on the visible image.
 *
 * The service worker's sprite strategy (cache-first, `public/sw.js`) is what makes the second visit
 * free: a preloaded sprite comes from the cache with no request at all.
 */

/**
 * How many decoded sprites to keep alive.
 *
 * The cap is small on purpose. A live `HTMLImageElement` keeps its request alive (or its bitmap
 * decoded), so a registry that holds hundreds of them keeps hundreds of speculative requests in the
 * browser's queue — and a reader who flings past 400 species leaves 400 requests for species they
 * have already scrolled past competing with the twenty sprites they are actually looking at. Forty
 * eight covers the window and both preload ranges with room to spare; anything older is dropped so
 * the browser can forget it.
 */
const LIVE_LIMIT = 48;

/** The live images, oldest first, so eviction is a `Map` iteration order away. */
const live = new Map<string, HTMLImageElement>();

/**
 * Warms one sprite. Idempotent per URL; a browser without `Image` (a test environment) is a no-op.
 */
export function preloadSprite(url: string | null | undefined): void {
  if (url === null || url === undefined || url === '' || typeof Image === 'undefined') {
    return;
  }
  if (live.has(url)) {
    return;
  }
  const image = new Image();
  image.decoding = 'async';
  // A preload is speculative by definition: the browser must be able to fetch the sprite the reader
  // is *looking at* first, and the rows' own images are marked `fetchpriority="high"`. Without this a
  // jump to the far end of the dex queued the visible sprites behind a dozen speculative ones on the
  // same six connections, and the panels stayed empty for most of a second.
  image.fetchPriority = 'low';
  image.src = url;
  live.set(url, image);
  if (live.size > LIVE_LIMIT) {
    const oldest = live.keys().next();
    if (!oldest.done) {
      live.delete(oldest.value);
    }
  }
}

/** Warms a batch, in order; used by the list window and by the species screen's neighbours. */
export function preloadSprites(urls: Iterable<string | null | undefined>): void {
  for (const url of urls) {
    preloadSprite(url);
  }
}

/** How many sprites are currently held; the test seam for the bounded registry. */
export function preloadedSpriteCount(): number {
  return live.size;
}

/** Drops every held sprite. Tests use it so one case cannot warm another. */
export function resetPreloadedSprites(): void {
  live.clear();
}
