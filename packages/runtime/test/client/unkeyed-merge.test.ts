/**
 * Regression proofs for FLM-17: unkeyed embedded objects written by overlapping selections.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  Cache,
  createClient,
  type Artifact,
  type QueryResult,
  type SubscriptionSelection,
} from '../../src/index.js';
import { createMockTransport, requestsFor } from '../helpers/mockTransport.js';

interface ProjectWide {
  readonly name: string;
  readonly title: string;
  readonly tagline: string;
  readonly cover: string;
  readonly featured: boolean;
}

interface ShelfWide {
  readonly slug: string;
  readonly projects: readonly ProjectWide[];
}

interface LibraryData {
  readonly shelves: readonly ShelfWide[];
}

interface SiteIndexData {
  readonly shelves: readonly {
    readonly slug: string;
    readonly projects: readonly {
      readonly name: string;
      readonly title: string;
      readonly tagline: string;
    }[];
  }[];
}

const KEYS = {
  Shelf: ['slug'],
} as const;

const DEFAULT_KEYS = ['id'] as const;

const wideProjectsSelection: SubscriptionSelection = {
  fields: {
    shelves: {
      type: 'Shelf',
      keyRaw: 'shelves',
      modifiers: '[!]!',
      visible: true,
      selection: {
        fields: {
          slug: { type: 'String', keyRaw: 'slug', modifiers: '!', visible: true },
          projects: {
            type: 'Project',
            keyRaw: 'projects',
            modifiers: '[!]!',
            visible: true,
            selection: {
              fields: {
                name: { type: 'String', keyRaw: 'name', modifiers: '!', visible: true },
                title: { type: 'String', keyRaw: 'title', modifiers: '!', visible: true },
                tagline: { type: 'String', keyRaw: 'tagline', modifiers: '!', visible: true },
                cover: { type: 'String', keyRaw: 'cover', modifiers: '!', visible: true },
                featured: { type: 'Boolean', keyRaw: 'featured', modifiers: '!', visible: true },
              },
            },
          },
        },
      },
    },
  },
};

const narrowProjectsSelection: SubscriptionSelection = {
  fields: {
    shelves: {
      type: 'Shelf',
      keyRaw: 'shelves',
      modifiers: '[!]!',
      visible: true,
      selection: {
        fields: {
          slug: { type: 'String', keyRaw: 'slug', modifiers: '!', visible: true },
          projects: {
            type: 'Project',
            keyRaw: 'projects',
            modifiers: '[!]!',
            visible: true,
            selection: {
              fields: {
                name: { type: 'String', keyRaw: 'name', modifiers: '!', visible: true },
                title: { type: 'String', keyRaw: 'title', modifiers: '!', visible: true },
                tagline: { type: 'String', keyRaw: 'tagline', modifiers: '!', visible: true },
              },
            },
          },
        },
      },
    },
  },
};

const libraryArtifact: Artifact<'query', LibraryData> = {
  name: 'Library',
  kind: 'query',
  hash: 'library-hash',
  raw: 'query Library { shelves { slug projects { name title tagline cover featured } } }',
  rootType: 'Query',
  selection: wideProjectsSelection,
  stripVariables: [],
  pluginData: {},
};

const siteIndexArtifact: Artifact<'query', SiteIndexData> = {
  name: 'SiteIndex',
  kind: 'query',
  hash: 'site-index-hash',
  raw: 'query SiteIndex { shelves { slug projects { name title tagline } } }',
  rootType: 'Query',
  selection: narrowProjectsSelection,
  stripVariables: [],
  pluginData: {},
};

const positionalWideSelection: SubscriptionSelection = {
  fields: {
    shelves: {
      type: 'Shelf',
      keyRaw: 'shelves',
      modifiers: '[!]!',
      visible: true,
      selection: {
        fields: {
          slug: { type: 'String', keyRaw: 'slug', modifiers: '!', visible: true },
          cards: {
            type: 'Card',
            keyRaw: 'cards',
            modifiers: '[!]!',
            visible: true,
            selection: {
              fields: {
                heading: { type: 'String', keyRaw: 'heading', modifiers: '!', visible: true },
                cover: { type: 'String', keyRaw: 'cover', modifiers: '!', visible: true },
              },
            },
          },
        },
      },
    },
  },
};

const positionalNarrowSelection: SubscriptionSelection = {
  fields: {
    shelves: {
      type: 'Shelf',
      keyRaw: 'shelves',
      modifiers: '[!]!',
      visible: true,
      selection: {
        fields: {
          slug: { type: 'String', keyRaw: 'slug', modifiers: '!', visible: true },
          cards: {
            type: 'Card',
            keyRaw: 'cards',
            modifiers: '[!]!',
            visible: true,
            selection: {
              fields: {
                heading: { type: 'String', keyRaw: 'heading', modifiers: '!', visible: true },
              },
            },
          },
        },
      },
    },
  },
};

const singleEmbeddedWide: SubscriptionSelection = {
  fields: {
    shelves: {
      type: 'Shelf',
      keyRaw: 'shelves',
      modifiers: '[!]!',
      visible: true,
      selection: {
        fields: {
          slug: { type: 'String', keyRaw: 'slug', modifiers: '!', visible: true },
          meta: {
            type: 'ShelfMeta',
            keyRaw: 'meta',
            modifiers: '!',
            visible: true,
            selection: {
              fields: {
                heading: { type: 'String', keyRaw: 'heading', modifiers: '!', visible: true },
                accent: { type: 'String', keyRaw: 'accent', modifiers: '!', visible: true },
              },
            },
          },
        },
      },
    },
  },
};

const singleEmbeddedNarrow: SubscriptionSelection = {
  fields: {
    shelves: {
      type: 'Shelf',
      keyRaw: 'shelves',
      modifiers: '[!]!',
      visible: true,
      selection: {
        fields: {
          slug: { type: 'String', keyRaw: 'slug', modifiers: '!', visible: true },
          meta: {
            type: 'ShelfMeta',
            keyRaw: 'meta',
            modifiers: '!',
            visible: true,
            selection: {
              fields: {
                heading: { type: 'String', keyRaw: 'heading', modifiers: '!', visible: true },
              },
            },
          },
        },
      },
    },
  },
};

async function waitFor<T>(
  subscribe: (run: (value: T) => void) => () => void,
  predicate: (value: T) => boolean,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let stop: (() => void) | undefined;
    const timer = setTimeout(() => {
      stop?.();
      reject(new Error('Timed out waiting for store state'));
    }, 2000);
    stop = subscribe((value) => {
      if (predicate(value)) {
        clearTimeout(timer);
        stop?.();
        resolve(value);
      }
    });
  });
}

describe('unkeyed embedded object merge and partial refetch (FLM-17)', () => {
  it('merges embedded arrays by key-like field so a narrower write keeps wider fields and warns in DEV', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const cache = new Cache({ keys: KEYS, defaultKeys: DEFAULT_KEYS });
      cache.write({
        selection: wideProjectsSelection,
        data: {
          shelves: [
            {
              slug: 'web',
              projects: [
                {
                  name: 'flamme',
                  title: 'Flamme',
                  tagline: 'GraphQL for Vue',
                  cover: '/flamme.png',
                  featured: true,
                },
                {
                  name: 'quadratique',
                  title: 'Quadratique',
                  tagline: 'Issues',
                  cover: '/quad.png',
                  featured: false,
                },
              ],
            },
          ],
        },
      });

      cache.write({
        selection: narrowProjectsSelection,
        data: {
          shelves: [
            {
              slug: 'web',
              projects: [
                { name: 'quadratique', title: 'Quadratique', tagline: 'Updated issues' },
                { name: 'flamme', title: 'Flamme', tagline: 'Fast GraphQL for Vue' },
              ],
            },
          ],
        },
      });

      const read = cache.read<LibraryData>({ selection: wideProjectsSelection });
      expect(read.partial).toBe(false);
      expect(read.data?.shelves[0]?.projects).toEqual([
        {
          name: 'quadratique',
          title: 'Quadratique',
          tagline: 'Updated issues',
          cover: '/quad.png',
          featured: false,
        },
        {
          name: 'flamme',
          title: 'Flamme',
          tagline: 'Fast GraphQL for Vue',
          cover: '/flamme.png',
          featured: true,
        },
      ]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('Project');
      expect(String(warn.mock.calls[0]?.[0])).toContain('keys');
    } finally {
      warn.mockRestore();
    }
  });

  it('merges embedded arrays positionally only when overlapping scalar fields agree', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const cache = new Cache({ keys: KEYS, defaultKeys: DEFAULT_KEYS });
      cache.write({
        selection: positionalWideSelection,
        data: {
          shelves: [
            {
              slug: 'web',
              cards: [
                { heading: 'First', cover: '/1.png' },
                { heading: 'Second', cover: '/2.png' },
              ],
            },
          ],
        },
      });

      cache.write({
        selection: positionalNarrowSelection,
        data: {
          shelves: [
            {
              slug: 'web',
              cards: [{ heading: 'First' }, { heading: 'Second' }],
            },
          ],
        },
      });

      const read = cache.read<{
        readonly shelves: readonly {
          readonly slug: string;
          readonly cards: readonly { readonly heading: string; readonly cover: string }[];
        }[];
      }>({ selection: positionalWideSelection });

      expect(read.partial).toBe(false);
      expect(read.data?.shelves[0]?.cards).toEqual([
        { heading: 'First', cover: '/1.png' },
        { heading: 'Second', cover: '/2.png' },
      ]);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('does not copy stale fields onto reordered equal-length unkeyed arrays and lets wider readers refetch', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const mock = createMockTransport();
      const wideArtifact: Artifact<
        'query',
        {
          readonly shelves: readonly {
            readonly slug: string;
            readonly cards: readonly { readonly heading: string; readonly cover: string }[];
          }[];
        }
      > = {
        name: 'CardsWide',
        kind: 'query',
        hash: 'cards-wide',
        raw: 'query CardsWide { shelves { slug cards { heading cover } } }',
        rootType: 'Query',
        selection: positionalWideSelection,
        stripVariables: [],
        pluginData: {},
      };
      const narrowArtifact: Artifact<
        'query',
        {
          readonly shelves: readonly {
            readonly slug: string;
            readonly cards: readonly { readonly heading: string }[];
          }[];
        }
      > = {
        name: 'CardsNarrow',
        kind: 'query',
        hash: 'cards-narrow',
        raw: 'query CardsNarrow { shelves { slug cards { heading } } }',
        rootType: 'Query',
        selection: positionalNarrowSelection,
        stripVariables: [],
        pluginData: {},
      };

      let wideCalls = 0;
      mock.respond('CardsWide', () => {
        wideCalls += 1;
        return {
          data: {
            shelves: [
              {
                slug: 'web',
                cards:
                  wideCalls === 1
                    ? [
                        { heading: 'A', cover: '/a.png' },
                        { heading: 'B', cover: '/b.png' },
                      ]
                    : [
                        { heading: 'B', cover: '/b.png' },
                        { heading: 'A', cover: '/a.png' },
                      ],
              },
            ],
          },
        };
      });
      mock.respond('CardsNarrow', () => ({
        data: {
          shelves: [
            {
              slug: 'web',
              cards: [{ heading: 'B' }, { heading: 'A' }],
            },
          ],
        },
      }));

      const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
      const wideStore = client.observe({ artifact: wideArtifact, variables: {} });
      const stop = wideStore.subscribe(() => {});
      await wideStore.send({ variables: {} });
      expect(wideStore.state.data?.shelves[0]?.cards).toEqual([
        { heading: 'A', cover: '/a.png' },
        { heading: 'B', cover: '/b.png' },
      ]);

      const healed = waitFor<
        QueryResult<{
          readonly shelves: readonly {
            readonly slug: string;
            readonly cards: readonly { readonly heading: string; readonly cover: string }[];
          }[];
        }>
      >(
        (run) => wideStore.subscribe(run),
        (state) =>
          requestsFor(mock, 'CardsWide').length === 2 &&
          !state.fetching &&
          state.data?.shelves[0]?.cards[0]?.heading === 'B',
      );
      await client.query(narrowArtifact, { variables: {}, policy: 'NetworkOnly' });
      client.flushNow();
      await healed;

      expect(wideStore.state.data?.shelves[0]?.cards).toEqual([
        { heading: 'B', cover: '/b.png' },
        { heading: 'A', cover: '/a.png' },
      ]);
      stop();
    } finally {
      warn.mockRestore();
    }
  });

  it('merges a single embedded object when overlapping scalars agree and avoids copying stale fields when they disagree', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const cache = new Cache({ keys: KEYS, defaultKeys: DEFAULT_KEYS });
      cache.write({
        selection: singleEmbeddedWide,
        data: {
          shelves: [{ slug: 'web', meta: { heading: 'Web', accent: '#ff5500' } }],
        },
      });

      cache.write({
        selection: singleEmbeddedNarrow,
        data: {
          shelves: [{ slug: 'web', meta: { heading: 'Web' } }],
        },
      });

      const agreed = cache.read<{
        readonly shelves: readonly {
          readonly slug: string;
          readonly meta: { readonly heading: string; readonly accent: string };
        }[];
      }>({ selection: singleEmbeddedWide });

      expect(agreed.partial).toBe(false);
      expect(agreed.data?.shelves[0]?.meta).toEqual({ heading: 'Web', accent: '#ff5500' });

      cache.write({
        selection: singleEmbeddedNarrow,
        data: {
          shelves: [{ slug: 'web', meta: { heading: 'Tools' } }],
        },
      });

      const disagreed = cache.read<{
        readonly shelves: readonly {
          readonly slug: string;
          readonly meta: { readonly heading: string; readonly accent?: string };
        }[];
      }>({ selection: singleEmbeddedWide });

      expect(disagreed.partial).toBe(true);
      expect(disagreed.data?.shelves[0]?.meta).toEqual({ heading: 'Tools' });
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it('refetches a subscribed CacheOrNetwork query instead of delivering partial data when an update introduces uncached fields', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const mock = createMockTransport();
      let libraryCalls = 0;
      mock.respond('Library', () => {
        libraryCalls += 1;
        if (libraryCalls === 1) {
          return {
            data: {
              shelves: [
                {
                  slug: 'web',
                  projects: [
                    {
                      name: 'flamme',
                      title: 'Flamme',
                      tagline: 'GraphQL for Vue',
                      cover: '/flamme.png',
                      featured: true,
                    },
                  ],
                },
              ],
            },
          };
        }
        return {
          data: {
            shelves: [
              {
                slug: 'web',
                projects: [
                  {
                    name: 'flamme',
                    title: 'Flamme',
                    tagline: 'GraphQL for Vue',
                    cover: '/flamme.png',
                    featured: true,
                  },
                  {
                    name: 'nestor',
                    title: 'Nestor',
                    tagline: 'Automations',
                    cover: '/nestor.png',
                    featured: false,
                  },
                ],
              },
            ],
          },
        };
      });
      mock.respond('SiteIndex', () => ({
        data: {
          shelves: [
            {
              slug: 'web',
              projects: [
                { name: 'flamme', title: 'Flamme', tagline: 'GraphQL for Vue' },
                { name: 'nestor', title: 'Nestor', tagline: 'Automations' },
              ],
            },
          ],
        },
      }));

      const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
      const libraryStore = client.observe<LibraryData>({
        artifact: libraryArtifact,
        variables: {},
      });
      const delivered: (LibraryData | null)[] = [];
      const stop = libraryStore.subscribe((result) => {
        if (result.data !== null) {
          delivered.push(result.data);
        }
      });

      await libraryStore.send({ variables: {} });
      expect(requestsFor(mock, 'Library')).toHaveLength(1);

      const refetched = waitFor<QueryResult<LibraryData>>(
        (run) => libraryStore.subscribe(run),
        (state) =>
          requestsFor(mock, 'Library').length === 2 &&
          !state.fetching &&
          state.data?.shelves[0]?.projects.length === 2,
      );

      await client.query(siteIndexArtifact, { variables: {}, policy: 'NetworkOnly' });
      client.flushNow();
      await refetched;

      expect(requestsFor(mock, 'Library')).toHaveLength(2);
      expect(libraryStore.state.partial).toBe(false);
      expect(libraryStore.state.data?.shelves[0]?.projects).toHaveLength(2);
      expect(libraryStore.state.data?.shelves[0]?.projects[1]?.cover).toBe('/nestor.png');

      for (const snapshot of delivered) {
        for (const project of snapshot?.shelves[0]?.projects ?? []) {
          expect(project.cover).toBeDefined();
          expect(project.featured).toBeDefined();
        }
      }

      stop();
    } finally {
      warn.mockRestore();
    }
  });

  it('refetches a subscribed CacheAndNetwork query when an update leaves it partial', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const mock = createMockTransport();
      let libraryCalls = 0;
      mock.respond('Library', () => {
        libraryCalls += 1;
        return {
          data: {
            shelves: [
              {
                slug: 'web',
                projects:
                  libraryCalls === 1
                    ? [
                        {
                          name: 'flamme',
                          title: 'Flamme',
                          tagline: 'GraphQL for Vue',
                          cover: '/flamme.png',
                          featured: true,
                        },
                      ]
                    : [
                        {
                          name: 'flamme',
                          title: 'Flamme',
                          tagline: 'GraphQL for Vue',
                          cover: '/flamme.png',
                          featured: true,
                        },
                        {
                          name: 'nestor',
                          title: 'Nestor',
                          tagline: 'Automations',
                          cover: '/nestor.png',
                          featured: false,
                        },
                      ],
              },
            ],
          },
        };
      });
      mock.respond('SiteIndex', () => ({
        data: {
          shelves: [
            {
              slug: 'web',
              projects: [
                { name: 'flamme', title: 'Flamme', tagline: 'GraphQL for Vue' },
                { name: 'nestor', title: 'Nestor', tagline: 'Automations' },
              ],
            },
          ],
        },
      }));

      const client = createClient({
        fetch: mock.fetch,
        keys: KEYS,
        defaultKeys: DEFAULT_KEYS,
        cachePolicy: 'CacheAndNetwork',
      });
      const libraryStore = client.observe<LibraryData>({
        artifact: libraryArtifact,
        variables: {},
        policy: 'CacheAndNetwork',
      });
      const stop = libraryStore.subscribe(() => {});
      const initialDone = waitFor<QueryResult<LibraryData>>(
        (run) => libraryStore.subscribe(run),
        (state) =>
          requestsFor(mock, 'Library').length === 1 && !state.fetching && state.data !== null,
      );
      await libraryStore.send({ variables: {}, policy: 'CacheAndNetwork' });
      await initialDone;

      const refetched = waitFor<QueryResult<LibraryData>>(
        (run) => libraryStore.subscribe(run),
        (state) =>
          requestsFor(mock, 'Library').length === 2 &&
          !state.fetching &&
          state.data?.shelves[0]?.projects.length === 2,
      );
      await client.query(siteIndexArtifact, { variables: {}, policy: 'NetworkOnly' });
      client.flushNow();
      await refetched;

      expect(requestsFor(mock, 'Library')).toHaveLength(2);
      expect(libraryStore.state.partial).toBe(false);
      expect(libraryStore.state.data?.shelves[0]?.projects[1]?.cover).toBe('/nestor.png');

      stop();
    } finally {
      warn.mockRestore();
    }
  });

  it('does not refetch a CacheOnly query when an update leaves it partial', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const mock = createMockTransport();
      mock.respond('SiteIndex', () => ({
        data: {
          shelves: [
            {
              slug: 'web',
              projects: [
                { name: 'flamme', title: 'Flamme', tagline: 'GraphQL for Vue' },
                { name: 'nestor', title: 'Nestor', tagline: 'Automations' },
              ],
            },
          ],
        },
      }));

      const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
      client.cache.write({
        selection: wideProjectsSelection,
        data: {
          shelves: [
            {
              slug: 'web',
              projects: [
                {
                  name: 'flamme',
                  title: 'Flamme',
                  tagline: 'GraphQL for Vue',
                  cover: '/flamme.png',
                  featured: true,
                },
              ],
            },
          ],
        },
      });

      const libraryStore = client.observe<LibraryData>({
        artifact: libraryArtifact,
        variables: {},
        policy: 'CacheOnly',
      });
      const stop = libraryStore.subscribe(() => {});
      await libraryStore.send({ variables: {}, policy: 'CacheOnly' });

      await client.query(siteIndexArtifact, { variables: {}, policy: 'NetworkOnly' });
      client.flushNow();

      expect(requestsFor(mock, 'Library')).toHaveLength(0);
      expect(libraryStore.state.partial).toBe(true);

      stop();
    } finally {
      warn.mockRestore();
    }
  });

  it('bounds automatic partial recovery to one attempt per partial episode and resets on explicit fetch', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const mock = createMockTransport();
      const queryA: Artifact<
        'query',
        {
          readonly shelves: readonly {
            readonly slug: string;
            readonly cards: readonly { readonly heading: string; readonly cover: string }[];
          }[];
        }
      > = {
        name: 'IncompleteA',
        kind: 'query',
        hash: 'incomplete-a',
        raw: 'query IncompleteA { shelves { slug cards { heading cover } } }',
        rootType: 'Query',
        selection: positionalWideSelection,
        stripVariables: [],
        pluginData: {},
      };
      const queryB: Artifact<
        'query',
        {
          readonly shelves: readonly {
            readonly slug: string;
            readonly cards: readonly { readonly heading: string; readonly cover: string }[];
          }[];
        }
      > = {
        name: 'IncompleteB',
        kind: 'query',
        hash: 'incomplete-b',
        raw: 'query IncompleteB { shelves { slug cards { heading cover } } }',
        rootType: 'Query',
        selection: positionalWideSelection,
        stripVariables: [],
        pluginData: {},
      };

      let returnComplete = false;
      mock.respond('IncompleteA', () => ({
        data: {
          shelves: [
            {
              slug: 'web',
              cards: returnComplete
                ? [{ heading: 'A', cover: '/a.png' }]
                : [{ heading: 'A' }],
            },
          ],
        },
      }));
      mock.respond('IncompleteB', () => ({
        data: {
          shelves: [
            {
              slug: 'web',
              cards: [{ heading: 'B' }],
            },
          ],
        },
      }));

      const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
      const storeA = client.observe({ artifact: queryA, variables: {} });
      const storeB = client.observe({ artifact: queryB, variables: {} });
      const stopA = storeA.subscribe(() => {});
      const stopB = storeB.subscribe(() => {});

      await storeA.send({ variables: {} });
      await storeB.send({ variables: {} });
      client.flushNow();
      await new Promise((resolve) => setTimeout(resolve, 40));

      expect(requestsFor(mock, 'IncompleteA')).toHaveLength(2);
      expect(requestsFor(mock, 'IncompleteB')).toHaveLength(2);

      client.cache.write({
        selection: positionalNarrowSelection,
        data: { shelves: [{ slug: 'web', cards: [{ heading: 'C' }] }] },
      });
      client.flushNow();
      await new Promise((resolve) => setTimeout(resolve, 40));

      expect(requestsFor(mock, 'IncompleteA')).toHaveLength(2);
      expect(requestsFor(mock, 'IncompleteB')).toHaveLength(2);

      returnComplete = true;
      await storeA.send({ variables: {} });
      expect(requestsFor(mock, 'IncompleteA')).toHaveLength(3);
      expect(storeA.state.data?.shelves[0]?.cards).toEqual([{ heading: 'A', cover: '/a.png' }]);

      const recoveredAgain = waitFor<
        QueryResult<{
          readonly shelves: readonly {
            readonly slug: string;
            readonly cards: readonly { readonly heading: string; readonly cover: string }[];
          }[];
        }>
      >(
        (run) => storeA.subscribe(run),
        (state) => requestsFor(mock, 'IncompleteA').length === 4 && !state.fetching,
      );
      client.cache.write({
        selection: positionalNarrowSelection,
        data: { shelves: [{ slug: 'web', cards: [{ heading: 'D' }] }] },
      });
      client.flushNow();
      await recoveredAgain;

      expect(requestsFor(mock, 'IncompleteA')).toHaveLength(4);
      stopA();
      stopB();
    } finally {
      warn.mockRestore();
    }
  });
});
