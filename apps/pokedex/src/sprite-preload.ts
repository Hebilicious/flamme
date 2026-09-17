/**
 * Sprite preloading: the list knows the sprite of every row it has loaded, including the rows that
 * are still below the fold, so the browser can fetch and decode them *before* the row scrolls into
 * the viewport. Without this a fast scroll lands on rows whose `<img>` was created in the same frame,
 * and the reader sees empty sprite panels fill in one by one.
 *
 * The whole sprite set is 1.93 MB across 2051 files (about 990 B each), which is small enough to
 * solve properly rather than approximately, so the registry works in three tiers:
 *
 * - {@link preloadSprite} / {@link preloadSprites} — the **urgent** warms: a hovered row's page, a
 *   species screen's neighbours, the evolution chain. A handful of URLs, drained first.
 * - {@link preloadWindow} — the **scroll window**: the rows the reader is moving towards, replaced
 *   whenever the window moves. The list hands it a few hundred rows in the direction of travel and a
 *   smaller one behind (see `components/DexList.vue`), which is what makes a fast scroll never outrun
 *   the cache: a step of one viewport is a dozen rows, and the window holds hundreds.
 * - {@link preloadRest} — the **idle remainder**: the rows outside the window, handed over once the
 *   scroll settles and fetched behind the window queue at the same low priority. The set is small
 *   enough that a settled list can simply warm all of it, and after that every scroll is a cache hit.
 *
 * Two invariants keep that from being a flood, and both are asserted in `test/performance.test.ts` and
 * measured in `test/browser-checks.ts`:
 *
 * - **bounded concurrency**: at most {@link MAX_IN_FLIGHT} speculative requests exist at any moment,
 *   in queue order, each speculative tier fetched at the priority it deserves (`fetchpriority='high'`
 *   for the urgent warms — the screen the reader is about to be on — and `'low'` for the scroll window
 *   and the idle remainder), so a warm can never occupy the browser's connections and leave the sprite
 *   the reader is looking at waiting behind a tail;
 * - **one network request per URL**: a URL whose bytes are cached is never asked for over the network
 *   again, a URL that has failed is never asked for at all, and a URL already queued is not queued
 *   twice, so a fling that hands over a new window every frame asks for the rows it passed exactly
 *   once. (A URL whose *bitmap* has been evicted is fetched again on purpose: that is a cache hit,
 *   and it is what keeps the window decoded rather than merely downloaded.)
 *
 * Each image is `decode()`d once it has loaded and the decoded bitmap is **kept alive** under
 * {@link DECODED_LIMIT}, which is what lets a fast scroll paint sprites instead of panels: a row that
 * mounts an `<img>` for an already-decoded sprite has it complete in the same frame. Six decodes at a
 * time is the same budget as the requests; the old comment here worried about "dozens of simultaneous
 * decodes", which is what bounded concurrency prevents.
 *
 * The service worker's sprite strategy (cache-first, `public/sw.js`) is what makes the second visit
 * free: a preloaded sprite comes from the cache with no request at all.
 */

/**
 * How many sprite requests the registry may have in flight at once.
 *
 * The browser opens six connections per origin, and the sprites the reader can see (a row's own
 * `<img>`, the hero plate's) are marked `fetchpriority="high"`. Six speculative requests is the whole
 * budget: more than that and the visible sprites wait behind them.
 */
const MAX_IN_FLIGHT = 6;

/**
 * How many URLs the idle remainder may hold at once.
 *
 * The remainder is the whole dex minus the window, so this is a safety rail rather than a policy: it
 * is above the National Dex size (1025) on purpose, because the point of the tier is that a settled
 * list has everything.
 */
const REST_LIMIT = 1200;

/**
 * How many **decoded** bitmaps the registry keeps alive: the scroll window, with room to spare.
 *
 * Keeping the `Image` object is what keeps the decoded bitmap in the browser's image cache, and that
 * is what makes a row's own `<img>` paint in the frame it mounts: `complete` is true the moment its
 * `src` is set, so `Sprite.vue` never has to wait a frame for a decode. The window is 500 rows (250
 * either side), and a 96x96 sprite is about 37 KB decoded, so the cap is around 20 MB in the worst
 * case — the price of decoding several screens ahead, and the alternative is a framed panel on every
 * row of a fast fling. It is deliberately larger than the window: a cap below it would evict the
 * nearest rows while the far end was still being decoded and make the registry re-decode in circles.
 */
const DECODED_LIMIT = 560;

/** The urgent warms, in the order they were asked for: drained before the window and the remainder. */
let urgent: string[] = [];

/** The scroll window: replaced by each {@link preloadWindow}, so it follows the reader. */
let windowQueue: string[] = [];

/** The idle remainder: replaced by each {@link preloadRest}. */
let restQueue: string[] = [];

/** The images fetching right now, by URL: dropping the reference can cancel a request. */
const inFlight = new Map<string, HTMLImageElement>();

/**
 * Every URL the registry has fetched, and every URL that **failed**.
 *
 * Fetched and failed are different answers. A failure is final: the sprite is not there, asking again
 * on every window move would be a request per frame for a file that is not going to appear, and
 * `Sprite.vue` shows its checkerboard for exactly that case. A success only means the bytes are in
 * the cache: the *bitmap* may since have been evicted ({@link decoded} is bounded), and then the
 * registry fetches the URL again — a cache hit that costs no network request — to decode it a second
 * time. That is what keeps the window's sprites decoded rather than merely downloaded.
 */
const fetched = new Set<string>();

/** The URLs whose file could not be loaded. They are never asked for again. */
const failed = new Set<string>();

/** The decoded images, least recently used first, so eviction is a `Map` iteration away. */
const decoded = new Map<string, HTMLImageElement>();

/** How many speculative requests have been dropped because the window moved on. */
let dropped = 0;

/** A URL the registry can use: `Image` exists (not a test environment) and the URL is real. */
function usable(url: string | null | undefined): url is string {
  return url !== null && url !== undefined && url !== '' && typeof Image !== 'undefined';
}

/**
 * The decode probes in flight, by URL: one `decode()` per URL, shared by every asker.
 *
 * A probe is what lets a caller **hold** the bitmap it is painting until the next one can be
 * painted (`components/Sprite.vue`): an `<img>` whose `src` is swapped for a bitmap the browser has
 * not decoded yet paints nothing for a frame or two, and on the species hero that gap is an empty
 * plate in the middle of a move.
 */
const probing = new Map<string, Promise<boolean>>();

/**
 * Whether this engine reports bitmap readiness at all, asked once.
 *
 * `Image.prototype.decode` is the signal, and it is the same one `Sprite.vue` reads off its own
 * element: an engine without it loads no bitmap this registry can wait for, so a caller is told to
 * paint rather than held forever.
 */
let decodes: boolean | null = null;
function engineDecodes(): boolean {
  decodes ??= typeof Image !== 'undefined' && typeof new Image().decode === 'function';
  return decodes;
}

/**
 * `true` when the URL needs no more work from the registry at this tier.
 *
 * The tiers want different things. The scroll window and the urgent warms want the **bitmap**: a URL
 * whose bytes are cached but whose bitmap has been evicted is worth fetching again, because that is a
 * cache hit and it puts the bitmap back where a mounting `<img>` can share it. The idle remainder only
 * wants the **bytes** — its job is that a fling somewhere else finds its sprites in the cache — so for
 * it, fetched is settled, and it does not compete with the window for the decoded cache.
 */
function settled(url: string, decode: boolean): boolean {
  if (failed.has(url) || inFlight.has(url) || queued(url)) {
    return true;
  }
  return decode ? decoded.has(url) : fetched.has(url) || decoded.has(url);
}

/** `true` when the URL is waiting in one of the three queues. */
function queued(url: string): boolean {
  return urgent.includes(url) || windowQueue.includes(url) || restQueue.includes(url);
}

/** How many sprites the registry holds: queued plus started. */
function count(): number {
  return urgent.length + windowQueue.length + restQueue.length + inFlight.size;
}

/** Fetches one URL, decodes it, and releases its slot. `remember` keeps the bitmap under the cap. */
function start(url: string, remember: boolean, priority: 'high' | 'low'): void {
  const image = new Image();
  image.decoding = 'async';
  // The two tiers fetch at different priorities, and they are the reader's own words for what they
  // want: an **urgent** warm is the sprite of the screen the reader is about to be on (the species
  // either side of this one, an evolution form, a hovered row), so it is as urgent as the sprite the
  // reader is looking at, and it is marked `high` the way the rows' own `<img>` elements are. The
  // **scroll window** and the idle remainder are speculative by definition: they stay `low`, so a
  // warm can never occupy the browser's connections and leave the visible sprite waiting behind a
  // tail.
  image.fetchPriority = priority;
  const release = (): void => {
    inFlight.delete(url);
    pump();
  };
  const ready = (): void => {
    fetched.add(url);
    if (remember) {
      keepDecoded(url, image);
    }
    release();
  };
  image.addEventListener('load', () => {
    if (typeof image.decode !== 'function') {
      ready();
      return;
    }
    // the decoded bitmap, not just the bytes: this is what lets a row's own `<img>` paint in the
    // frame it mounts instead of showing an empty panel for one or two
    image.decode().then(ready, ready);
  });
  image.addEventListener('error', () => {
    // a failure is an answer: the URL is not asked for again, and `Sprite.vue` shows its checker
    failed.add(url);
    release();
  });
  inFlight.set(url, image);
  image.src = url;
}

/** Keeps one decoded image alive under {@link DECODED_LIMIT}, most recently fetched last. */
function keepDecoded(url: string, image: HTMLImageElement): void {
  decoded.delete(url);
  decoded.set(url, image);
  while (decoded.size > DECODED_LIMIT) {
    const oldest = decoded.keys().next();
    if (oldest.done === true) {
      return;
    }
    decoded.delete(oldest.value);
  }
}

/** Starts as many queued URLs as the concurrency budget allows, urgent first, then in order. */
function pump(): void {
  while (inFlight.size < MAX_IN_FLIGHT) {
    const urgentUrl = urgent.shift();
    const windowUrl = urgentUrl === undefined ? windowQueue.shift() : undefined;
    const url = urgentUrl ?? windowUrl ?? restQueue.shift();
    if (url === undefined) {
      return;
    }
    // the urgent warms and the scroll window keep their bitmaps; the idle remainder only warms bytes
    const decode = urgentUrl !== undefined || windowUrl !== undefined;
    if (settled(url, decode)) {
      continue;
    }
    // the urgent tier is the reader's next screen, so it fetches at the priority the reader's own
    // sprites use; the scroll window and the remainder stay deliberately low (see `start`)
    start(url, decode, urgentUrl === undefined ? 'low' : 'high');
  }
}

/** Replaces one tier's queue with `urls`, counting what the move dropped. */
function replaceQueue(tier: 'window' | 'rest', urls: Iterable<string | null | undefined>): void {
  const previous = tier === 'window' ? windowQueue : restQueue;
  const decode = tier === 'window';
  const wanted: string[] = [];
  for (const url of urls) {
    if (usable(url) && !wanted.includes(url) && !settled(url, decode)) {
      wanted.push(url);
    }
  }
  const keep = new Set(wanted);
  dropped += previous.filter((url) => !keep.has(url)).length;
  if (tier === 'window') {
    windowQueue = wanted;
  } else {
    restQueue = wanted.slice(0, REST_LIMIT);
  }
  pump();
}

/**
 * Warms one sprite. Idempotent per URL; a browser without `Image` (a test environment) is a no-op.
 *
 * This is the urgent warm (a hovered row's page, a species screen's neighbours), so it is drained
 * before the scroll window and the idle remainder.
 */
export function preloadSprite(url: string | null | undefined): void {
  if (!usable(url) || settled(url, true)) {
    return;
  }
  urgent.push(url);
  pump();
}

/** Warms a batch, urgently; used by the species screen's neighbours. */
export function preloadSprites(urls: Iterable<string | null | undefined>): void {
  for (const url of urls) {
    preloadSprite(url);
  }
}

/**
 * Warms exactly this window, in order, at the front of the speculative queue.
 *
 * The list calls this with the rows around the viewport on every scroll step, with a few hundred rows
 * in the direction of travel. The window **replaces** the previous one: a fling hands over a new range
 * every frame, and the rows the reader has passed must not stay queued ahead of the rows now on
 * screen. The replacement is counted in {@link droppedSpriteCount}.
 */
export function preloadWindow(urls: Iterable<string | null | undefined>): void {
  replaceQueue('window', urls);
}

/**
 * Warms the remainder of the list (the rows the window does not cover), behind the window queue.
 *
 * The list calls this once the scroll settles, through `requestIdleCallback`, at the same low
 * priority and the same {@link MAX_IN_FLIGHT} budget: the whole sprite set is under 2 MB, so a list
 * that has stopped moving can simply warm all of it. The window queue keeps its precedence, so a
 * reader who scrolls again is served the rows ahead of them first.
 */
export function preloadRest(urls: Iterable<string | null | undefined>): void {
  replaceQueue('rest', urls);
}

/**
 * `true` when the registry is holding this URL's **decoded bitmap** right now.
 *
 * It is the synchronous half of {@link decodeSprite}, for a caller that has to decide *in this
 * frame* whether a bitmap can be painted: the evolution chain swaps from the previous species'
 * forms to the new ones only when every new sprite is already decoded, so the boxes never show a
 * half-painted frame.
 */
export function decodedSprite(url: string | null | undefined): boolean {
  return typeof url === 'string' && decoded.has(url);
}

/**
 * Resolves once this URL can be painted (`true`), or once its file has failed (`false`).
 *
 * This is the promise form of the bitmap question, and it goes through the registry rather than
 * bypassing it: a URL already held resolves immediately (and is touched in the LRU, because it is
 * about to be painted), a URL already probed is shared, and a URL whose file has failed is never
 * asked for again. A URL the registry has never seen is fetched at the priority the visible sprites
 * use, and its bitmap is kept alive under {@link DECODED_LIMIT} like any other: a caller that waits
 * for this is a plate the reader is looking at, not a speculative warm.
 */
export function decodeSprite(url: string | null | undefined): Promise<boolean> {
  if (!usable(url)) {
    return Promise.resolve(false);
  }
  if (failed.has(url)) {
    return Promise.resolve(false);
  }
  const held = decoded.get(url);
  if (held !== undefined) {
    // the LRU touch: the bitmap a caller is about to paint is the most recently wanted one
    decoded.delete(url);
    decoded.set(url, held);
    return Promise.resolve(true);
  }
  const existing = probing.get(url);
  if (existing !== undefined) {
    return existing;
  }
  // An engine that cannot decode on demand (jsdom, an old WebKit) never reports a bitmap either, so
  // there is nothing to wait for: the caller paints, which is the same rule `Sprite.vue` states for
  // its own `<img>`. Without this a caller that holds a bitmap until the next one is ready would
  // hold it forever in a test environment.
  if (!engineDecodes()) {
    return Promise.resolve(true);
  }
  const probe = new Promise<boolean>((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    image.fetchPriority = 'high';
    const finish = (ready: boolean): void => {
      probing.delete(url);
      resolve(ready);
    };
    image.addEventListener('load', () => {
      fetched.add(url);
      if (typeof image.decode !== 'function') {
        keepDecoded(url, image);
        finish(true);
        return;
      }
      // a decode that rejects (a broken file, a browser without a decoder for it) still has bytes
      // that can be painted, and showing them is better than holding the previous bitmap forever
      image.decode().then(
        () => {
          keepDecoded(url, image);
          finish(true);
          return true;
        },
        () => {
          keepDecoded(url, image);
          finish(true);
          return false;
        },
      );
    });
    image.addEventListener('error', () => {
      failed.add(url);
      finish(false);
    });
    image.src = url;
  });
  probing.set(url, probe);
  return probe;
}

/** How many sprites the registry holds: started plus queued; the test seam for the bound. */
export function preloadedSpriteCount(): number {
  return count();
}

/** How many requests the registry has started right now: the concurrency bound, as a number. */
export function inFlightSpriteCount(): number {
  return inFlight.size;
}

/** How many speculative requests a moving window has dropped; reported by the browser check. */
export function droppedSpriteCount(): number {
  return dropped;
}

/** How many URLs the registry has fetched: the reach of the warm, as a number. */
export function fetchedSpriteCount(): number {
  return fetched.size;
}

/** How many URLs failed to load. They are never asked for again, and they show the checker. */
export function failedSpriteCount(): number {
  return failed.size;
}

/** How many decoded bitmaps the registry is holding alive right now. */
export function decodedSpriteCount(): number {
  return decoded.size;
}

/** Drops every held sprite. Tests use it so one case cannot warm another. */
export function resetPreloadedSprites(): void {
  urgent = [];
  windowQueue = [];
  restQueue = [];
  inFlight.clear();
  decoded.clear();
  fetched.clear();
  failed.clear();
  probing.clear();
  decodes = null;
  dropped = 0;
}
