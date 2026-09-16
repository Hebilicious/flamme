/**
 * Sprite preloading: the list knows the sprite of every row it has loaded, including the rows that
 * are still below the fold, so the browser can fetch and decode them *before* the row scrolls into
 * the viewport. Without this a fast scroll lands on rows whose `<img>` was created in the same frame,
 * and the reader sees empty sprite panels fill in one by one.
 *
 * Three things make it cheap and bounded:
 *
 * - the registry de-duplicates by URL and holds a bounded number of entries, so the whole dex cannot
 *   be pulled into memory by a long fling (the cap is what keeps a 1025-sprite fling from becoming a
 *   40 MB leak);
 * - it runs **in order with bounded concurrency** ({@link MAX_IN_FLIGHT}), so a speculative warm can
 *   never occupy the browser's six connections per origin and leave the sprite the reader is actually
 *   looking at waiting behind a tail of rows they have already passed;
 * - {@link preloadWindow} **replaces** the window it was given before: a fling hands over a new range
 *   every frame, and the rows the reader has scrolled past are dropped from the queue rather than
 *   fetched ahead of the rows now on screen.
 *
 * It never calls `.decode()` itself: an `Image` whose `src` is set is fetched, decoded and cached by
 * the browser, and forcing dozens of simultaneous decodes would block the main thread. The `decode()`
 * that matters is the one {@link Sprite} awaits on the visible image.
 *
 * The service worker's sprite strategy (cache-first, `public/sw.js`) is what makes the second visit
 * free: a preloaded sprite comes from the cache with no request at all.
 */

/**
 * How many sprites the registry may hold: queued plus started.
 *
 * The cap is small on purpose. A live `HTMLImageElement` keeps its request alive (or its bitmap
 * decoded), so a registry that holds hundreds of them keeps hundreds of speculative requests in the
 * browser's queue — and a reader who flings past 400 species leaves 400 requests for species they
 * have already scrolled past competing with the twenty sprites they are actually looking at. Forty
 * eight covers the window and both preload ranges with room to spare.
 */
const REGISTRY_LIMIT = 48;

/**
 * How many sprite requests the registry may have in flight at once.
 *
 * The browser opens six connections per origin, and the rows' own `<img>` elements (the sprites the
 * reader can see) are marked `fetchpriority="high"`. Six speculative requests is the whole budget:
 * more than that and the visible sprites wait behind them.
 */
const MAX_IN_FLIGHT = 6;

/** The started images, oldest first, so eviction is a `Map` iteration order away. */
const live = new Map<string, HTMLImageElement>();

/** The URLs waiting for a connection, in the order they were asked for. */
let queue: string[] = [];

/** How many of the queue's URLs have an `Image` fetching right now. */
let inFlight = 0;

/** How many speculative requests have been dropped because the window moved on. */
let dropped = 0;

/** A URL the registry can use: `Image` exists (not a test environment) and the URL is real. */
function usable(url: string | null | undefined): url is string {
  return url !== null && url !== undefined && url !== '' && typeof Image !== 'undefined';
}

/** How many sprites the registry holds: started plus queued. */
function held(): number {
  return live.size + queue.length;
}

/** Warns one URL: an image with a low fetch priority, and no `decode()` of ours. */
function start(url: string): void {
  const image = new Image();
  image.decoding = 'async';
  // A preload is speculative by definition: the browser must be able to fetch the sprite the reader
  // is *looking at* first, and the rows' own images are marked `fetchpriority="high"`.
  image.fetchPriority = 'low';
  inFlight += 1;
  const release = (): void => {
    inFlight -= 1;
    pump();
  };
  image.addEventListener('load', release);
  image.addEventListener('error', release);
  image.src = url;
  live.set(url, image);
}

/** Starts as many queued URLs as the concurrency budget allows, in order. */
function pump(): void {
  while (inFlight < MAX_IN_FLIGHT && queue.length > 0) {
    const url = queue.shift();
    if (url === undefined || live.has(url)) {
      continue;
    }
    start(url);
  }
}

/** Forgets one entry so a newer sprite fits under {@link REGISTRY_LIMIT}. */
function makeRoom(): void {
  // The oldest queued URL first: the queue is in dex order, so it is the row furthest behind the
  // reader's viewport. Only when nothing is waiting is a held image dropped.
  if (queue.length > 0) {
    queue.shift();
    dropped += 1;
    return;
  }
  const oldest = live.keys().next();
  if (!oldest.done) {
    live.delete(oldest.value);
  }
}

/** Appends one URL to the queue, creating room and skipping what is already held. */
function enqueue(url: string): void {
  if (live.has(url) || queue.includes(url)) {
    return;
  }
  while (held() >= REGISTRY_LIMIT) {
    makeRoom();
  }
  queue.push(url);
  pump();
}

/**
 * Warms one sprite. Idempotent per URL; a browser without `Image` (a test environment) is a no-op.
 *
 * This is the one-off warm (a hovered row's page, a species screen's neighbours). It appends, and is
 * never dropped by a later window.
 */
export function preloadSprite(url: string | null | undefined): void {
  if (!usable(url)) {
    return;
  }
  enqueue(url);
}

/** Warms a batch, in order; used by the species screen's neighbours. */
export function preloadSprites(urls: Iterable<string | null | undefined>): void {
  for (const url of urls) {
    preloadSprite(url);
  }
}

/**
 * Warms exactly this window, in order.
 *
 * The list calls this with the rows around the viewport on every scroll step. The window **replaces**
 * the pending queue: a fling hands over a new range every frame, and the rows the reader has already
 * passed must not stay queued ahead of the rows now on screen — that queue is what made a fling
 * request a hundred sprites the reader would never look at. Entries already fetching are left to
 * finish (they are at most {@link MAX_IN_FLIGHT}), and everything already held is skipped.
 */
export function preloadWindow(urls: Iterable<string | null | undefined>): void {
  const wanted: string[] = [];
  for (const url of urls) {
    if (usable(url) && !wanted.includes(url)) {
      wanted.push(url);
    }
  }
  const keep = new Set(wanted);
  dropped += queue.filter((url) => !keep.has(url)).length;
  queue = [];
  for (const url of wanted) {
    enqueue(url);
  }
}

/** How many sprites the registry holds: started plus queued; the test seam for the bound. */
export function preloadedSpriteCount(): number {
  return held();
}

/** How many speculative requests a moving window has dropped; reported by the browser check. */
export function droppedSpriteCount(): number {
  return dropped;
}

/** Drops every held sprite. Tests use it so one case cannot warm another. */
export function resetPreloadedSprites(): void {
  live.clear();
  queue = [];
  inFlight = 0;
  dropped = 0;
}
