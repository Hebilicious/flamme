/**
 * The artifact format (§3.2, D2).
 *
 * This is the canonical site for the artifact types: generated artifact modules import them from
 * `@flamme-graphql/runtime` directly, and `@flamme-graphql/core` imports them with `import type` only
 * (§2.2 rule 2). An artifact is plain data and is never mutated by the runtime.
 */

import type { ScalarCodecs } from './scalars.js';

/** The four document kinds. Lowercase deliberately (D2); Houdini's literals are `HoudiniQuery`, … */
export type ArtifactKind = 'query' | 'fragment' | 'mutation' | 'subscription';

/** Cache policies (D5). Declared once; §5.5 and §7.8 reference this declaration. */
export type CachePolicy = 'CacheOrNetwork' | 'NetworkOnly' | 'CacheAndNetwork' | 'CacheOnly';

/** Where a cache read's data came from. */
export type DataSource = 'cache' | 'network' | 'partial' | 'optimistic';

/**
 * One compiler output. Framework-agnostic and frozen; the runtime never mutates an artifact.
 *
 * `__data`, `__input` and `__key` are phantom carriers: they are declared here and added by the
 * generated cast (`const document: Info = artifact as unknown as Info`), never present on the
 * runtime object. They exist so `typeof import('./Info').default` is usable as a hook argument
 * (§3.1, the `TypedDocumentNode` technique).
 */
export interface Artifact<
  out K extends ArtifactKind = ArtifactKind,
  out TData = unknown,
  out TInput = unknown,
  out TKey = unknown,
> {
  readonly name: string;
  readonly kind: K;
  /**
   * The client this document belongs to (`spec/spec.md` §4.10). The compiler bakes it into every
   * artifact of a multi-client project, which is how `useQuery(Artifact)` resolves the cache and
   * transport the document was validated against without a client argument at the call site.
   * Absent for a single-schema project.
   */
  readonly client?: string;
  /**
   * sha256 hex of `raw` **exactly as stored**, trailing newline included; no `trim()`, no
   * normalization. The document id used for dedupe, persisted queries and HMR (§4.6).
   */
  readonly hash: string;
  /** The operation plus every transitively referenced fragment, printed and sorted by name. */
  readonly raw: string;
  readonly rootType: string;
  readonly selection: SubscriptionSelection;
  readonly input?: InputObject;
  /** Variables that survive printing but are unused by the operation. */
  readonly stripVariables: readonly string[];
  readonly refetch?: RefetchSpec;
  /**
   * The companion query a **paginated fragment**'s page requests are sent as
   * (`<FragmentName>_Pagination_Query`, §7.3): the fragment's fields inlined into a query rooted at
   * its owner type. `Client.fetchFragmentPage` sends it, and the page it writes lands on the owner
   * record the fragment reads through. Absent on every other artifact.
   */
  readonly paginationArtifact?: Artifact<'query'>;
  /**
   * The companion query a `Node` (or `@refetchable` / `resolveQuery`) fragment refetches through
   * (`<FragmentName>_Refetch_Query` or `@refetchable(queryName:)`). Used for missing-field
   * recovery (`fetchMissing`), client-mode `@defer`, and `useRefetchableFragment`.
   */
  readonly refetchArtifact?: Artifact<'query'>;
  /**
   * Lazy dynamic loader for an implicit `Node` / `resolveQuery` fragment's refetch companion
   * (`<FragmentName>_Refetch_Query`), keeping unused companions out of initial production bundles.
   */
  readonly loadRefetchArtifact?: () => Promise<Artifact<'query'>>;
  /** Target metadata describing how to re-resolve this fragment's owner record. */
  readonly refetchTarget?: RefetchTargetSpec;
  /**
   * Refetch companion queries for deferred named fragment spreads owned by this document, keyed by
   * fragment name. Used for client-mode `@defer` (`defer: 'client'`) and targeted per-label retry.
   */
  readonly clientDeferredArtifacts?: Readonly<Record<string, Artifact<'query'>>>;
  readonly operations?: readonly ListOperation[];
  readonly pluginData: Readonly<Record<string, unknown>>;
  /** Queries only. */
  readonly policy?: CachePolicy;
  readonly partial?: boolean;
  /** Present when the document or any selection carries `@loading`. */
  readonly enableLoadingState?: 'local' | 'global';
  /**
   * `true` when a field of the document is marked `@optimisticKey` (§7.14): the document can create
   * a record whose server id is not known yet, and the mutation writes it under a generated id that
   * the confirmation remaps. Absent otherwise.
   */
  readonly optimisticKeys?: boolean;
  /**
   * Every `@defer`/`@stream` target in the document, sorted by label (§7.13). Absent for a document
   * that declares none, which is what keeps a non-incremental artifact byte-identical.
   */
  readonly deferred?: readonly DeferredSpec[];
  /**
   * Runtime custom scalar codecs compiled from `flamme.config.ts` (`marshal` / `unmarshal`).
   * Absent when no custom scalar in this document defines runtime hooks.
   */
  readonly scalars?: ScalarCodecs;

  /** @internal phantom result carrier — never present at runtime. */
  readonly __data?: TData;
  /** @internal phantom variables carrier — never present at runtime. */
  readonly __input?: TInput;
  /** @internal phantom fragment-reference carrier — never present at runtime. */
  readonly __key?: TKey;
}

/** The generated handle's result type, read off the phantom carrier. */
export type ArtifactData<A> = A extends { readonly __data?: infer D } ? D : never;
/** The generated handle's variables type, read off the phantom carrier. */
export type ArtifactInput<A> = A extends { readonly __input?: infer I } ? I : never;
/** The generated handle's fragment-reference type, read off the phantom carrier. */
export type ArtifactKey<A> = A extends { readonly __key?: infer K } ? K : never;

/** A normalized selection node: fields by response key, fragment spreads by name. */
export interface SubscriptionSelection {
  /** All field names in selection order when every field is an unconditional scalar keyed by its name. */
  readonly scalarKeys?: readonly string[];
  readonly fields?: Readonly<Record<string, FieldSpec>>;
  readonly fragments?: Readonly<Record<string, FragmentSpec>>;
  /** Inline fragments on abstract types, keyed by the concrete type condition. */
  readonly abstractFields?: Readonly<Record<string, SubscriptionSelection>>;
  /**
   * Aliased spreads (`...F(…) @as(name: "x")`, §7.15), keyed by alias. A masked read gives
   * each one its own property holding a reference shaped like the fragment's `$key`, so one record
   * can carry two bindings of one fragment.
   */
  readonly fragmentAliases?: Readonly<Record<string, FragmentAliasSpec>>;
}

export interface FieldSpec {
  /** The GraphQL type name of the field's value, with modifiers stripped (`SpeciesMoveConnection`). */
  readonly type: string;
  /**
   * The full GraphQL type string, `!` for non-null and one `]` per closed list level:
   * `Species`, `[Species!]!`, `SpeciesMoveConnection!`. List-ness and list depth are read from
   * here (§7.2 `depth` = number of `]`; §9.2 array types; §6.4 connection storage).
   */
  readonly modifiers: string;
  /** Field name plus arguments, before variable interpolation; `::paginated` for Infinite pagination. */
  readonly keyRaw: string;
  readonly selection?: SubscriptionSelection;
  readonly abstractFields?: Readonly<Record<string, SubscriptionSelection>>;
  /** `true` when the schema type is nullable (the outermost modifier is not `!`). */
  readonly nullable?: boolean;
  /**
   * `@required` on the field: non-null in the generated types, so a null or missing value at read
   * time nulls the enclosing object instead of producing a `null` where the type promises a value.
   */
  readonly required?: boolean;
  /** Included in masked reads. `false`/absent for injected internal fields (`__typename`). */
  readonly visible?: boolean;
  /** The field's value type is an interface or union. */
  readonly abstract?: boolean;
  /**
   * An abstract field with at least one direct child made non-null by `@required`: the one child
   * that is null lives in a single branch, so the read poisons the value with
   * `REQUIRED_MISSING_TYPENAME` instead of nulling every branch's data.
   */
  readonly abstractHasRequired?: boolean;
  readonly directives?: readonly DirectiveSpec[];
  /** Loading metadata. Absent when the field takes no part in a loading state. */
  readonly loading?: LoadingSpec;
  /** `@list` specification. */
  readonly list?: ListSpec;
  /** Arguments currently applied to a `@list` field, serialized for the list manager. */
  readonly filters?: Readonly<Record<string, GraphQLValue>>;
  /** `@paginate` specification (at most one per document, see §7.3). */
  readonly pagination?: PaginationSpec;
  /** Merge direction for a connection field under Infinite pagination. */
  readonly updates?: readonly ('append' | 'prepend')[];
  /** `@list` insert operations produced by a mutation payload at this field. */
  readonly operations?: readonly ListOperation[];
  /**
   * `@optimisticKey` on this field (§7.14): the field will hold a created record's server id, so an
   * optimistic write that leaves it unresolved gets a generated id. Only ever `true` on a key field.
   */
  readonly optimisticKey?: boolean;
  /**
   * `@stream` on this list field (§7.13): the initial payload carries `initialCount` items and the
   * rest arrive as `items` patches. Only `kind: 'list'` is recorded here; a deferred inline
   * fragment is recorded on the fields it contributes and in the artifact's `deferred` list.
   */
  readonly defer?: DeferredSpec;
}

export interface FragmentSpec {
  /** Evaluated fragment arguments in GraphQL value form; `{}` when the fragment takes none. */
  readonly arguments: Readonly<Record<string, GraphQLValue>>;
  /** The spread sits under a loading state: the reference is a placeholder while loading. */
  readonly loading?: boolean;
  /**
   * `@when` / `@when_not`: the conditions under which the spread's fields are part of the
   * selection. Absent means unconditional; several entries are a disjunction (the fields are in
   * the selection when any one condition holds). The writer uses this to keep the conditionally
   * spread fragment's fields out of the cache; the read drops the fields through the `when`
   * directives on the fields themselves.
   */
  readonly when?: readonly WhenCondition[];
  /**
   * `@defer` on this spread (§7.13): the fragment's fields are not part of the initial payload; they
   * arrive in a patch whose `path` is the object the spread sits on. The ` $fragments` entry for the
   * spread is written by the initial read anyway, which is what lets a child read the fragment with
   * `partial: true` before its fields arrive.
   */
  readonly defer?: DeferredSpec;
  /**
   * `@include`/`@skip` on the spread (§7.6). When they exclude it, the read writes the entry as
   * `undefined`: the reference is gone even when the fragment's data is cached, so the child reads
   * nothing and subscribes to nothing.
   */
  readonly directives?: readonly DirectiveSpec[];
  /**
   * Declared fragment variables the spread leaves unbound (no argument, no default, §7.15). They are
   * not in `arguments`, so the reference carries no key for them and a page request omits them,
   * which is what the wire did; the writer still sets them to `undefined` over the parent's
   * variables, so a parent variable that shares a name never leaks into the fragment's keys.
   */
  readonly unbound?: readonly string[];
  /**
   * The defaults of the fragment variables an argument passes a variable to (§7.15): when that
   * variable is unset, the reference carries the default, as the wire does.
   */
  readonly defaults?: Readonly<Record<string, GraphQLValue>>;
}

/** One aliased spread: the fragment it is a reference to, plus the spread's own members (§7.15). */
export interface FragmentAliasSpec {
  /** The fragment the alias names. */
  readonly fragment: string;
  /** The bound arguments, in GraphQL value form; evaluated into the reference's `variables`. */
  readonly arguments: Readonly<Record<string, GraphQLValue>>;
  /** The spread sits under a loading state. */
  readonly loading?: boolean;
  /** `@include`/`@skip` on the spread: when they exclude it, the alias is `undefined`. */
  readonly directives?: readonly DirectiveSpec[];
  /** Declared arguments the spread leaves unbound, as on `FragmentSpec.unbound`. */
  readonly unbound?: readonly string[];
  /** As on `FragmentSpec.defaults`. */
  readonly defaults?: Readonly<Record<string, GraphQLValue>>;
  /** The ` $fragments` entries the fragment's own spreads contribute to the alias's reference. */
  readonly fragments?: Readonly<Record<string, FragmentSpec>>;
}

/**
 * One `@defer`/`@stream` target (`spec/spec.md` §7.13). The directive stays in `raw` (the server
 * must see it); this is the artifact's own copy, so the runtime can attribute a patch and answer
 * "is this part of the response still pending?" without re-parsing the document.
 */
export interface DeferredSpec {
  /** The label a patch carries: `label:` when the document declared one, else a derived name. */
  readonly label: string;
  /** The author-written label on the originating fragment when uniquified on the wire. */
  readonly sourceLabel?: string;
  /** Owning fragment name when this `@defer` was declared inside a spread fragment. */
  readonly ownerFragment?: string;
  /**
   * Response-key path from the artifact root: the enclosing object for a `@defer` fragment, the
   * list field itself for a `@stream` field. `[]` is the document root.
   */
  readonly path: readonly string[];
  /** `fragment` for `@defer` (a spread or an inline fragment), `list` for `@stream`. */
  readonly kind: 'fragment' | 'list';
  /**
   * The `if:` argument as a serialized GraphQL value; absent means `true`. The server evaluates it,
   * and the runtime evaluates it too so a defer that the document switched off is never awaited.
   */
  readonly if?: GraphQLValue;
  /** `kind: 'fragment'` and the defer is on a named spread: the fragment the patch completes. */
  readonly fragment?: string;
  /** `kind: 'list'`: `@stream(initialCount: n)`, the literal or the default (0). */
  readonly initialCount?: number;
  /** `true` when compiled under `defer: 'client'` so the client fetches this fragment via its companion. */
  readonly client?: boolean;
}

/** The delivery state of one `@defer`/`@stream` target on a result (§7.13). */
export type DeferredStatus = 'pending' | 'ready' | 'failed';

/** Per-label delivery state: `pending` until the patch that completes the target is merged. */
export type DeferredState = Readonly<Record<string, DeferredStatus>>;

/** One `@when(argument: "x")` / `@when_not(argument: "x")` condition on a spread. */
export interface WhenCondition {
  /** The variable the directive's `argument:` names. */
  readonly variable: string;
  /** `true` for `@when`, `false` for `@when_not`. */
  readonly polarity: boolean;
}

export interface DirectiveSpec {
  readonly name: string;
  readonly arguments: Readonly<Record<string, GraphQLValue>>;
}

/**
 * A serialized GraphQL value. Deliberately flatter than Houdini's value nodes: a `Variable` carries
 * its name as a string rather than a nested `{kind:'Name', value}` node (§14).
 */
export type GraphQLValue =
  | { readonly kind: 'Variable'; readonly name: string }
  | { readonly kind: 'IntValue' | 'FloatValue'; readonly value: string }
  | { readonly kind: 'StringValue' | 'EnumValue'; readonly value: string }
  | { readonly kind: 'BooleanValue'; readonly value: boolean }
  | { readonly kind: 'NullValue' }
  | { readonly kind: 'ListValue'; readonly values: readonly GraphQLValue[] }
  | { readonly kind: 'ObjectValue'; readonly fields: Readonly<Record<string, GraphQLValue>> };

/**
 * The incremental view of a deferred selection (§7.13), the shape graphql-codegen's `Incremental<T>`
 * has: the complete type, or a view in which every key but the fragment marker is optional.
 *
 * A generated `has<Label>(value: Incremental<T>): value is T & {…}` predicate accepts the view a read
 * produces while the patch is outstanding and narrows it to the loaded one. Flamme keeps
 * ` $fragments` required in the partial variant on purpose: the marker is written by the read that
 * wrote the parent record, so it exists before the deferred fields do — that is what lets
 * `useFragment` return `partial: true` instead of "no reference".
 */
export type Incremental<T> =
  | T
  | {
      [P in keyof T]?: P extends ' $fragments' | '__typename' ? T[P] : never;
    };

/**
 * The frame discriminant every generated composite carries: `undefined` on the loaded branch,
 * `true` on a loading frame. Type-level only; the runtime marks frames with its own non-enumerable
 * symbol (§8.7, `LOADING_FRAME`).
 */
export interface FrameKey {
  readonly ' $loadingFrame'?: undefined;
}

/** `@loading`. `value` replaces the field with a Pending sentinel; `continue` descends into it. */
export interface LoadingSpec {
  readonly kind: 'value' | 'continue';
  /** Present for list fields under `@loading(count: n)`: `count` placeholders at `depth` list levels. */
  readonly list?: { readonly depth: number; readonly count: number };
}

/** How list inserts behave when the target edge of a paginated list still has unloaded pages. */
export type ListInsertMode = 'boundary' | 'visible';

/** `@list(name:)`. */
export interface ListSpec {
  readonly name: string;
  /** `true` when the list field is a connection (edges/pageInfo) rather than a plain list. */
  readonly connection: boolean;
  /** The element type name. */
  readonly type: string;
  /**
   * `@includeListID` on the list-declaring field: the read stamps the opaque list id
   * `"<parentRecordId>::<name>"` on the field's value as `__id`, so a mutation's
   * `@listID(value:)` can name exactly that list instance (§6.7).
   */
  readonly includeListID?: boolean;
  /**
   * `'boundary'` (default) holds inserts at an unloaded page edge (`hasNextPage`/`hasPreviousPage`)
   * until the edge loads or the server returns the item; `'visible'` shows inserts immediately.
   */
  readonly insert?: ListInsertMode;
}

/**
 * `@when` / `@when_not` on a list-operation spread (§6.7): the list filters the operation applies
 * under. Every entry is resolved against the **mutation's** variables and compared, by deep
 * equality, with the filter values the declaring field's own arguments resolved to at write time
 * (Houdini's `cache/lists.ts:524-553`). A filter the list never stored is `undefined`.
 */
export interface ListWhen {
  /** `@when(...)`: the list's stored filter must equal each entry. */
  readonly must?: Readonly<Record<string, GraphQLValue>>;
  /** `@when_not(...)`: the list's stored filter must equal none of them. */
  readonly mustNot?: Readonly<Record<string, GraphQLValue>>;
}

/** A cache mutation carried by a mutation payload for a `@list`. */
export interface ListOperation {
  readonly action: 'insert' | 'remove' | 'delete' | 'toggle' | 'modify' | 'upsert';
  readonly list: string;
  readonly position?: 'first' | 'last';
  /** `@allLists` sets `'all'`: the operation applies to every instance of the list name. */
  readonly target?: 'all' | 'single';
  readonly path?: readonly string[];
  /** `@when` / `@when_not`: the list filters the operation applies under. */
  readonly when?: ListWhen;
  /** `@listID(value:)`: an opaque list id `"<parentRecordId>::<listName>"`, literal or a variable. */
  readonly listID?: GraphQLValue;
  /** Overrides `ListSpec.insert` for this operation (`'boundary'` default, `'visible'` immediate). */
  readonly insert?: ListInsertMode;
}

/** `@paginate`. Attached to the paginated field; the artifact-level `refetch` is derived from it. */
export interface PaginationSpec {
  /** Field path from the artifact root to the connection field. */
  readonly path: readonly string[];
  readonly method: 'cursor' | 'offset';
  readonly mode: 'SinglePage' | 'Infinite';
  readonly pageSize: number;
  /** `true` when the paginated field is inside the document's own selection (a fragment). */
  readonly embedded: boolean;
  /** The type the page query is rooted at (`Query` for an operation, the owner type for a fragment). */
  readonly targetType: string;
  /** The paginated field's value type is a connection. */
  readonly paginated: boolean;
  readonly direction: 'forward' | 'backward' | 'both';
  readonly supportsForward: boolean;
  readonly supportsBackward: boolean;
  readonly cursorType?: string;
}

/** The projection the runtime's page handlers consume; generated from `PaginationSpec`. */
export interface RefetchSpec {
  readonly path: readonly string[];
  readonly method: 'cursor' | 'offset';
  readonly mode: 'SinglePage' | 'Infinite';
  readonly pageSize: number;
  readonly embedded: boolean;
  readonly targetType: string;
  readonly paginated: boolean;
  readonly direction: 'forward' | 'backward' | 'both';
}

/** Target metadata describing how a refetch or missing-field companion resolves an owner record. */
export interface RefetchTargetSpec {
  readonly field: string;
  readonly keyField: string;
  readonly argName: string;
  readonly argType: string;
  readonly targetType: string;
  readonly inlineFragment: boolean;
  readonly batchField?: string;
  readonly batchArg?: string;
  readonly batchArgType?: string;
}

/** Variables spec. `fields` maps a variable name to its GraphQL type string. */
export interface InputObject {
  readonly fields: Readonly<Record<string, string>>;
  /** Input object types reachable from the variables: type name → field name → type string. */
  readonly types: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Default values, already marshalled to plain JSON. */
  readonly defaults: Readonly<Record<string, unknown>>;
  /** `@__runtimeScalar` variable mappings (reserved; emitted empty in v1). */
  readonly runtimeScalars: Readonly<Record<string, string>>;
  /**
   * Variables the compiler synthesized for fragment variable defaults (§7.15): synthesized name →
   * the operation variable it copies when the caller provides that one. Otherwise its entry in
   * `defaults` applies, which is the fragment variable's default.
   */
  readonly derived?: Readonly<Record<string, string>>;
}

/** A normalized record id: `Type:id` (key fields joined by `__`) or `_ROOT_`. */
export type RecordId = string;
/** A document's variables, already marshalled from `$input`. */
export type Variables = Readonly<Record<string, unknown>>;
/**
 * A fragment subscription key: `${RecordId}::${Artifact['hash']}`, with `::${stable variables}`
 * appended when the reference carries bound arguments (§6.6), or `List:<name>::<hash>`.
 */
export type FragmentKey = string;

/** Occurrence identity carried across masked fragment references when a deferred request applies. */
export interface DeferredOccurrenceId {
  readonly requestId: number;
  readonly path: readonly (string | number)[];
}

/**
 * The payload stored under one ` $fragments` entry. This object plus its key is the entire coupling
 * between a parent's data and a child's fragment read (D2).
 */
export interface FragmentReference {
  readonly parent: RecordId;
  readonly variables: Variables;
  /** Optional deferred occurrence identity preserved across masked reads, rebinding, and hydration. */
  readonly deferredOccurrence?: DeferredOccurrenceId;
}

/**
 * The generated per-fragment alias for the payload above. A fragment's `$key` alias spells out one
 * member per spread so `defineProps<...>()` sees a plain object shape (D3, §8.9) and the emitted
 * literal is `FragmentReference` rather than a hand-written structural type.
 */
export type FragmentRef = FragmentReference;

/**
 * The runtime shape of the marker key itself; `fragmentKey = ' $fragments'` (leading space). An
 * entry is `undefined` when its spread's `@include`/`@skip` excludes it (§7.6).
 */
export type FragmentMarker = Readonly<Record<string, FragmentReference | undefined>>;

const loadedRefetchArtifacts = new WeakMap<Artifact, Promise<Artifact<'query'> | undefined>>();

/**
 * Resolves a fragment's refetch companion artifact, dynamically loading and caching
 * `loadRefetchArtifact` companions on first use.
 */
export function resolveRefetchArtifact(artifact: Artifact): Promise<Artifact<'query'> | undefined> {
  if (artifact.refetchArtifact !== undefined) {
    return Promise.resolve(artifact.refetchArtifact);
  }
  const loader = artifact.loadRefetchArtifact;
  if (loader === undefined) {
    return Promise.resolve(undefined);
  }
  let pending = loadedRefetchArtifacts.get(artifact);
  if (pending === undefined) {
    pending = loader().catch((error: unknown) => {
      loadedRefetchArtifacts.delete(artifact);
      throw error;
    });
    loadedRefetchArtifacts.set(artifact, pending);
  }
  return pending;
}

/** `true` when the document marks a field with `@optimisticKey` (artifact flag or field flag). */
export function hasOptimisticKeys(artifact: Artifact): boolean {
  return artifact.optimisticKeys === true || selectionHasOptimisticKey(artifact.selection);
}

function selectionHasOptimisticKey(selection: SubscriptionSelection): boolean {
  for (const spec of Object.values(selection.fields ?? {})) {
    if (spec.optimisticKey === true) {
      return true;
    }
    if (spec.selection !== undefined && selectionHasOptimisticKey(spec.selection)) {
      return true;
    }
    for (const branch of Object.values(spec.abstractFields ?? {})) {
      if (selectionHasOptimisticKey(branch)) {
        return true;
      }
    }
  }
  return false;
}
