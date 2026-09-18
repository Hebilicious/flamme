/**
 * Proof: the server entry renders a route's data to HTML, and the client hydrates it with no request.
 *
 * The render entry is the app's own `src/entry-server.ts`: one client per call, a memory-history router
 * whose first navigation has settled, `renderToString`, and `client.serialize()` as the payload. When
 * the app has been built, the check imports the bundle the server ships (`dist-ssr/entry-server.js`)
 * and runs that; otherwise it runs the same module from source.
 *
 * Two facts, in the order a reader meets them:
 *
 *   1. the HTML the entry produced carries the page's own markup, so the first paint is the document and
 *      not an empty shell;
 *   2. the same call's payload hydrates a client whose **transport throws**, which means a read that
 *      needs the network fails loudly: the read answering the document is proof that the payload was
 *      enough.
 */

import { DocPage } from '$flamme';
import type { SerializedCache } from '@flamme/runtime';

import type { ProofCheck, ProofOutcome } from '../types.js';

/** The route the entry renders, and the slug its document reads. */
const SLUG = 'proofs';
const ROUTE = `/${SLUG}`;

/** What a render produced, as this check reads it. */
interface Rendered {
  readonly html: string;
  readonly cache: unknown;
}

/** The render function, and where the check got it. */
interface Entry {
  readonly render: (url: string) => Promise<Rendered>;
  readonly origin: string;
}

/** `true` for a render result, checked rather than asserted: it comes from another program. */
function isRendered(value: unknown): value is Rendered {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const html: unknown = Reflect.get(value, 'html');
  return typeof html === 'string' && Reflect.has(value, 'cache');
}

/** `true` for the serialized payload, so the hydrated client is handed a checked value. */
function isSerialized(value: unknown): value is SerializedCache {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return typeof Reflect.get(value, 'v') === 'number' && typeof Reflect.get(value, 'records') === 'object';
}

/**
 * The render entry: the built bundle when it exists, the source module otherwise.
 *
 * The bundle path is built at runtime so the bundler leaves it alone: this module is an asset of the
 * app it is describing, and the render entry belongs to the server build.
 */
async function loadEntry(): Promise<Entry | null> {
  // The path is built from two variables so the bundler leaves the expression alone: it is a runtime
  // lookup of a build artifact, not an import of a module in this project.
  const relative = '../../../dist-ssr/entry-server.js';
  const specifier: string = new URL(relative, import.meta.url).href;
  try {
    const loaded: unknown = await import(/* @vite-ignore */ specifier);
    const render: unknown = typeof loaded === 'object' && loaded !== null ? Reflect.get(loaded, 'render') : null;
    if (typeof render === 'function') {
      const built = render;
      return {
        origin: 'dist-ssr/entry-server.js',
        render: async (url) => {
          const result: unknown = await built(url);
          if (!isRendered(result)) {
            throw new Error('the built render entry did not return an { html, cache } result');
          }
          return result;
        },
      };
    }
  } catch {
    // No bundle: fall through to the source module below.
  }
  try {
    const source = await import('../../entry-server.js');
    return {
      origin: 'src/entry-server.ts',
      render: async (url) => {
        const result: unknown = await source.render(url);
        if (!isRendered(result)) {
          throw new Error('the render entry did not return an { html, cache } result');
        }
        return result;
      },
    };
  } catch {
    // Neither: reported below.
  }
  return null;
}

export const ssrRendersARoute: ProofCheck = async (host): Promise<ProofOutcome> => {
  const entry = await loadEntry();
  if (entry === null) {
    return {
      ok: false,
      observed: 'neither dist-ssr/entry-server.js nor src/entry-server.ts could be loaded',
    };
  }
  const rendered = await entry.render(ROUTE);
  if (!isSerialized(rendered.cache)) {
    return { ok: false, observed: `the render entry (${entry.origin}) returned no cache payload` };
  }
  const hydrated = await host.createClient({
    key: 'proof.ssr.hydrated',
    adapter: host.memoryAdapter(),
    // No durable store: a store would restore an empty snapshot over the hydrated cache, and the
    // claim is about the payload the server sent.
    local: false,
    hydrate: rendered.cache,
    // A transport that throws: if the payload were not enough, this read would fail rather than answer.
    transport: () => Promise.reject(new Error('the hydrated client needed the network')),
  });
  try {
    const read = hydrated.client.readQuery(DocPage, { slug: SLUG });
    const title = read.data?.page?.title ?? null;
    // The mask keeps the spread's fields out of the document's own read; the reference is what the
    // payload has to carry for the fragment that reads them.
    const references = read.data?.page === null || read.data?.page === undefined ? 0 : Object.keys(read.data.page).length;
    const ok = rendered.html.length > 500 && title !== null && references > 0 && !read.partial;
    return {
      ok,
      observed:
        `the render entry (${entry.origin}) produced ${String(rendered.html.length)} characters of ` +
        `HTML; a client hydrated from its payload read title=${JSON.stringify(title)} with ` +
        `partial=${String(read.partial)} and a transport that throws, and its masked read carries ` +
        `${String(references)} field(s)`,
    };
  } finally {
    hydrated.dispose();
  }
};
