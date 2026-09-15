/**
 * Client navigation: the app's links behave like an app's links.
 *
 * The prose is rendered from markdown to HTML at build time, so every link inside a page is a plain
 * `<a href>`. A click on one is a document load: the browser throws away the JavaScript state, repaints
 * the whole shell and re-runs the bundle. This module gives the same links the router's behaviour.
 *
 * It does four things, all of them from the layout's side, so no page has to know about any of them:
 *
 *   - **Interception.** One delegated listener on the document handles a plain left click on a
 *     same-origin link whose path is a route, and hands it to `router.push`. A modified click
 *     (`meta`/`ctrl`/`shift`/`alt`), a middle click, `target="_blank"`, `download`, an external URL, a
 *     file with an extension and a bare `#fragment` are all left to the browser, which is what a
 *     reader expects of each.
 *   - **Prefetch.** The target's lazy route components are imported on hover and on viewport entry, so
 *     the click does not wait for a chunk.
 *   - **Transitions.** The route change runs inside `document.startViewTransition` when the browser
 *     has it, which is what the `::view-transition-*` rules in `styles.css` animate. A browser without
 *     the API, or a reader who asked for reduced motion, gets the same navigation with no animation.
 *   - **Scroll.** A new path starts at the top; a URL with a fragment scrolls to that element once the
 *     new page is in the DOM. vue-router's own `scrollBehavior` is not reachable through the generated
 *     router factory, so the rule lives here.
 *
 * Nothing in here is specific to the documentation: the same module would serve any app whose pages
 * contain authored HTML.
 */

import { nextTick } from 'vue';
import type { Router } from 'vue-router';

/** `true` when the reader has asked the system for less motion. Read at every navigation. */
function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The links whose route modules are already imported, so a prefetch happens once. */
const prefetched = new Set<string>();

/** `true` for a route record's lazy component loader: a zero-argument function returning a promise. */
function isLazyLoader(value: unknown): value is () => Promise<unknown> {
  return typeof value === 'function' && value.length === 0;
}

/** Imports the lazy components of the route `href` resolves to. Never rejects. */
function prefetchRoute(router: Router, href: string): void {
  if (prefetched.has(href)) return;
  prefetched.add(href);
  try {
    for (const record of router.resolve(href).matched) {
      for (const component of Object.values(record.components ?? {})) {
        if (!isLazyLoader(component)) continue;
        // The import's own promise, deliberately not awaited: it is warm by the time the reader
        // finishes the click, and a chunk that will not load is the navigation's problem.
        component().catch(() => {});
      }
    }
  } catch {
    // An unresolvable location is the router's to report; a hover must not throw.
  }
}

/** The anchor a click is about to route, or `null` when the browser should keep it. */
function routedLink(event: MouseEvent): { readonly anchor: HTMLAnchorElement; readonly url: URL } | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const anchor = target.closest('a');
  if (anchor === null || anchor.hasAttribute('download')) return null;
  const windowTarget = anchor.getAttribute('target');
  if (windowTarget !== null && windowTarget !== '' && windowTarget !== '_self') return null;
  const href = anchor.getAttribute('href');
  if (href === null || href === '' || href.startsWith('#')) return null;
  let url: URL;
  try {
    url = new URL(anchor.href, location.href);
  } catch {
    return null;
  }
  if (url.origin !== location.origin) return null;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  // A file the static host serves (an asset, the search index) is not a route: a path with an
  // extension is left to the browser, so a future download link keeps working.
  if (/\.[a-z0-9]+$/i.test(url.pathname)) return null;
  return { anchor, url };
}

/** Where the reader lands after a navigation: the fragment's element, or the top of the page. */
function scrollToTarget(): void {
  const hash = location.hash;
  if (hash.length > 1) {
    const element = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (element !== null) {
      element.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'instant' : 'smooth' });
      return;
    }
  }
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
}

/** The document, as the View Transitions API extends it. */
type TransitionDocument = Document & {
  startViewTransition?: (callback: () => Promise<void>) => { readonly finished: Promise<void> };
};

/** Pushes `to` and waits until the new page is in the DOM. */
async function pushAndSettle(router: Router, to: string): Promise<void> {
  await router.push(to);
  await nextTick();
  scrollToTarget();
}

/** Routes one link click, animated when the browser and the reader allow it. */
export async function navigateTo(router: Router, to: string): Promise<void> {
  const documentWithTransitions = document as TransitionDocument;
  const start = documentWithTransitions.startViewTransition;
  if (start === undefined || reducedMotion()) {
    await pushAndSettle(router, to);
    return;
  }
  // The callback's promise is what the API waits for before it takes the new snapshot, so the DOM
  // update (router.push, then Vue's flush) happens inside it. The transition is a decoration: a
  // browser that skips it, or a rejected `finished`, is not a failed navigation.
  const transition = start.call(documentWithTransitions, () => pushAndSettle(router, to));
  try {
    await transition.finished;
  } catch {
    // A transition interrupted by a second navigation is expected; the push already happened.
  }
}

/** Prefetches the route one anchor points at, when the anchor is a same-origin link. */
function prefetchFromAnchor(router: Router, anchor: HTMLAnchorElement): void {
  const href = anchor.getAttribute('href');
  if (href === null || href === '' || href.startsWith('#')) return;
  if (anchor.origin !== location.origin) return;
  prefetchRoute(router, `${anchor.pathname}${anchor.search}`);
}

/** Prefetches the target of a hovered or focused link. */
function prefetchFromEvent(router: Router, event: Event): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest('a');
  if (anchor !== null) prefetchFromAnchor(router, anchor);
}

/**
 * Turns every link in the document into a router link, and warms the ones a reader is about to press.
 *
 * Returns a disposer, so a test (or a hot reload) can leave the page as it found it.
 */
export function installClientNavigation(router: Router): () => void {
  const onClick = (event: MouseEvent): void => {
    const link = routedLink(event);
    if (link === null) return;
    const current = new URL(location.href);
    // An anchor on the page the reader is already on is the browser's: the URL changes, no loader
    // runs, and the browser scrolls. A fragment on another path is this module's, because the
    // element does not exist until the new page renders.
    if (link.url.pathname === current.pathname && link.url.search === current.search) return;
    event.preventDefault();
    void navigateTo(router, `${link.url.pathname}${link.url.search}${link.url.hash}`).catch(() => {
      // A navigation the router aborted (a guard, a duplicate) leaves the reader where they are.
    });
  };

  const onHover = (event: Event): void => prefetchFromEvent(router, event);

  // `pointerover`/`focusin` are the two delegated events that cover a mouse and a keyboard: an
  // anchor's own `pointerenter` does not bubble, and a keyboard reader tabs straight to a link.
  // `click` bubbles rather than captures, so a handler of the app's own that calls
  // `preventDefault()` is honoured before this one routes the link.
  document.addEventListener('click', onClick);
  document.addEventListener('pointerover', onHover, { passive: true });
  document.addEventListener('focusin', onHover);

  // Viewport entry: the links a reader can already see are warmed before the click, which is what
  // makes a first navigation feel instant on a page full of links.
  const seen = new WeakSet<Element>();
  const observer =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const anchor = entry.target;
            if (anchor instanceof HTMLAnchorElement) prefetchFromAnchor(router, anchor);
          }
        })
      : null;

  const observeLinks = (root: ParentNode): void => {
    if (observer === null) return;
    for (const anchor of root.querySelectorAll('a[href]')) {
      if (seen.has(anchor)) continue;
      seen.add(anchor);
      observer.observe(anchor);
    }
  };

  observeLinks(document);
  const mutations = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node instanceof Element) observeLinks(node);
      }
    }
  });
  mutations.observe(document.body, { childList: true, subtree: true });

  const stopAfterEach = router.afterEach(() => {
    observeLinks(document);
  });

  return () => {
    document.removeEventListener('click', onClick);
    document.removeEventListener('pointerover', onHover);
    document.removeEventListener('focusin', onHover);
    observer?.disconnect();
    mutations.disconnect();
    stopAfterEach();
  };
}
