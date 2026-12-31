import { expectTypeOf, test } from 'vitest';

import type {
  CacheSubscriptions,
  InMemoryStorage,
  ListManager,
  StaleManager,
  computeID,
  computeKey,
  evaluateKey,
  keyFieldsForType,
} from '../src/cache.js';
import type { DisposalStack } from '../src/disposal.js';
import {
  fragmentKey,
  isComplete,
  isLoaded,
  isPending,
  PendingValue,
  type PartialResult,
  type Artifact,
  type ArtifactData,
  type ArtifactInput,
  type ArtifactKey,
  type ArtifactKind,
  type Cache,
  type CacheConfig,
  type CacheLayer,
  type CacheMessage,
  type CachePolicy,
  type Client,
  type ClientConfig,
  type ClientDisposedError,
  type ClientPlugin,
  type ConnectionSnapshot,
  type DataSource,
  type DefaultQueryLifecycle,
  type DirectiveSpec,
  type DocumentStore,
  type DocumentStoreOptions,
  type FieldSpec,
  type FragmentKey,
  type FragmentMarker,
  type FragmentRef,
  type FragmentReference,
  type FragmentSpec,
  type FrameKey,
  type GarbageCollector,
  type GraphQLHttpError,
  type GraphQLResponseError,
  type GraphQLValue,
  type FlammeRuntimeError,
  type FlammeRuntimeErrorOptions,
  type HttpError,
  type InputObject,
  type ListHandle,
  type ListOperation,
  type ListSnapshot,
  type ListSpec,
  type LoadedBranchOf,
  type LoadingSpec,
  type LoadingType,
  type MissingFragmentSpreadError,
  type MissingRecordError,
  type MutationOptions,
  type NetworkError,
  type ObserveOptions,
  type PageInfo,
  type PageKey,
  type PaginationSpec,
  type PipelineStage,
  type QueryLifecycle,
  type QueryLifecycleOptions,
  type QueryOptions,
  type QueryResult,
  type ReadOptions,
  type ReadResult,
  type RecordId,
  type RefetchSpec,
  type RequestContext,
  type ResolvedClientConfig,
  type SendOptions,
  type SerializedCache,
  type SerializedPage,
  type SnapshotVersionMismatchError,
  type StorageSnapshot,
  type SubscribeFn,
  type SubscriptionSelection,
  type SubscriptionSpec,
  type SubscriptionTransportError,
  type TransportFn,
  type TransportRequest,
  type TransportResponse,
  type UnknownListError,
  type UnknownPaginationError,
  type Variables,
  type WriteOptions,
  type WriteResult,
  type createClient,
  type createQueryLifecycle,
  type cursorHandlers,
  type extractPageInfo,
} from '../src/index.js';

/**
 * §3.4 `SpriteInfo$key`, spelled exactly as the compiler emits it: the marker and nothing else.
 * The discriminant stays on `$data`'s loading variant, never on `$key` (D3, §8.9).
 */
type SpriteInfoKey = {
  readonly ' $fragments': { readonly SpriteInfo: FragmentRef };
};

test('the marker key is ` $fragments`, with its leading space', () => {
  const key: ' $fragments' = fragmentKey;
  expectTypeOf(key).toEqualTypeOf<' $fragments'>();
  expectTypeOf<keyof SpriteInfoKey>().toEqualTypeOf<' $fragments'>();
  expectTypeOf<SpriteInfoKey>().not.toHaveProperty(' $loadingFrame');
  expectTypeOf<SpriteInfoKey[' $fragments']>().toEqualTypeOf<{
    readonly SpriteInfo: FragmentRef;
  }>();
  expectTypeOf<{
    readonly $fragments: { readonly SpriteInfo: FragmentRef };
  }>().not.toExtend<SpriteInfoKey>();
  expectTypeOf<{
    readonly ' $fragments ': { readonly SpriteInfo: FragmentRef };
  }>().not.toExtend<SpriteInfoKey>();
});

test('FragmentMarker is the flat runtime shape stored under the marker key', () => {
  expectTypeOf<FragmentMarker>().toEqualTypeOf<
    Readonly<Record<string, FragmentReference | undefined>>
  >();
});

test('FragmentRef is the { parent, variables } payload with optional deferredOccurrence', () => {
  expectTypeOf<FragmentRef>().toEqualTypeOf<FragmentReference>();
  expectTypeOf<keyof FragmentRef>().toEqualTypeOf<'parent' | 'variables' | 'deferredOccurrence'>();
  expectTypeOf<FragmentRef['parent']>().toEqualTypeOf<RecordId>();
  expectTypeOf<FragmentRef['parent']>().toBeString();
  expectTypeOf<FragmentRef['variables']>().toEqualTypeOf<Variables>();
  expectTypeOf<{ readonly parent: RecordId }>().not.toExtend<FragmentRef>();
  expectTypeOf<{ readonly variables: Variables }>().not.toExtend<FragmentRef>();
  expectTypeOf<Record<string, never>>().not.toExtend<FragmentRef>();
});

type LoadedSpecies = {
  readonly id: number;
  readonly name: string;
  readonly ' $fragments': { readonly SpriteInfo: FragmentRef };
  readonly ' $loadingFrame'?: undefined;
};

type LoadingSpecies = {
  readonly id: LoadingType;
  readonly name: LoadingType;
  readonly ' $fragments': { readonly SpriteInfo: FragmentRef };
  readonly ' $loadingFrame': true;
};

type Species = LoadedSpecies | LoadingSpecies;

test('the frame discriminant is `undefined` on the loaded branch and `true` on a frame', () => {
  expectTypeOf<LoadedSpecies[' $loadingFrame']>().toEqualTypeOf<undefined>();
  expectTypeOf<LoadingSpecies[' $loadingFrame']>().toEqualTypeOf<true>();
  expectTypeOf<FrameKey[' $loadingFrame']>().toEqualTypeOf<undefined>();
  expectTypeOf<LoadedSpecies>().toExtend<FrameKey>();
  expectTypeOf<LoadingSpecies>().not.toExtend<FrameKey>();
});

test('LoadedBranchOf removes exactly the frames, and keeps placeholder leaves', () => {
  expectTypeOf<LoadedBranchOf<Species>>().toEqualTypeOf<LoadedSpecies>();
  expectTypeOf<LoadedBranchOf<LoadedSpecies>>().toEqualTypeOf<LoadedSpecies>();
  expectTypeOf<LoadedBranchOf<{ readonly ' $loadingFrame': true }>>().toBeNever();
  expectTypeOf<LoadedBranchOf<number | LoadingType>>().toEqualTypeOf<number | LoadingType>();
});

test('isPending narrows a leaf field to the placeholder, and the false branch is usable', () => {
  expectTypeOf<typeof isPending>().returns.toBeBoolean();
  expectTypeOf<typeof PendingValue>().toEqualTypeOf<LoadingType>();

  const leaf: number | LoadingType = Math.random() > 0.5 ? 1 : PendingValue;
  if (isPending(leaf)) {
    expectTypeOf(leaf).toExtend<LoadingType>();
  } else {
    expectTypeOf(leaf).toEqualTypeOf<number>();
  }
});

test('isLoaded narrows a result or a field union to its loaded branch', () => {
  const species: Species =
    Math.random() > 0.5
      ? {
          id: 1,
          name: 'Bulbasaur',
          ' $fragments': { SpriteInfo: { parent: 'Species:1', variables: {} } },
        }
      : {
          id: PendingValue,
          name: PendingValue,
          ' $fragments': { SpriteInfo: { parent: 'Species:1', variables: {} } },
          ' $loadingFrame': true,
        };
  if (isLoaded(species)) {
    expectTypeOf(species).toEqualTypeOf<LoadedSpecies>();
    expectTypeOf(species.name).toEqualTypeOf<string>();
  } else {
    expectTypeOf(species).toEqualTypeOf<LoadingSpecies>();
  }
});

test('a raw unmasked object is not assignable to a `$key` type (REQ-2.3)', () => {
  type UnmaskedSpecies = {
    readonly __typename: 'Species';
    readonly id: number;
    readonly name: string;
    readonly sprites: { readonly __typename: 'SpeciesSprites'; readonly front: string };
  };
  type MaskedSpecies = {
    readonly id: number;
    readonly name: string;
    readonly ' $fragments': { readonly SpriteInfo: FragmentRef };
    readonly ' $loadingFrame'?: undefined;
  };

  expectTypeOf<UnmaskedSpecies>().not.toExtend<SpriteInfoKey>();
  expectTypeOf<MaskedSpecies>().toExtend<SpriteInfoKey>();
  expectTypeOf<Record<string, never>>().not.toExtend<SpriteInfoKey>();
  expectTypeOf<object>().not.toExtend<SpriteInfoKey>();
});

test('every policy surface uses the one CachePolicy union', () => {
  expectTypeOf<CachePolicy>().toEqualTypeOf<
    'CacheOrNetwork' | 'NetworkOnly' | 'CacheAndNetwork' | 'CacheOnly'
  >();
  expectTypeOf<NonNullable<ClientConfig['cachePolicy']>>().toEqualTypeOf<CachePolicy>();
  expectTypeOf<NonNullable<QueryOptions['policy']>>().toEqualTypeOf<CachePolicy>();
  expectTypeOf<NonNullable<SendOptions['policy']>>().toEqualTypeOf<CachePolicy>();
  expectTypeOf<NonNullable<ObserveOptions<unknown>['policy']>>().toEqualTypeOf<CachePolicy>();
  expectTypeOf<NonNullable<Artifact['policy']>>().toEqualTypeOf<CachePolicy>();
  expectTypeOf<NonNullable<QueryResult['source']>>().toEqualTypeOf<DataSource>();
  expectTypeOf<string>().not.toExtend<CachePolicy>();
  expectTypeOf<'cache-or-network'>().not.toExtend<CachePolicy>();
});

type InfoResult = {
  readonly species: {
    readonly id: number;
    readonly name: string;
    readonly ' $fragments': {
      readonly SpeciesPreview: FragmentRef;
      readonly SpriteInfo: FragmentRef;
    };
    readonly ' $loadingFrame'?: undefined;
  } | null;
};

type InfoInput = { readonly id?: number };

const infoArtifact = {
  name: 'Info',
  kind: 'query',
  hash: 'f2e3a6dce54cc74c801622b8e1d2a4dd63a0928b6b41c380bb9b4cc69295bf76',
  raw: `query Info($id: Int! = 1) {
    species(id: $id, delay: 500) {
        __typename
        id
        name
        ...SpriteInfo
    }
}
`,
  rootType: 'Query',
  stripVariables: [] as Array<string>,
  selection: {
    fields: {
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species(id: $id, delay: 500)',
        nullable: true,
        loading: { kind: 'continue' },
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: {
              type: 'ID',
              modifiers: 'Int!',
              keyRaw: 'id',
              loading: { kind: 'value' },
              visible: true,
            },
            name: {
              type: 'String',
              modifiers: 'String!',
              keyRaw: 'name',
              loading: { kind: 'value' },
              visible: true,
            },
            moves: {
              type: 'SpeciesMoveConnection',
              modifiers: 'SpeciesMoveConnection!',
              keyRaw: 'moves(first: 1, after: null, last: null, before: null)',
              nullable: false,
              loading: { kind: 'continue' },
              visible: true,
              directives: [
                {
                  name: 'paginate',
                  arguments: { mode: { kind: 'EnumValue', value: 'SinglePage' } },
                },
              ],
              pagination: {
                path: ['species', 'moves'],
                method: 'cursor',
                mode: 'SinglePage',
                pageSize: 1,
                embedded: false,
                targetType: 'Species',
                paginated: true,
                direction: 'both',
                supportsForward: true,
                supportsBackward: false,
                cursorType: 'String',
              },
              selection: {
                fields: {
                  edges: {
                    type: 'SpeciesMoveEdge',
                    modifiers: '[SpeciesMoveEdge!]!',
                    keyRaw: 'edges',
                    loading: { kind: 'continue', list: { depth: 1, count: 1 } },
                    visible: true,
                    selection: {
                      fields: {
                        cursor: {
                          type: 'String',
                          modifiers: 'String',
                          keyRaw: 'cursor',
                          nullable: true,
                          loading: { kind: 'value' },
                          visible: false,
                        },
                        node: {
                          type: 'SpeciesMove',
                          modifiers: 'SpeciesMove',
                          keyRaw: 'node',
                          nullable: true,
                          loading: { kind: 'continue' },
                          visible: true,
                          selection: {
                            fields: {
                              __typename: {
                                type: 'String',
                                modifiers: 'String!',
                                keyRaw: '__typename',
                              },
                            },
                            fragments: { MoveDisplay: { arguments: {}, loading: true } },
                          },
                        },
                      },
                    },
                  },
                  pageInfo: {
                    type: 'PageInfo',
                    modifiers: 'PageInfo!',
                    keyRaw: 'pageInfo',
                    loading: { kind: 'continue' },
                    visible: false,
                    selection: {
                      fields: {
                        hasNextPage: {
                          type: 'Boolean',
                          modifiers: 'Boolean!',
                          keyRaw: 'hasNextPage',
                          loading: { kind: 'value' },
                          visible: true,
                        },
                        cursorTypeName: {
                          type: 'String',
                          modifiers: 'String',
                          keyRaw: 'cursorTypeName',
                          nullable: true,
                          visible: false,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          fragments: {
            SpeciesPreview: { arguments: {}, loading: true },
            SpriteInfo: { arguments: {}, loading: true },
          },
        },
      },
    },
  },
  input: {
    fields: { id: 'Int!' },
    types: {},
    defaults: { id: 1 },
    runtimeScalars: {},
  },
  refetch: {
    path: ['species', 'moves'],
    method: 'cursor',
    mode: 'SinglePage',
    pageSize: 1,
    embedded: false,
    targetType: 'Species',
    paginated: true,
    direction: 'both',
  },
  pluginData: {},
  enableLoadingState: 'global',
  policy: 'CacheOrNetwork',
  partial: false,
} as const;

test('the Artifact type accepts the §3.3 worked example', () => {
  const document: Artifact<'query', InfoResult, InfoInput, never> = infoArtifact;

  expectTypeOf(document).toExtend<Artifact>();
  expectTypeOf(document.kind).toEqualTypeOf<'query'>();
  expectTypeOf(document.selection.fields?.['species']).toExtend<FieldSpec | undefined>();
  expectTypeOf(
    infoArtifact.hash,
  ).toEqualTypeOf<'f2e3a6dce54cc74c801622b8e1d2a4dd63a0928b6b41c380bb9b4cc69295bf76'>();
  expectTypeOf(infoArtifact.rootType).toEqualTypeOf<'Query'>();
  expectTypeOf(infoArtifact.policy).toEqualTypeOf<'CacheOrNetwork'>();
  expectTypeOf(document.hash).toEqualTypeOf<string>();
  expectTypeOf(document.rootType).toEqualTypeOf<string>();
  expectTypeOf(document.policy).toEqualTypeOf<CachePolicy | undefined>();
  expectTypeOf(document.stripVariables).toEqualTypeOf<readonly string[]>();
});

test('the phantom carriers are extracted by the ArtifactData/Input/Key helpers', () => {
  type InfoHandle = Artifact<'query', InfoResult, InfoInput, never>;

  expectTypeOf<ArtifactData<InfoHandle>>().toEqualTypeOf<InfoResult>();
  expectTypeOf<ArtifactInput<InfoHandle>>().toEqualTypeOf<InfoInput>();
  expectTypeOf<ArtifactKey<InfoHandle>>().toBeNever();
  expectTypeOf<
    ArtifactData<Artifact<'fragment', InfoResult, never, SpriteInfoKey>>
  >().toEqualTypeOf<InfoResult>();
  expectTypeOf<
    ArtifactKey<Artifact<'fragment', InfoResult, never, SpriteInfoKey>>
  >().toEqualTypeOf<SpriteInfoKey>();
});

test('a malformed artifact is rejected: the required members are not optional', () => {
  const withoutSelection = {
    name: 'Info',
    kind: 'query',
    hash: 'h',
    raw: 'query Info { __typename }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
  } as const;
  // @ts-expect-error `selection` is required on every artifact (§3.2)
  const incomplete: Artifact<'query', InfoResult, InfoInput, never> = withoutSelection;
  expectTypeOf(incomplete).toExtend<Artifact<'query', InfoResult, InfoInput, never>>();

  expectTypeOf(withoutSelection).not.toExtend<Artifact<'query', InfoResult, InfoInput, never>>();

  const field: FieldSpec = { type: 'Species', modifiers: 'Species', keyRaw: 'species(id: $id)' };
  // @ts-expect-error `modifiers` carries the full GraphQL type string and is required (§3.2)
  const missingModifiers: FieldSpec = { type: 'Species', keyRaw: 'species(id: $id)' };
  expectTypeOf(field).toExtend<FieldSpec>();
  expectTypeOf(missingModifiers).toExtend<FieldSpec>();
});

test('the list and mutation-payload metadata are part of the artifact surface', () => {
  const list: ListSpec = { name: 'FavoriteSpecies', connection: false, type: 'Species' };
  const operation = {
    action: 'toggle',
    list: 'FavoriteSpecies',
    target: 'single',
  } as const satisfies ListOperation;

  const toggleFavorite: Artifact<'mutation', { readonly ok: boolean }, { readonly id: number }> = {
    name: 'ToggleFavorite',
    kind: 'mutation',
    hash: 'hash',
    raw: 'mutation ToggleFavorite($id: Int!) { toggleFavorite(id: $id) { ok } }',
    rootType: 'Mutation',
    selection: {
      fields: {
        toggleFavorite: {
          type: 'ToggleFavoriteOutput',
          modifiers: 'ToggleFavoriteOutput!',
          keyRaw: 'toggleFavorite(id: $id)',
        },
      },
    },
    input: { fields: { id: 'Int!' }, types: {}, defaults: {}, runtimeScalars: {} },
    stripVariables: [],
    operations: [operation],
    pluginData: {},
    optimisticKeys: false,
  };

  expectTypeOf(list).toExtend<ListSpec>();
  expectTypeOf(toggleFavorite.operations).toEqualTypeOf<readonly ListOperation[] | undefined>();
  expectTypeOf<GraphQLValue>().toExtend<GraphQLValue>();
});

test('the transport seam and the client config are the declared shapes', () => {
  expectTypeOf<PipelineStage>().toEqualTypeOf<
    'start' | 'beforeNetwork' | 'network' | 'afterNetwork' | 'end'
  >();
  expectTypeOf<TransportRequest['variables']>().toEqualTypeOf<Readonly<Record<string, unknown>>>();
  expectTypeOf<TransportRequest['artifact']>().toEqualTypeOf<Artifact>();
  expectTypeOf<TransportResponse['data']>().toEqualTypeOf<
    Readonly<Record<string, unknown>> | null | undefined
  >();
  expectTypeOf<ClientConfig['fetch']>().returns.toEqualTypeOf<Promise<TransportResponse>>();
  expectTypeOf<NonNullable<ClientConfig['plugins']>>().toEqualTypeOf<readonly ClientPlugin[]>();
  expectTypeOf<NonNullable<MutationOptions['optimistic']>>().toEqualTypeOf<
    Readonly<Record<string, unknown>>
  >();
  expectTypeOf<
    NonNullable<DocumentStoreOptions<unknown>['lifecycle']>
  >().toEqualTypeOf<QueryLifecycle>();
});

test('the lifecycle seam is a factory of QueryLifecycle (REQ-2.9)', () => {
  expectTypeOf<NonNullable<ClientConfig['lifecycle']>>().toEqualTypeOf<
    <TData>(options: QueryLifecycleOptions<TData>) => QueryLifecycle<TData>
  >();
  expectTypeOf<QueryLifecycle<InfoResult>['result']>().toEqualTypeOf<QueryResult<InfoResult>>();
  expectTypeOf<QueryLifecycle<InfoResult>['snapshot']>().toBeUnknown();
  expectTypeOf<QueryLifecycle<InfoResult>['fetch']>().returns.toEqualTypeOf<
    Promise<QueryResult<InfoResult>>
  >();
  expectTypeOf<QueryLifecycleOptions<InfoResult>['artifact']>().toEqualTypeOf<
    Artifact<'query' | 'fragment' | 'mutation' | 'subscription', InfoResult>
  >();
});

test('every runtime error carries its FLM code as a literal type', () => {
  expectTypeOf<NetworkError['code']>().toEqualTypeOf<'FLM3001'>();
  expectTypeOf<HttpError['code']>().toEqualTypeOf<'FLM3002'>();
  expectTypeOf<GraphQLHttpError['code']>().toEqualTypeOf<'FLM3003'>();
  expectTypeOf<SubscriptionTransportError['code']>().toEqualTypeOf<'FLM3004'>();
  expectTypeOf<MissingRecordError['code']>().toEqualTypeOf<'FLM4001'>();
  expectTypeOf<MissingFragmentSpreadError['code']>().toEqualTypeOf<'FLM4002'>();
  expectTypeOf<UnknownListError['code']>().toEqualTypeOf<'FLM4003'>();
  expectTypeOf<UnknownPaginationError['code']>().toEqualTypeOf<'FLM4004'>();
  expectTypeOf<SnapshotVersionMismatchError['code']>().toEqualTypeOf<'FLM4005'>();
  expectTypeOf<ClientDisposedError['code']>().toEqualTypeOf<'FLM4006'>();
  expectTypeOf<FlammeRuntimeError['code']>().toEqualTypeOf<`FLM${number}`>();
  expectTypeOf<NetworkError>().toExtend<FlammeRuntimeError>();
  expectTypeOf<HttpError>().toExtend<FlammeRuntimeError>();
});

test('the error fields have the declared types', () => {
  expectTypeOf<HttpError['status']>().toEqualTypeOf<number>();
  expectTypeOf<HttpError['body']>().toEqualTypeOf<string>();
  expectTypeOf<GraphQLHttpError['status']>().toEqualTypeOf<number>();
  expectTypeOf<MissingRecordError['type']>().toEqualTypeOf<string>();
  expectTypeOf<MissingFragmentSpreadError['parent']>().toEqualTypeOf<RecordId>();
  expectTypeOf<SnapshotVersionMismatchError['found']>().toEqualTypeOf<number>();
  expectTypeOf<SnapshotVersionMismatchError['expected']>().toEqualTypeOf<2>();
  expectTypeOf<NonNullable<FlammeRuntimeError['hint']>>().toEqualTypeOf<string>();
  expectTypeOf<NetworkError['cause']>().toEqualTypeOf<unknown>();
});

test('the error constructors take the message first, the code fields, then options', () => {
  expectTypeOf<ConstructorParameters<typeof HttpError>>().toEqualTypeOf<
    [message: string, status: number, body: string, options?: FlammeRuntimeErrorOptions | undefined]
  >();
  expectTypeOf<ConstructorParameters<typeof MissingFragmentSpreadError>>().toEqualTypeOf<
    [
      message: string,
      fragment: string,
      parent: RecordId,
      options?: FlammeRuntimeErrorOptions | undefined,
    ]
  >();
  expectTypeOf<ConstructorParameters<typeof SnapshotVersionMismatchError>>().toEqualTypeOf<
    [message: string, found: number, options?: FlammeRuntimeErrorOptions | undefined]
  >();
  expectTypeOf<ConstructorParameters<typeof ClientDisposedError>>().toEqualTypeOf<
    [message: string, options?: FlammeRuntimeErrorOptions | undefined]
  >();
});

/**
 * One reference per contract name the package exports, so a declaration that is missing, silently
 * dropped from the emitted `.d.ts`, or exported as a phantom value fails this test instead of a
 * later slice.
 */
type ContractSurface = {
  readonly artifact: Artifact<ArtifactKind, InfoResult, InfoInput, never>;
  readonly artifactData: ArtifactData<Artifact<'query', InfoResult>>;
  readonly artifactInput: ArtifactInput<Artifact<'query', unknown, InfoInput>>;
  readonly artifactKey: ArtifactKey<Artifact<'fragment', unknown, never, SpriteInfoKey>>;
  readonly input: InputObject;
  readonly selection: SubscriptionSelection;
  readonly field: FieldSpec;
  readonly fragmentSpec: FragmentSpec;
  readonly directive: DirectiveSpec;
  readonly loading: LoadingSpec;
  readonly pagination: PaginationSpec;
  readonly refetch: RefetchSpec;
  readonly policy: CachePolicy;
  readonly recordId: RecordId;
  readonly variables: Variables;
  readonly fragmentKey: FragmentKey;
  readonly client: Client;
  readonly clientConfig: ClientConfig;
  readonly resolvedConfig: ResolvedClientConfig;
  readonly createClient: typeof createClient;
  readonly transport: TransportFn;
  readonly transportRequest: TransportRequest;
  readonly transportResponse: TransportResponse;
  readonly responseError: GraphQLResponseError;
  readonly subscribe: SubscribeFn;
  readonly observe: ObserveOptions<InfoResult>;
  readonly queryOptions: QueryOptions;
  readonly mutation: MutationOptions;
  readonly store: DocumentStore<InfoResult>;
  readonly storeOptions: DocumentStoreOptions<InfoResult>;
  readonly send: SendOptions;
  readonly result: QueryResult<InfoResult>;
  readonly plugin: ClientPlugin;
  readonly stage: PipelineStage;
  readonly request: RequestContext<InfoResult>;
  readonly lifecycle: QueryLifecycle<InfoResult>;
  readonly defaultLifecycle: DefaultQueryLifecycle<InfoResult>;
  readonly lifecycleOptions: QueryLifecycleOptions<InfoResult>;
  readonly createQueryLifecycle: typeof createQueryLifecycle;
  readonly disposal: DisposalStack;
  readonly cache: Cache;
  readonly cacheConfig: CacheConfig;
  readonly cacheLayer: CacheLayer;
  readonly memory: InMemoryStorage;
  readonly storage: StorageSnapshot;
  readonly read: ReadOptions;
  readonly readResult: ReadResult<InfoResult>;
  readonly write: WriteOptions;
  readonly writeResult: WriteResult;
  readonly subscription: SubscriptionSpec;
  readonly cacheMessage: CacheMessage;
  readonly cacheSubscriptions: CacheSubscriptions;
  readonly list: ListHandle;
  readonly listManager: ListManager;
  readonly listSnapshot: ListSnapshot;
  readonly stale: StaleManager;
  readonly gc: GarbageCollector;
  readonly page: PageInfo;
  readonly connection: ConnectionSnapshot;
  readonly pageKey: PageKey;
  readonly serialized: SerializedCache;
  readonly serializedPage: SerializedPage;
  readonly computeKey: typeof computeKey;
  readonly evaluateKey: typeof evaluateKey;
  readonly computeID: typeof computeID;
  readonly keyFieldsForType: typeof keyFieldsForType;
  readonly extractPageInfo: typeof extractPageInfo;
  readonly cursorHandlers: typeof cursorHandlers;
};

test('every declared contract is importable as a type', () => {
  expectTypeOf<keyof ContractSurface>().not.toBeNever();
  expectTypeOf<ContractSurface['client']>().toExtend<Client>();
  expectTypeOf<ContractSurface['cache']>().toExtend<Cache>();
  expectTypeOf<ContractSurface['store']>().toExtend<DocumentStore<InfoResult>>();
  expectTypeOf<ContractSurface['result']>().toExtend<QueryResult<InfoResult>>();
  expectTypeOf<ContractSurface['serialized']>().toExtend<SerializedCache>();
  expectTypeOf<ContractSurface['stage']>().toEqualTypeOf<PipelineStage>();
  expectTypeOf<ContractSurface['createClient']>().returns.toExtend<Client>();
  expectTypeOf<ContractSurface['createQueryLifecycle']>().returns.toExtend<QueryLifecycle>();
  expectTypeOf<ContractSurface['cursorHandlers']>().returns.toHaveProperty('loadNextPage');
  expectTypeOf<ContractSurface['cursorHandlers']>().returns.toHaveProperty('previousCursor');
  expectTypeOf<ContractSurface['extractPageInfo']>().returns.toExtend<PageInfo>();
  expectTypeOf<ContractSurface['computeKey']>().returns.toBeString();
  expectTypeOf<ContractSurface['keyFieldsForType']>().returns.toEqualTypeOf<readonly string[]>();
});

test('isComplete narrows PartialResult to its exact complete type, preserving conditionals, nullables, fragment refs, and custom scalars', () => {
  type Complete = {
    readonly species: {
      readonly id: number;
      readonly name: string;
      readonly bio: string | null;
      readonly seenAt: Date | null;
      readonly note?: string | null;
      readonly ' $fragments': { readonly Card: FragmentRef };
    } | null;
  };
  type PartialView = PartialResult<
    {
      readonly species?: {
        readonly id?: number;
        readonly name?: string;
        readonly bio?: string | null;
        readonly seenAt?: Date | null;
        readonly note?: string | null;
        readonly ' $fragments': { readonly Card: FragmentRef };
      } | null;
    },
    Complete
  >;
  const data = null as PartialView | null;
  if (isComplete(data)) {
    expectTypeOf(data).toEqualTypeOf<Complete>();
  }
});

test('Client.query, mutate, and subscribe infer ArtifactInput<A> and make zero/optional-variable mutate options optional', () => {
  type RequiredVars = { readonly id: string };
  type OptionalVars = { readonly note?: string };
  type ZeroVars = Record<string, never>;
  type ResultData = { readonly ok: boolean };

  expectTypeOf(
    (
      client: Client,
      requiredQuery: Artifact<'query', ResultData, RequiredVars>,
      optionalQuery: Artifact<'query', ResultData, OptionalVars>,
      zeroQuery: Artifact<'query', ResultData, ZeroVars>,
      requiredMutation: Artifact<'mutation', ResultData, RequiredVars>,
      optionalMutation: Artifact<'mutation', ResultData, OptionalVars>,
      zeroMutation: Artifact<'mutation', ResultData, ZeroVars>,
      requiredSub: Artifact<'subscription', ResultData, RequiredVars>,
      zeroSub: Artifact<'subscription', ResultData, ZeroVars>,
    ): void => {
      void client.query(requiredQuery, { variables: { id: 'abc' } });
      // @ts-expect-error wrong variable type on typed query
      void client.query(requiredQuery, { variables: { id: 123 } });
      // @ts-expect-error missing required variables on typed query
      void client.query(requiredQuery);
      // @ts-expect-error missing required variables in options on typed query
      void client.query(requiredQuery, { policy: 'NetworkOnly' });

      void client.query(optionalQuery);
      void client.query(optionalQuery, { variables: { note: 'hi' } });
      // @ts-expect-error wrong optional variable type on typed query
      void client.query(optionalQuery, { variables: { note: 42 } });
      void client.query(zeroQuery);

      void client.mutate(requiredMutation, { variables: { id: 'abc' } });
      // @ts-expect-error wrong variable type on typed mutation
      void client.mutate(requiredMutation, { variables: { id: 123 } });
      // @ts-expect-error missing required options on typed mutation
      void client.mutate(requiredMutation);
      // @ts-expect-error missing required variables on typed mutation
      void client.mutate(requiredMutation, {});

      void client.mutate(zeroMutation);
      void client.mutate(zeroMutation, {});
      void client.mutate(zeroMutation, { signal: new AbortController().signal });
      void client.mutate(zeroMutation, { variables: {} });

      void client.mutate(optionalMutation);
      void client.mutate(optionalMutation, {});
      void client.mutate(optionalMutation, { variables: { note: 'hi' } });
      // @ts-expect-error wrong optional variable type on typed mutation
      void client.mutate(optionalMutation, { variables: { note: 42 } });

      client.subscribe(requiredSub, { variables: { id: 'abc' } }, { next: () => {} });
      // @ts-expect-error wrong variable type on typed subscription
      client.subscribe(requiredSub, { variables: { id: 123 } }, { next: () => {} });
      // @ts-expect-error missing required variables on typed subscription
      client.subscribe(requiredSub);
      client.subscribe(zeroSub);
      client.subscribe(zeroSub, {}, { next: () => {} });
    },
  ).toBeFunction();
});

const wrapGenericQuery = <TData, TInput extends Variables>(
  client: Client,
  artifact: Artifact<'query', TData, TInput>,
  variables: TInput,
): Promise<QueryResult<TData>> => client.query(artifact, { variables });

const wrapGenericMutate = <TData, TInput extends Variables>(
  client: Client,
  artifact: Artifact<'mutation', TData, TInput>,
  variables: TInput,
): Promise<QueryResult<TData>> => client.mutate(artifact, { variables });

const wrapGenericSubscribe = <TData, TInput extends Variables>(
  client: Client,
  artifact: Artifact<'subscription', TData, TInput>,
  variables: TInput,
): (() => void) => client.subscribe(artifact, { variables }, { next: () => {} });

const wrapGenericSubscribeNoHandlers = <TData, TInput extends Variables>(
  client: Client,
  artifact: Artifact<'subscription', TData, TInput>,
  variables: TInput,
): (() => void) => client.subscribe(artifact, { variables });

test('Client.query, mutate, and subscribe accept generic Artifact<K, TData, TInput> wrappers without casts', () => {
  expectTypeOf(wrapGenericQuery).toBeFunction();
  expectTypeOf(wrapGenericMutate).toBeFunction();
  expectTypeOf(wrapGenericSubscribe).toBeFunction();
  expectTypeOf(wrapGenericSubscribeNoHandlers).toBeFunction();
});

test('CacheFieldModifier rejects mistyped updater functions while preserving contextual typing', () => {
  expectTypeOf((cache: Cache): void => {
    cache.modify('Species:1', {
      name: (current) => {
        expectTypeOf(current).toEqualTypeOf<unknown>();
        return typeof current === 'string' ? current.toUpperCase() : 'unknown';
      },
      meta: { nested: true },
      // @ts-expect-error mistyped updater parameter must be rejected instead of matching object
      count: (current: number) => current + 1,
    });
  }).toBeFunction();
});
