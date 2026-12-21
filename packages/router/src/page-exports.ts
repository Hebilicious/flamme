/**
 * Page loaders exported from the page component (`apps/docs/content/nuxt.md`).
 *
 * vue-router's `DataLoaderPlugin` collects a navigation's loaders from two places: each matched
 * record's `meta.loaders`, and the **exports of each matched record's resolved component module**
 * (`record.mods`). The second is the shape a framework that owns its route table uses, Nuxt above
 * all: the route records come from the framework's `pages/` scan and carry no Flamme meta, and a page
 * exports its loaders from a non-setup `<script>` block (`export { useQuote }`), which the plugin
 * finds once the lazy page component has resolved.
 *
 * {@link defineFlammePage} builds the loaders one page exports. They read the client through
 * injection ({@link INJECTED_CLIENT}): a page module is shared by every request a server renders,
 * while the client is one per request, and vue-router runs every loader inside
 * `app.runWithContext()`. Each loader carries the page it belongs to, so `usePageQuery()` reads the
 * page's own document from the same exports `DataLoaderPlugin` collects ({@link flammePageOf}).
 *
 * A record's page is also reachable **before** its component resolves: a framework integration
 * stamps the record's `meta` with the page key ({@link PAGE_META_KEY}) and registers the pages
 * ({@link registerFlammePages}), which is how a navigation guard can start the page's request while
 * the page chunk is still loading and how `prefetchRoute` warms a page nobody has visited yet.
 */
import type { RouteLocationMatched, RouteRecordNormalized } from 'vue-router';

import { pauseWhileComposed, type FlammeLoaderDefinition } from './define.js';
import { INJECTED_CLIENT, type RouteQueryLoader } from './loader.js';
import { PAGE_META_KEY } from './page-key.js';

export { PAGE_META_KEY };

/** The property every loader a page exports carries: the page it belongs to. */
const FLAMME_PAGE: unique symbol = Symbol.for('flamme.page');

/** What a generated page module declares: the page's key and its loader factories. */
export interface FlammePageDefinition {
  /** The page's key: its component file, relative to the pages directory (`quotes/[id].vue`). */
  readonly key: string;
  /** The loaders the navigation runs: the composed one, or the page's own document. */
  readonly loaders: readonly FlammeLoaderDefinition[];
  /** The page's own document, when the navigation runs a composed loader instead. */
  readonly unattachedLoaders?: readonly FlammeLoaderDefinition[] | undefined;
  /** The participant documents of the page's composed document, in chain order. */
  readonly composedChain?: readonly string[] | undefined;
}

/** One page's loaders, built once per page module and shared by every app that renders it. */
export interface FlammePage {
  /** The page's key (see {@link FlammePageDefinition.key}). */
  readonly key: string;
  /** The loaders the page exports for `DataLoaderPlugin`: one per client its composition touches. */
  readonly guards: readonly RouteQueryLoader<unknown>[];
  /**
   * The read `usePageQuery()` renders: the page's own document. `undefined` for a page with no
   * document of its own whose ancestors' documents still compose a request for it (a carrier).
   */
  readonly read: RouteQueryLoader<unknown> | undefined;
  /** `true` when {@link guards} are composed loaders. */
  readonly composed: boolean;
}

/**
 * Builds a page's loaders from its generated definition, bound to the injected client.
 *
 * ```ts
 * // .flamme/pages/quotes__id_.ts — generated
 * export const flammePage = defineFlammePage({
 *   key: 'quotes/[id].vue',
 *   loaders: [{ load: (client) => createPageLoader(client, DocQuote, [{ variable: 'id', param: 'id', coercion: 'int' }]) }],
 * })
 * export const useFlammePage = flammePage.guards[0]
 * ```
 */
export function defineFlammePage(definition: FlammePageDefinition): FlammePage {
  const composed = definition.composedChain !== undefined;
  const guards = materialise(definition.loaders);
  const own = materialise(definition.unattachedLoaders ?? []);
  const reads = composed ? own.map((loader) => pauseWhileComposed(INJECTED_CLIENT, loader)) : own;
  const page: FlammePage = {
    key: definition.key,
    guards,
    read: reads[0] ?? (composed ? undefined : guards[0]),
    composed,
  };
  for (const guard of guards) {
    Object.defineProperty(guard, FLAMME_PAGE, { value: page });
  }
  return page;
}

/** Builds every loader a list of generated definitions declares, bound to the injected client. */
function materialise(
  definitions: readonly FlammeLoaderDefinition[],
): readonly RouteQueryLoader<unknown>[] {
  const loaders: RouteQueryLoader<unknown>[] = [];
  for (const definition of definitions) {
    const built = definition.load(INJECTED_CLIENT);
    if (typeof built === 'function') {
      loaders.push(built);
    } else {
      loaders.push(...built);
    }
  }
  return loaders;
}

/** The page a value belongs to, when it is a loader {@link defineFlammePage} built. */
export function flammePageOf(value: unknown): FlammePage | undefined {
  if (typeof value !== 'function') {
    return undefined;
  }
  const page: unknown = Reflect.get(value, FLAMME_PAGE);
  return isFlammePage(page) ? page : undefined;
}

/** `true` for a {@link FlammePage}. */
function isFlammePage(value: unknown): value is FlammePage {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'key') === 'string' &&
    Array.isArray(Reflect.get(value, 'guards'))
  );
}

/**
 * The pages registered by key, so a record can be resolved to its page before its component loads.
 *
 * The table is module-level on purpose and holds only what is safe there: each page's loaders are
 * client-free (they inject the client of the app they run in), and the same key always names the
 * same page, so every request a server renders reads the same, immutable entries.
 */
const registered = new Map<string, FlammePage>();

/** Registers pages by key; the generated page registry calls it once at import time. */
export function registerFlammePages(pages: readonly FlammePage[]): void {
  for (const page of pages) {
    registered.set(page.key, page);
  }
}

/** The record shapes a page is looked up on: a normalized record or a matched one. */
type PageRecord = Pick<RouteRecordNormalized | RouteLocationMatched, 'meta' | 'mods'>;

/**
 * The page a route record renders, or `undefined` for a record whose component is not a Flamme page.
 *
 * The component's exports come first: `record.mods` holds each resolved view module, which is the
 * lookup `DataLoaderPlugin` itself does, and it is what makes a page whose loader was exported by
 * hand-written code resolve too. A record whose component has not resolved yet falls back to the
 * page its `meta` names ({@link PAGE_META_KEY}).
 */
export function pageOfRecord(record: PageRecord): FlammePage | undefined {
  const mods: unknown = record.mods;
  if (typeof mods === 'object' && mods !== null) {
    for (const module of Object.values(mods)) {
      if (typeof module !== 'object' || module === null) {
        continue;
      }
      for (const value of Object.values(module)) {
        const page = flammePageOf(value);
        if (page !== undefined) {
          return page;
        }
      }
    }
  }
  const key: unknown = Reflect.get(record.meta, PAGE_META_KEY);
  return typeof key === 'string' ? registered.get(key) : undefined;
}
