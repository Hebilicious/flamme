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
 *   - **Transitions.** A view transition wraps the route update when motion is enabled.
 *   - **Scroll.** A new path starts at the top; a URL with a fragment scrolls to that element once the
 *     new page is in the DOM. vue-router's own `scrollBehavior` is not reachable through the generated
 *     router factory, so the rule lives here.
 *
 * Nothing in here is specific to the documentation: the same module would serve any app whose pages
 * contain authored HTML.
 */

import { nextTick } from 'vue';
import type { Router } from 'vue-router';

export const destinations = [
  ['Docs', '/getting-started'],
  ['Guides', '/tutorial-pokedex'],
  ['Live proofs', '/proofs'],
  ['API', '/api-reference'],
  ['Benchmarks', '/client-benchmarks'],
] as const;

export function hasSidebar(path: string) {
  return (
    path !== '/' &&
    !destinations.some(
      ([label, target]) =>
        label !== 'Docs' && label !== 'Guides' && target === path.replace(/\/$/, ''),
    )
  );
}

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
        component().catch(() => {});
      }
    }
  } catch {}
}

/** The anchor a click is about to route, or `null` when the browser should keep it. */
function routedLink(
  event: MouseEvent,
): { readonly anchor: HTMLAnchorElement; readonly url: URL } | null {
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
  if (/\.[a-z0-9]+$/i.test(url.pathname)) return null;
  return { anchor, url };
}

/** Where the reader lands after a navigation: the fragment's element, or the top of the page. */
function scrollToTarget(): void {
  const hash = location.hash;
  if (hash.length > 1) {
    let id = '';
    try {
      id = decodeURIComponent(hash.slice(1));
    } catch {
      id = hash.slice(1);
    }
    const anchor = document.getElementById(id);
    const element = anchor?.classList.contains('proof-anchor')
      ? (document.querySelector(`[data-proof="${CSS.escape(id.slice(6))}"]`) ?? anchor)
      : anchor;
    if (element !== null) {
      element.scrollIntoView({ block: 'start', behavior: 'instant' });
      return;
    }
  }
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
}

/** Resolve the destination and its fragment together before capturing the new view. */
export async function navigateTo(router: Router, to: string): Promise<void> {
  const update = async () => {
    const failure = await router.push(to);
    if (failure) return;
    await nextTick();
    scrollToTarget();
  };
  if (reducedMotion() || typeof document.startViewTransition !== 'function') {
    await update();
    return;
  }
  await document.startViewTransition(update).updateCallbackDone;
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
 * What the caller can hook into a navigation, without this module knowing why.
 *
 * The app passes `checkForUpdate` (`src/sw.ts`): a deploy is invisible to a page that never asks for
 * it, and a client-side route change is the one moment the reader is between pages, so it is where the
 * worker is asked whether a newer build exists. Keeping it a callback is what lets this module stay
 * about links.
 */
export interface NavigationOptions {
  /** Called after every completed route change, including the first one. Never awaited. */
  readonly afterNavigate?: (() => void) | undefined;
}

/**
 * Turns every link in the document into a router link, and warms the ones a reader is about to press.
 *
 * Returns a disposer, so a test (or a hot reload) can leave the page as it found it.
 */
export function installClientNavigation(
  router: Router,
  options: NavigationOptions = {},
): () => void {
  const onClick = (event: MouseEvent): void => {
    const link = routedLink(event);
    if (link === null) return;
    const current = new URL(location.href);
    if (link.url.pathname === current.pathname && link.url.search === current.search) return;
    event.preventDefault();
    void navigateTo(router, `${link.url.pathname}${link.url.search}${link.url.hash}`).catch(
      () => {},
    );
  };

  const onHover = (event: Event): void => prefetchFromEvent(router, event);

  document.addEventListener('click', onClick);
  document.addEventListener('pointerover', onHover, { passive: true });
  document.addEventListener('focusin', onHover);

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

  const followProof = () => {
    if (location.hash.startsWith('#proof-')) scrollToTarget();
  };
  followProof();
  window.addEventListener('hashchange', followProof);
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
    options.afterNavigate?.();
  });

  return () => {
    window.removeEventListener('hashchange', followProof);
    document.removeEventListener('click', onClick);
    document.removeEventListener('pointerover', onHover);
    document.removeEventListener('focusin', onHover);
    observer?.disconnect();
    mutations.disconnect();
    stopAfterEach();
  };
}
