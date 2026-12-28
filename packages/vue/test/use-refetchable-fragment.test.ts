// @vitest-environment jsdom

import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, type PropType } from 'vue';
import type {
  Artifact,
  FragmentRef,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '@flamme-graphql/runtime';

import {
  bindClient,
  createFlamme,
  usePaginatedFragment,
  useQuery,
  useRefetchableFragment,
} from '../src/index.js';

interface UserPostsData {
  readonly id: string;
  readonly posts: readonly { readonly id: string; readonly title: string }[];
}

interface UserPostsInput {
  readonly filter?: string | null;
}

interface UserPostsKey {
  readonly ' $fragments': {
    readonly UserPosts: FragmentRef;
  };
}

interface UserQueryResult {
  readonly user: ({ readonly id: string } & UserPostsKey) | null;
}

const USER_POSTS_TARGET = {
  field: 'node',
  keyField: 'id',
  argName: 'id',
  argType: 'ID!',
  targetType: 'User',
  inlineFragment: true,
} as const;

const UserPostsRefetchQuery: Artifact<'query', unknown, { id: string; filter?: string | null }> = {
  name: 'UserPostsRefetchQuery',
  kind: 'query',
  hash: 'user-posts-refetch-hash',
  raw: `query UserPostsRefetchQuery($id: ID!, $filter: String = "ALL") {
  node(id: $id) {
    __typename
    ... on User {
      id
      posts(filter: $filter) {
        id
        title
        __typename
      }
      __typename
    }
  }
}
`,
  rootType: 'Query',
  stripVariables: [],
  refetchTarget: USER_POSTS_TARGET,
  input: {
    fields: { id: 'ID!', filter: 'String' },
    types: {},
    defaults: { filter: 'ALL' },
    runtimeScalars: {},
  },
  selection: {
    fields: {
      node: {
        type: 'Node',
        modifiers: 'Node',
        keyRaw: 'node(id:$id)',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
          },
        },
        abstractFields: {
          User: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
              posts: {
                type: 'Post',
                modifiers: '[Post!]!',
                keyRaw: 'posts(filter:$filter)',
                visible: true,
                selection: {
                  fields: {
                    __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                    id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                    title: { type: 'String', modifiers: 'String!', keyRaw: 'title', visible: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  pluginData: {},
};

const UserPosts: Artifact<'fragment', UserPostsData, UserPostsInput, UserPostsKey> = {
  name: 'UserPosts',
  kind: 'fragment',
  hash: 'user-posts-frag-hash',
  raw: 'fragment UserPosts on User { id posts(filter: $filter) { id title __typename } __typename }\n',
  rootType: 'User',
  stripVariables: [],
  refetchArtifact: UserPostsRefetchQuery,
  refetchTarget: USER_POSTS_TARGET,
  input: {
    fields: { filter: 'String' },
    types: {},
    defaults: { filter: 'ALL' },
    runtimeScalars: {},
  },
  selection: {
    fields: {
      __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
      id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
      posts: {
        type: 'Post',
        modifiers: '[Post!]!',
        keyRaw: 'posts(filter:$filter)',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            title: { type: 'String', modifiers: 'String!', keyRaw: 'title', visible: true },
          },
        },
      },
    },
  },
  pluginData: {},
};

const UserPageQuery: Artifact<'query', UserQueryResult, { id: string }> = {
  name: 'UserPageQuery',
  kind: 'query',
  hash: 'user-page-query-hash',
  raw: 'query UserPageQuery($id: ID!) { user(id: $id) { id posts(filter: "ALL") { id title __typename } __typename } }\n',
  rootType: 'Query',
  stripVariables: [],
  input: { fields: { id: 'ID!' }, types: {}, defaults: {}, runtimeScalars: {} },
  selection: {
    fields: {
      user: {
        type: 'User',
        modifiers: 'User',
        keyRaw: 'user(id:$id)',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            posts: {
              type: 'Post',
              modifiers: '[Post!]!',
              keyRaw: 'posts(filter:"ALL")',
              visible: false,
              selection: {
                fields: {
                  __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                  id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                  title: { type: 'String', modifiers: 'String!', keyRaw: 'title', visible: true },
                },
              },
            },
          },
          fragments: {
            UserPosts: {
              arguments: { filter: { kind: 'StringValue', value: 'ALL' } },
            },
          },
        },
      },
    },
  },
  pluginData: {},
};

interface ProductReviewsData {
  readonly slug: string;
  readonly reviews: {
    readonly edges: readonly {
      readonly node: { readonly id: string; readonly body: string } | null;
    }[];
    readonly pageInfo: {
      readonly hasNextPage: boolean;
      readonly endCursor: string | null;
    };
  };
}

interface ProductReviewsKey {
  readonly ' $fragments': {
    readonly ProductReviews: FragmentRef;
  };
}

const PRODUCT_REVIEWS_REFETCH = {
  path: ['reviews'],
  method: 'cursor',
  mode: 'Infinite',
  pageSize: 2,
  embedded: true,
  targetType: 'Product',
  paginated: true,
  direction: 'forward',
} as const;

const PRODUCT_REVIEWS_TARGET = {
  field: 'product',
  keyField: 'slug',
  argName: 'handle',
  argType: 'String!',
  targetType: 'Product',
  inlineFragment: false,
} as const;

const ProductReviewsPaginationQuery: Artifact<'query'> = {
  name: 'ProductReviews_Pagination_Query',
  kind: 'query',
  hash: 'product-reviews-pagination-hash',
  raw: `query ProductReviews_Pagination_Query($handle: String!, $first: Int = 2, $after: String) {
  product(handle: $handle) {
    slug
    reviews(first: $first, after: $after) {
      edges {
        cursor
        node { id body __typename }
      }
      pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
    }
    __typename
  }
}
`,
  rootType: 'Query',
  stripVariables: [],
  refetch: PRODUCT_REVIEWS_REFETCH,
  refetchTarget: PRODUCT_REVIEWS_TARGET,
  input: {
    fields: { handle: 'String!', first: 'Int', after: 'String', last: 'Int', before: 'String' },
    types: {},
    defaults: { first: 2 },
    runtimeScalars: {},
  },
  selection: {
    fields: {
      product: {
        type: 'Product',
        modifiers: 'Product',
        keyRaw: 'product(handle:$handle)',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            slug: { type: 'String', modifiers: 'String!', keyRaw: 'slug', visible: true },
            reviews: {
              type: 'ReviewConnection',
              modifiers: 'ReviewConnection!',
              keyRaw: 'reviews::paginated',
              visible: true,
              pagination: {
                path: ['product', 'reviews'],
                method: 'cursor',
                mode: 'Infinite',
                pageSize: 2,
                embedded: true,
                targetType: 'Product',
                paginated: true,
                direction: 'forward',
                supportsForward: true,
                supportsBackward: false,
              },
              selection: {
                fields: {
                  edges: {
                    type: 'ReviewEdge',
                    modifiers: '[ReviewEdge!]!',
                    keyRaw: 'edges',
                    visible: true,
                    updates: ['append'],
                    selection: {
                      fields: {
                        cursor: {
                          type: 'String',
                          modifiers: 'String',
                          keyRaw: 'cursor',
                          visible: true,
                        },
                        node: {
                          type: 'Review',
                          modifiers: 'Review',
                          keyRaw: 'node',
                          visible: true,
                          selection: {
                            fields: {
                              __typename: {
                                type: 'String',
                                modifiers: 'String!',
                                keyRaw: '__typename',
                              },
                              id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                              body: {
                                type: 'String',
                                modifiers: 'String!',
                                keyRaw: 'body',
                                visible: true,
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                  pageInfo: {
                    type: 'PageInfo',
                    modifiers: 'PageInfo!',
                    keyRaw: 'pageInfo',
                    visible: true,
                    selection: {
                      fields: {
                        hasNextPage: {
                          type: 'Boolean',
                          modifiers: 'Boolean!',
                          keyRaw: 'hasNextPage',
                          visible: true,
                          updates: ['append'],
                        },
                        hasPreviousPage: {
                          type: 'Boolean',
                          modifiers: 'Boolean!',
                          keyRaw: 'hasPreviousPage',
                          visible: true,
                          updates: ['prepend'],
                        },
                        startCursor: {
                          type: 'String',
                          modifiers: 'String',
                          keyRaw: 'startCursor',
                          visible: true,
                          updates: ['prepend'],
                        },
                        endCursor: {
                          type: 'String',
                          modifiers: 'String',
                          keyRaw: 'endCursor',
                          visible: true,
                          updates: ['append'],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  pluginData: {},
};

const ProductReviewsFragment: Artifact<'fragment', ProductReviewsData, never, ProductReviewsKey> = {
  name: 'ProductReviews',
  kind: 'fragment',
  hash: 'product-reviews-frag-hash',
  raw: 'fragment ProductReviews on Product { slug reviews { edges { node { id body __typename } } pageInfo { hasNextPage endCursor } } __typename }\n',
  rootType: 'Product',
  stripVariables: [],
  refetch: PRODUCT_REVIEWS_REFETCH,
  paginationArtifact: ProductReviewsPaginationQuery,
  refetchTarget: PRODUCT_REVIEWS_TARGET,
  selection: ProductReviewsPaginationQuery.selection.fields?.['product']?.selection ?? {
    fields: {},
  },
  pluginData: {},
};

const ProductPageQuery: Artifact<
  'query',
  { product: ({ slug: string } & ProductReviewsKey) | null },
  { handle: string }
> = {
  name: 'ProductPageQuery',
  kind: 'query',
  hash: 'product-page-query-hash',
  raw: 'query ProductPageQuery($handle: String!) { product(handle: $handle) { slug __typename } }\n',
  rootType: 'Query',
  stripVariables: [],
  input: { fields: { handle: 'String!' }, types: {}, defaults: {}, runtimeScalars: {} },
  selection: {
    fields: {
      product: {
        type: 'Product',
        modifiers: 'Product',
        keyRaw: 'product(handle:$handle)',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            slug: { type: 'String', modifiers: 'String!', keyRaw: 'slug', visible: true },
            ...(ProductReviewsFragment.selection.fields?.['reviews'] === undefined
              ? {}
              : {
                  reviews: {
                    ...ProductReviewsFragment.selection.fields['reviews'],
                    visible: false,
                  },
                }),
          },
          fragments: {
            ProductReviews: { arguments: {} },
          },
        },
      },
    },
  },
  pluginData: {},
};

function flush(): Promise<void> {
  return Array.from({ length: 8 }).reduce<Promise<void>>(
    (chain) => chain.then(() => Promise.resolve()).then(() => nextTick()),
    Promise.resolve(),
  );
}

describe('useRefetchableFragment and non-Node resolveQuery pagination (FLM-69)', () => {
  it('refetches with updated variables, exposes pending/refetching/errors, and updates DOM reactively', async () => {
    const requests: TransportRequest[] = [];
    const resolvers: Array<() => void> = [];
    let shouldFail = false;

    const transport: TransportFn = async (request) => {
      requests.push(request);
      if (request.operationName === 'UserPageQuery') {
        return {
          data: {
            user: {
              __typename: 'User',
              id: 'u1',
              posts: [{ __typename: 'Post', id: 'p1', title: 'Hello' }],
            },
          },
        };
      }
      if (request.operationName === 'UserPostsRefetchQuery') {
        await new Promise<void>((resolve) => {
          resolvers.push(resolve);
        });
        if (shouldFail) {
          return {
            data: null,
            errors: [{ message: 'filter rejected' }],
          };
        }
        const filter = request.variables['filter'];
        return {
          data: {
            node: {
              __typename: 'User',
              id: 'u1',
              posts:
                filter === 'ARCHIVED'
                  ? [{ __typename: 'Post', id: 'p2', title: 'Archived Note' }]
                  : [{ __typename: 'Post', id: 'p1', title: 'Hello Fresh' }],
            },
          },
        };
      }
      throw new Error(`unexpected op ${request.operationName}`);
    };

    const flamme = createFlamme({ fetch: transport });
    let capturedRefetch: ((vars?: Partial<UserPostsInput>) => Promise<void>) | undefined;
    let capturedErrors: { value: readonly { readonly message: string }[] | null } | undefined;
    let capturedRefetching: { value: boolean } | undefined;

    const Child = defineComponent({
      props: { user: { type: Object as PropType<UserPostsKey>, required: true } },
      setup(props) {
        const handle = useRefetchableFragment(() => props.user, UserPosts);
        capturedRefetch = (vars) => handle.refetch(vars);
        capturedErrors = handle.errors;
        capturedRefetching = handle.refetching;
        return () =>
          h(
            'div',
            { 'data-pending': String(handle.pending.value) },
            (handle.data.value?.posts ?? []).map((p) => p.title).join(','),
          );
      },
    });

    const Parent = defineComponent({
      setup() {
        const q = useQuery(UserPageQuery, () => ({ id: 'u1' }));
        return () => (q.data.value?.user ? h(Child, { user: q.data.value.user }) : h('span'));
      },
    });

    const wrapper = mount(Parent, { global: { plugins: [flamme.plugin] } });
    await flush();
    expect(wrapper.text()).toBe('Hello');

    const first = capturedRefetch?.({ filter: 'ARCHIVED' });
    await flush();
    expect(capturedRefetching?.value).toBe(true);
    expect(wrapper.find('div').attributes('data-pending')).toBe('true');

    resolvers.shift()?.();
    await first;
    await nextTick();

    expect(capturedRefetching?.value).toBe(false);
    expect(capturedErrors?.value).toBeNull();
    expect(wrapper.text()).toBe('Archived Note');
    expect(requests.at(-1)?.operationName).toBe('UserPostsRefetchQuery');
    expect(requests.at(-1)?.variables).toEqual({ id: 'u1', filter: 'ARCHIVED' });

    shouldFail = true;
    const failed = capturedRefetch?.({ filter: 'BAD' });
    await flush();
    resolvers.shift()?.();
    await failed;
    await nextTick();

    expect(capturedErrors?.value?.[0]?.message).toBe('filter rejected');
    expect(wrapper.text()).toBe('Archived Note');

    wrapper.unmount();
    flamme.client.dispose();
  });

  it('aborts a superseded in-flight refetch and only commits the latest response', async () => {
    const abortedSignals: boolean[] = [];
    const pending: Array<{
      readonly filter: string;
      readonly signal: AbortSignal | undefined;
      readonly resolve: (value: TransportResponse) => void;
    }> = [];

    const transport: TransportFn = (request, signal) => {
      if (request.operationName === 'UserPageQuery') {
        return Promise.resolve({
          data: {
            user: {
              __typename: 'User',
              id: 'u1',
              posts: [{ __typename: 'Post', id: 'p1', title: 'Initial' }],
            },
          },
        });
      }
      return new Promise<TransportResponse>((resolve) => {
        signal?.addEventListener('abort', () => {
          abortedSignals.push(true);
        });
        pending.push({
          filter: String(request.variables['filter']),
          signal,
          resolve,
        });
      });
    };

    const flamme = createFlamme({ fetch: transport });
    let capturedRefetch: ((vars?: Partial<UserPostsInput>) => Promise<void>) | undefined;

    const Child = defineComponent({
      props: { user: { type: Object as PropType<UserPostsKey>, required: true } },
      setup(props) {
        const handle = useRefetchableFragment(() => props.user, UserPosts);
        capturedRefetch = (vars) => handle.refetch(vars);
        return () => h('div', (handle.data.value?.posts ?? []).map((p) => p.title).join(','));
      },
    });

    const Parent = defineComponent({
      setup() {
        const q = useQuery(UserPageQuery, () => ({ id: 'u1' }));
        return () => (q.data.value?.user ? h(Child, { user: q.data.value.user }) : h('span'));
      },
    });

    const wrapper = mount(Parent, { global: { plugins: [flamme.plugin] } });
    await flush();

    const slow = capturedRefetch?.({ filter: 'SLOW' });
    await flush();
    const fast = capturedRefetch?.({ filter: 'FAST' });
    await flush();

    expect(abortedSignals).toEqual([true]);
    expect(pending).toHaveLength(2);

    pending[1]?.resolve({
      data: {
        node: {
          __typename: 'User',
          id: 'u1',
          posts: [{ __typename: 'Post', id: 'p-fast', title: 'Fast Winner' }],
        },
      },
    });
    await fast;
    await nextTick();
    expect(wrapper.text()).toBe('Fast Winner');

    pending[0]?.resolve({
      data: {
        node: {
          __typename: 'User',
          id: 'u1',
          posts: [{ __typename: 'Post', id: 'p-slow', title: 'Stale Loser' }],
        },
      },
    });
    await slow;
    await nextTick();
    expect(wrapper.text()).toBe('Fast Winner');

    wrapper.unmount();
    flamme.client.dispose();
  });

  it('paginates a non-Node fragment using resolveQuery keyField/argName mapping', async () => {
    const requests: TransportRequest[] = [];
    const transport = vi.fn<TransportFn>(async (request) => {
      requests.push(request);
      if (request.operationName === 'ProductPageQuery') {
        return {
          data: {
            product: {
              __typename: 'Product',
              slug: 'flamme-mug',
              reviews: {
                edges: [{ cursor: 'c1', node: { __typename: 'Review', id: 'r1', body: 'Great' } }],
                pageInfo: {
                  hasNextPage: true,
                  hasPreviousPage: false,
                  startCursor: 'c1',
                  endCursor: 'c1',
                },
              },
            },
          },
        };
      }
      if (request.operationName === 'ProductReviews_Pagination_Query') {
        return {
          data: {
            product: {
              __typename: 'Product',
              slug: 'flamme-mug',
              reviews: {
                edges: [
                  { cursor: 'c2', node: { __typename: 'Review', id: 'r2', body: 'Awesome' } },
                ],
                pageInfo: {
                  hasNextPage: false,
                  hasPreviousPage: true,
                  startCursor: 'c2',
                  endCursor: 'c2',
                },
              },
            },
          },
        };
      }
      throw new Error(`unexpected op ${request.operationName}`);
    });

    const flamme = createFlamme({
      fetch: transport,
      keys: { Product: ['slug'] },
    });

    let loadNext: (() => Promise<void>) | undefined;

    const Child = defineComponent({
      props: { product: { type: Object as PropType<ProductReviewsKey>, required: true } },
      setup(props) {
        const paged = usePaginatedFragment(() => props.product, ProductReviewsFragment);
        loadNext = () => paged.loadNextPage();
        return () =>
          h(
            'div',
            (paged.data.value?.reviews.edges ?? []).map((e) => e.node?.body ?? '').join(','),
          );
      },
    });

    const Parent = defineComponent({
      setup() {
        const q = useQuery(ProductPageQuery, () => ({ handle: 'flamme-mug' }));
        return () =>
          q.data.value?.product ? h(Child, { product: q.data.value.product }) : h('span');
      },
    });

    const wrapper = mount(Parent, { global: { plugins: [flamme.plugin] } });
    await flush();
    expect(wrapper.text()).toBe('Great');

    await loadNext?.();
    await flush();
    expect(wrapper.text()).toBe('Great,Awesome');
    const pageRequest = requests.find((r) => r.operationName === 'ProductReviews_Pagination_Query');
    expect(pageRequest?.variables['handle']).toBe('flamme-mug');
    expect(pageRequest?.variables['after']).toBe('c1');

    wrapper.unmount();
    flamme.client.dispose();
  });

  it('handles missing companion, null parent, parent prop change, error normalization, disposal, and bindClient', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let rejectWith: unknown = null;
    const flamme = createFlamme({
      clients: {
        shop: {
          fetch: (request) => {
            if (request.operationName === 'UserPageQuery') {
              const id = String(request.variables['id']);
              return Promise.resolve({
                data: {
                  user: {
                    __typename: 'User',
                    id,
                    posts: [{ __typename: 'Post', id: `${id}-p1`, title: `User ${id}` }],
                  },
                },
              });
            }
            if (rejectWith !== null) {
              const err = rejectWith;
              rejectWith = null;
              return Promise.reject(err);
            }
            return Promise.resolve({
              data: {
                node: {
                  __typename: 'User',
                  id: String(request.variables['id']),
                  posts: [{ __typename: 'Post', id: 'p-same', title: 'Same Vars Refreshed' }],
                },
              },
            });
          },
        },
      },
    });

    const shop = bindClient('shop');
    const noCompanion: Artifact<'fragment', UserPostsData, UserPostsInput, UserPostsKey> = {
      name: 'NoCompanionPosts',
      kind: 'fragment',
      hash: 'no-comp-1',
      raw: UserPosts.raw,
      rootType: 'User',
      stripVariables: [],
      selection: UserPosts.selection,
      pluginData: {},
    };

    let noCompHandle!: ReturnType<typeof useRefetchableFragment<typeof noCompanion>>;
    let boundHandle!: ReturnType<typeof useRefetchableFragment<typeof UserPosts>>;
    const userId = { value: 'u1' };

    const Harness = defineComponent({
      props: {
        uid: { type: String, required: true },
        showUser: { type: Boolean, default: true },
      },
      setup(props) {
        const q = useQuery({ ...UserPageQuery, client: 'shop' }, () => ({ id: props.uid }));
        noCompHandle = useRefetchableFragment(() => (props.showUser ? q.data.value?.user : null), {
          ...noCompanion,
          client: 'shop',
        });
        boundHandle = shop.useRefetchableFragment(
          () => (props.showUser ? q.data.value?.user : null),
          UserPosts,
        );
        return () => h('div', boundHandle.data.value?.posts.map((p) => p.title).join(',') ?? '');
      },
    });

    const wrapper = mount(Harness, {
      props: { uid: userId.value, showUser: false },
      global: { plugins: [flamme.plugin] },
    });
    await flush();

    await boundHandle.refetch();
    expect(boundHandle.errors.value).toBeNull();

    await noCompHandle.refetch();
    expect(warnSpy).toHaveBeenCalled();

    await wrapper.setProps({ showUser: true });
    await flush();
    expect(wrapper.text()).toBe('User u1');

    await boundHandle.refetch(undefined, { policy: 'NetworkOnly' });
    await nextTick();
    expect(wrapper.text()).toBe('Same Vars Refreshed');

    rejectWith = new Error('transport exploded');
    await boundHandle.refetch({ filter: 'ERR1' });
    expect(boundHandle.errors.value?.[0]?.message).toContain('rejected before a response existed');

    const shopClient = flamme.clients.shop;
    if (shopClient === undefined) {
      throw new Error('expected shop client');
    }
    const refetchSpy = vi
      .spyOn(shopClient, 'refetchFragment')
      .mockRejectedValueOnce(new Error('direct error'))
      .mockRejectedValueOnce({ message: 'plain object failure' })
      .mockRejectedValueOnce('raw string failure');

    await boundHandle.refetch({ filter: 'ERR2' });
    expect(boundHandle.errors.value).toEqual([{ message: 'direct error' }]);

    await boundHandle.refetch({ filter: 'ERR3' });
    expect(boundHandle.errors.value).toEqual([{ message: 'plain object failure' }]);

    await boundHandle.refetch({ filter: 'ERR4' });
    expect(boundHandle.errors.value).toEqual([{ message: 'raw string failure' }]);

    refetchSpy.mockRestore();

    await wrapper.setProps({ uid: 'u2' });
    await flush();
    expect(wrapper.text()).toBe('User u2');

    wrapper.unmount();
    await boundHandle.refetch({ filter: 'AFTER_UNMOUNT' });
    expect(boundHandle.refetching.value).toBe(false);

    warnSpy.mockRestore();
    flamme.dispose();
  });

  it('tracks refetching, records loader errors, and cancels stale loads on parent rebind with loadRefetchArtifact', async () => {
    const requests: TransportRequest[] = [];
    const flamme = createFlamme({
      keys: { User: ['id'], Post: ['id'] },
      fetch: async (request) => {
        requests.push(request);
        if (request.operationName === 'UserPageQuery') {
          const id = String(request.variables['id']);
          return {
            data: {
              user: {
                __typename: 'User',
                id,
                posts: [{ __typename: 'Post', id: `${id}-p1`, title: `User ${id}` }],
              },
            },
          };
        }
        return {
          data: {
            node: {
              __typename: 'User',
              id: String(request.variables['id']),
              posts: [{ __typename: 'Post', id: 'refetched', title: 'Refetched' }],
            },
          },
        };
      },
    });

    let mode: 'reject' | 'defer' = 'reject';
    let resolveChunk!: (value: Artifact<'query'>) => void;
    const { refetchArtifact: _, ...withoutStatic } = UserPosts;
    const LazyUserPosts: typeof UserPosts = {
      ...withoutStatic,
      loadRefetchArtifact: () => {
        if (mode === 'reject') {
          return Promise.reject(new Error('lazy chunk offline'));
        }
        return new Promise<Artifact<'query'>>((resolve) => {
          resolveChunk = resolve;
        });
      },
    };

    let handle!: ReturnType<typeof useRefetchableFragment<typeof LazyUserPosts>>;
    const Harness = defineComponent({
      props: { uid: { type: String, required: true } },
      setup(props) {
        const q = useQuery(UserPageQuery, () => ({ id: props.uid }));
        handle = useRefetchableFragment(() => q.data.value?.user, LazyUserPosts);
        return () => h('div', handle.data.value?.posts.map((p) => p.title).join(',') ?? '');
      },
    });

    const wrapper = mount(Harness, {
      props: { uid: 'u1' },
      global: { plugins: [flamme.plugin] },
    });
    await flush();
    expect(wrapper.text()).toBe('User u1');

    await handle.refetch({ filter: 'ARCHIVED' });
    expect(handle.refetching.value).toBe(false);
    expect(handle.errors.value).toEqual([{ message: 'lazy chunk offline' }]);

    mode = 'defer';
    const pendingRefetch = handle.refetch({ filter: 'ARCHIVED' });
    expect(handle.refetching.value).toBe(true);

    await wrapper.setProps({ uid: 'u2' });
    await flush();
    expect(handle.refetching.value).toBe(false);
    expect(wrapper.text()).toBe('User u2');

    resolveChunk(UserPostsRefetchQuery);
    await pendingRefetch;
    expect(requests.filter((r) => r.operationName === 'UserPostsRefetchQuery')).toHaveLength(0);
    expect(wrapper.text()).toBe('User u2');

    wrapper.unmount();
    flamme.dispose();
  });
});
