# Houdini Core Architecture — source-verified research for a Vue port

Revision studied: `HoudiniGraphql/houdini` @ `00402734889890d2b022f40fdf2b8c9f2325c8e4` (HEAD, "Multiple fixes from Discord (#1747)"), cloned to `/tmp/hv-research/houdini`. Versions: `houdini` 2.0.10, `houdini-core` 2.0.8, `houdini-react` 2.3.0, `houdini-svelte` 3.0.5.

**The single most important discovery:** the compiler is no longer TypeScript. `packages/houdini-core` is a **Go binary** (99 `.go` files, ~57k LOC) that speaks WebSocket/stdio to a Node orchestrator and shares state through a **SQLite** file. `packages/houdini/src/codegen/**` does not exist in this checkout (shallow clone, 50 commits), and there are **no checked-in generated artifacts** anywhere in the repo, so everything below about codegen is read from the Go source and its byte-exact golden tests. The runtime is still TypeScript: `packages/houdini/src/runtime/**` (framework-agnostic) plus `packages/houdini-core/runtime/**` (the template copied into the project's `$houdini` directory).

One doc/source disagreement up front: `docs/svelte/03-loading-data/04-pagination.mdx:157` calls the paginated-fragment field `loading`, but the source exports `fetching` (`packages/houdini-svelte/runtime/stores/pagination/fragment.ts:378-395`) — **source wins**. `docs/shared/01-core/07-architecture.mdx` matches the WebSocket+SQLite model in `packages/houdini/src/lib/codegen.ts`.

---

## A. Package topology

| Package dir | npm name | Purpose | Framework |
|---|---|---|---|
| `packages/houdini-core` | `houdini-core` | **The compiler.** Go binary (`main.go`, `plugin/**`, root `plugins/**` SDK) plus the `$houdini` runtime *template* in TypeScript (`runtime/**`). Owns extraction, validation, artifact + type generation. | Agnostic / template is TS |
| `packages/houdini` | `houdini` | Node orchestrator, CLI, Vite plugin, and the **framework-agnostic runtime** (`src/runtime/**`: cache, documentStore, client, pagination, scalars). Depends on `houdini-core`. | Agnostic |
| `packages/houdini-react` | `houdini-react` | Go plugin (`plugin/**`) generates hooks, wrappers, route types; `runtime/**` is the hook source; `package/vite` holds the `graphql()` transform. | React |
| `packages/houdini-svelte` | `houdini-svelte` | Go plugin (`plugin/**`, incl. `generate/stores.go`) generates `load_*` and store classes; `runtime/**` holds the stores and `fragment()`. | Svelte |
| `packages/adapter-{auto,node,static,cloudflare}` | `houdini-adapter-*` | Deployment adapters for the built-in router (`Adapters` type, `src/lib/codegen.ts:84-102`). | SvelteKit router |
| `packages/create-houdini` | `create-houdini` | Scaffolding CLI. | n/a |
| `packages/houdini-lsp`, `houdini-vscode`, `sv-addon` | `houdini-lsp`, `houdini-graphql`, `@houdinigraphql/sv` | Editor tooling / Svelte add-on. | n/a |
| `plugins/` (repo root) | Go package `code.houdinigraphql.com/plugins` (module `code.houdinigraphql.com`, `go.mod`) | The **plugin SDK**: `plugin.go` (hook interfaces), `hooks.go`, `database.go` (SQLite native + WASM), `websocket.go`, `stdio.go`, `conventions.go`, `graphql/` (directive constants + SDL). | Agnostic |

Framework-agnostic and reusable as-is for Vue: `packages/houdini/src/runtime/**` (10.3k LOC), `packages/houdini-core/runtime/**` (the `$houdini` shim), the Go `plugins/` SDK, and the Go compile pipeline. Framework-specific to be re-implemented: `packages/houdini-react/runtime/hooks/**` and `packages/houdini-svelte/runtime/stores/**` (plus each plugin's Go generator).

A detail that matters for a Vue package: the framework layer is **not only TypeScript**. `houdini-react`'s plugin is Go (`packages/houdini-react/plugin/plugin.go`):

```go
func (p *HoudiniReact) ClientPlugins(ctx context.Context) (map[string]any, error) {
	return map[string]any{
		"$houdini/plugins/houdini-react/runtime/clientPlugin": nil,
	}, nil
}
```

---

## B. Compiler pipeline

### B.1 Process model and pipeline hooks

The orchestrator (`packages/houdini/src/lib/codegen.ts:185-863`) reads `houdini.config.js`, opens a SQLite DB (`init_db`, `:137-157`), then **spawns each plugin as a long-lived child process** passing `--database <path>` and `--plugin-key <name>` (`:503-559`). Transport is WebSocket by default, or stdio (`--transport stdio`, required for WASM), and WASM plugins run through a worker-thread WASI relay written to a temp file at import time (`:16-60`).

The pipeline is a fixed hook list (`codegen.ts:866-879`):

```ts
export const PIPELINE_HOOKS = [
	'Config', 'AfterLoad', 'Schema', 'ExtractDocuments', 'AfterExtract',
	'BeforeValidate', 'Validate', 'AfterValidate',
	'BeforeGenerate', 'GenerateDocuments', 'GenerateRuntime', 'AfterGenerate',
] as const
```

`run_pipeline` (`:890-962`) walks the list and deliberately runs two hooks concurrently: "GenerateDocuments and GenerateRuntime have no data dependency on each other… Run them concurrently" (`:940-956`). `Validate` and `GenerateDocuments` are `parallel_safe`, so those hooks fan out to all plugins with `Promise.all` (`:725-730`). Every hook call is `flush()` → send → `reload()` against the DB (`:744-752`) so the Node side sees Go's writes. `codegen_setup` ends by running `write_config` → `Config` → `AfterLoad` → `Schema` in series so plugins can mutate config before anything is generated (`:759-773`). Under Vite, `buildStart` runs the pipeline from `after: 'Schema'` (`vite/houdini.ts:98-138`), which is why `Schema` is the "already done" boundary. Vite aliases `$houdini` → `<root>/.houdini` and `~` → `<root>/src` (`vite/houdini.ts:62-67`).

### B.2 The Go core plugin

`packages/houdini-core/plugin/plugin.go:11-24` declares `HoudiniCore` with `Order() == plugins.PluginOrderCore`. Each hook is one file: `extract.go`, `afterExtract.go`, `validate.go`, `beforeValidate.go`, `afterValidate.go`, `generateDocuments.go`, `generateRuntime.go`, `schema.go`.

The intermediate representation is a **relational model in SQLite**, not an in-memory AST. `documents/collected/collect.go` (1630 LOC) loads documents plus selections/directives/arguments from tables into `collected.Documents` (shape in `collected/types.go`); the artifact writer consumes that. Because it is a DB, extraction is incremental: "only the work that's actually stale gets redone" (`docs/shared/01-core/07-architecture.mdx:78`).

IR types that matter: `collected.Document` (`Name`, `Kind`, `TypeCondition`, `Selections`, `Variables`, `Directives`, `UnusedVariables` — read at `artifacts/selection.go:87-123`); `collected.Selection` (a node with `Kind` ∈ `field | fragment | inline_fragment`, plus `FieldName`, `Alias`, `Children`, `Directives`, `FragmentRef`, `ComponentField`, `List`, `Visible`, `Internal`). Before writing, each selection tree is flattened by `FlattenSelection` (`artifacts/merge.go:13`), which expands or preserves fragment spreads according to masking. `GenerateDocumentArtifacts` flattens twice: once with the project's masking default for the artifact, once with `false` for the type output (`artifacts.go:78-84`; `artifacts/selection.go:463-466`).

### B.3 Generated files

Location convention (`plugins/conventions.go:28-41`):

```go
func (c ProjectConfig) ArtifactDirectory() string {
	return filepath.Join(c.ProjectRoot, c.RuntimeDir, "artifacts")
}
func (c ProjectConfig) ArtifactPath(name string) string {
	return filepath.Join(c.ArtifactDirectory(), name+".ts")
}
```

So a document becomes `<root>/.houdini/artifacts/<Name>.ts`. There is **no separate `.d.ts`**; `ArtifactTypePath` returns the same path. Around it the core plugin also generates (see `generateRuntime.go:32-110`): the runtime index (`.houdini/index.ts`), `graphql/schema.graphql`, `graphql/documents.gql`, `graphql/enums.ts`, `graphql/inputs.ts`, an imperative-cache type file, and a plugin index; the persisted-query map goes to `persistedQueriesPath` (default `<runtimeDir>/queries.json`).

`GenerateDocumentArtifacts` (`artifacts/artifacts.go:19-147`) fans out across `runtime.NumCPU()` goroutines with one DB conn each, writing via `writeSelectionDocument` (`artifacts/selection.go:23-68`), which **skips the write when bytes are unchanged**. Each artifact path is returned with the project root/runtime dir rewritten to the `$houdini` alias (`artifacts.go:131-147`).

### B.4 The artifact file, exactly

`GenerateSelectionDocument` builds the file by string concatenation, not JSON serialization (`artifacts/selection.go:479-523`):

```go
	result := strings.TrimSpace(fmt.Sprintf(`
%s
const artifact = {
    "name": "%s",
    "kind": "%s",
    "hash": "%s",%s
    "raw": `+"`"+printed+"\n`"+`,

    "rootType": "%s",
    "stripVariables": %s as Array<string>,

    "selection": %s,%s

    "pluginData": %s,%s%s%s%s%s%s%s%s%s%s
} as const

export default artifact

%s

"HoudiniHash=%s"
  `, ...))
```

Runtime side, `BaseCompiledDocument` (`packages/houdini/src/runtime/types.ts:134-165`) documents every optional key:

```ts
export type BaseCompiledDocument<_Kind extends ArtifactKinds> = Readonly<{
	name: string
	kind: _Kind
	raw: string
	hash: string
	selection: SubscriptionSelection
	rootType: string
	input?: InputObject
	endpoint?: EndpointSpec
	sessionPath?: string
	sessionMerge?: boolean
	hasComponents?: boolean
	stripVariables: Array<string>
	refetch?: { path: readonly string[]; method: 'cursor' | 'offset'; pageSize: number;
	            start?: string | number; embedded: boolean; targetType: string
	            paginated: boolean; direction: 'forward'|'backward'|'both'; mode: PaginateModes }
	operations?: readonly RootOperation[]
	pluginData: Record<string, any>
}>
```

Kinds are literal strings mapped in `selection.go:104-114`: `HoudiniQuery | HoudiniFragment | HoudiniMutation | HoudiniSubscription`. `raw` is the **printed multi-document text**: the operation plus every transitively referenced fragment, sorted by document name and joined with blank lines, so fragments come first alphabetically (golden example below). `hash` is `sha256` over exactly that trimmed string; the value is repeated in the trailing `"HoudiniHash=…"` statement, which is a HMR marker. `stripVariables` lists this document's variables that survive printing but are unused.

Real generated file (verbatim from the byte-exact golden `packages/houdini-core/plugin/documents/artifacts/selection_conditional_test.go:50+`, query with one spread and `@mask_disable` inlining):

```ts
const artifact = {
    "name": "TestQuery",
    "kind": "HoudiniQuery",
    "hash": "c1028fc6e5213fd703e4e3f2138294735428be9437e68eab4d9854ba91f14c0c",
    "raw": `query TestQuery {
    user(id: "1") {
        id
        ...UserDetails @include(if: false)
        __typename
    }
}

fragment UserDetails on User {
    firstName
    __typename
    id
}
`,

    "rootType": "Query",
    "stripVariables": [] as Array<string>,

    "selection": {
        "fields": {
            "user": {
                "type": "User",
                "keyRaw": "user(id: \"1\")",
                "selection": {
                    "fields": {
                        "__typename": { "type": "String", "keyRaw": "__typename", },
                        "firstName": {
                            "type": "String", "keyRaw": "firstName",
                            "directives": [{ "name": "include",
                                "arguments": { "if": { "kind": "BooleanValue", "value": false } } }],
                            "visible": true,
                        },
                        "id": { "type": "ID", "keyRaw": "id", "visible": true, },
                    },
                    "fragments": { "UserDetails": { "arguments": {} } },
                },
                "visible": true,
            },
        },
    },

    "pluginData": {},
    "policy": "CacheOrNetwork",
    "partial": false
} as const

export default artifact

export type TestQuery$result = {
	readonly user: { readonly id: string; readonly firstName?: string;
		readonly " $fragments": { UserDetails: {}; }; };
};
export type TestQuery$unmasked = {
	readonly user: { readonly __typename: "User"; readonly firstName: string; readonly id: string; };
};
export type TestQuery$artifact = typeof artifact

"HoudiniHash=c1028fc6e5213fd703e4e3f2138294735428be9437e68eab4d9854ba91f14c0c"
```

The compiler injected three things: `__typename` on every composite type, the `id` key field, and the ` $fragments` marker. `$result` carries **only `id` plus the masked marker**; masked fragment fields are absent from the type entirely, while `$unmasked` has them.

### B.5 How fragments are wired into a parent artifact

A spread is emitted under a sibling `"fragments"` map of the enclosing selection (`artifacts/selection.go:710-742`):

```go
			fragmentName := selection.FieldName
			if selection.FragmentRef != nil {
				fragmentName = *selection.FragmentRef
			}

			fmt.Fprintf(&fragmentsBuilder, `
%s"%s": {
%s"arguments": {%s}%s
%s},`, indent3, fragmentName, indent4, argumentsBuilder.String(), loadingValue, indent3)
```

which lands as (same file, `:938-943`):

```
    "fragments": {
        "<FragmentName>": { "arguments": { <name>: <ValueNode> }, "loading": true },
    },
```

Runtime consumption, `packages/houdini/src/runtime/cache/index.ts:1198-1215`:

```ts
		if (selection.fragments) {
			target[fragmentKey] = {
				loading: Boolean(generateLoading),
				values: Object.fromEntries(
					Object.entries(selection.fragments)
						.filter(([, value]) => !generateLoading || value.loading)
						.map(([key, value]) => [key, { parent, variables: evaluateVariables(value.arguments, variables ?? {}) }])
				),
			}
		}
```

with `export const fragmentKey = ' $fragments' as const` (`runtime/types.ts:377`). That object is the **entire coupling** between a parent and its child fragment: a `$fragments` key on the parent's data object, each entry holding `{parent, variables}`. Nothing else is passed. `"arguments"` values are GraphQL AST value nodes (`{"kind":"Variable","name":{"kind":"Name","value":"x"}}`, ints as strings, etc.), serialized by `serializeFragmentArgument` (`selection.go:1773-1840`).

A paginated fragment's `refetch` block and connection field (golden `selection_pagination_test.go:128-329`):

```ts
    "refetch": { "path": ["friendsByCursor"], "method": "cursor", "pageSize": 10,
        "embedded": true, "targetType": "User", "paginated": true,
        "direction": "both", "mode": "Infinite" },
...
            "friendsByCursor": {
                "type": "UserConnection",
                "keyRaw": "friendsByCursor(filter: \"hello\")::paginated",
                "nullable": true,
                "directives": [{ "name": "paginate", "arguments": {} }],
```

`edges` gets `"updates": ["append", "prepend"]`, `pageInfo.endCursor`/`hasNextPage` get `["append"]`, `pageInfo.startCursor`/`hasPreviousPage` get `["prepend"]`. `@paginate` **injects** `pageInfo`, `__typename` and `id` into both the raw GraphQL text and the selection, and injects the page-size literal into `keyRaw`. For queries, `"embedded": false` and `"targetType": "Query"`; for fragments named `*$PaginationQuery` the refetch path drops its first element (`selection.go:367-376`). Mutations with `@list` inserts emit operations on the target field (golden `selection_operations_test.go:171-306`): `"operations": [{ "action": "insert", "list": "All_Users", "position": "last" }]`, and mutations additionally get a `$optimistic` type.

---

## C. Fragments as first-class citizens

**Registration.** A fragment is a compiled document like any other: `.houdini/artifacts/<FragmentName>.ts` exporting a `HoudiniFragment` artifact, with `rootType` = the fragment's type condition, its own `selection`, and its own generated types. It is also inserted into the imperative cache's `CacheTypeDef.types[Type].fragments` tuple list (`packages/houdini-core/runtime/public/types.ts:15-18`: "the fragments we know about are passed as a list of pairs that map the tag return type to the data shape and input"), which is what makes `cache.get('User', {id}).read({fragment})` type-safe.

**Spread + masking.** Masking is a *type-level and read-time* concern. At compile time `spreadDisablesMasking` decides whether a spread is inlined into the parent type (`typescript/documents.go:45-55`):

```go
func spreadDisablesMasking(projectConfig plugins.ProjectConfig, spread *collected.Selection) bool {
	for _, directive := range spread.Directives {
		if directive.Name == graphql.DisableMaskDirective { return true }
		if directive.Name == graphql.EnableMaskDirective { return false }
	}
	return !projectConfig.DefaultFragmentMasking
}
```

When masking is on, the spread contributes **nothing** to `$result`; only the ` $fragments` marker key (typed `{ FragmentName: {} }`). `$unmasked` is generated from a second flattening pass with masking disabled (`selection.go:463-466`) and is what the fragment's own component reads. At runtime masking happens in `getSelection` via the selection's `visible` flags, and `getSelection` also takes `ignoreMasking` (`cache/index.ts:1168-1250`).

**Reading a fragment.** A component never re-reads the network. It takes `parent` + `variables` off ` $fragments[name]` and reads the cache. React (`hooks/useFragment.ts:85-95`):

```ts
	const cachedValue = React.useMemo(() => {
		if (reference && parent) {
			return cache.read({ selection: document.artifact.selection, parent, variables, loading }).data as _Data
		}
		return reference as _Data | null
	}, [parent, loading])
```

Svelte (`stores/fragment.ts:99-155`) does the same then sends `{ variables, setup: true, stuff: { parentID: parent } }`.

**Subscribing.** The framework-agnostic fragment client plugin (`packages/houdini-core/runtime/plugins/fragment.ts`) has no network path at all:

```ts
	// the purpose of the fragment plugin is to provide fine-reactivity for cache updates
	// there are no network requests that get sent. send() always returns the initial value
```

It builds a `SubscriptionSpec` keyed by `parentID` and resolves every `update` message straight into the store:

```ts
					subscriptionSpec = {
						rootType: ctx.artifact.rootType,
						kind: ctx.artifact.kind,
						selection: ctx.artifact.selection,
						variables: () => variables,
						parentID: ctx.stuff.parentID,
						onMessage: (message) => {
							if (message.kind !== 'update') { return }
							resolve(ctx, { data: message.data, errors: null, fetching: false,
								partial: false, stale: false, source: DataSource.Cache, variables })
						},
					}
					cache.subscribe(subscriptionSpec, variables)
```

**Fragment arguments.** Declared with `@arguments(name: { type: "String" })` on the definition, passed with `@with(name: $var)` at the spread. The compiler **clones** the fragment per distinct argument set, named `<Name>_<murmurBase62>` (`plugin/fragmentArguments/transform.go:381-389`, 32-bit murmur over the resolved-args JSON, base62). Each clone is a normal document with its own artifact. The parent artifact keeps the **original** name as the `fragments` key but the `raw` text contains the clone spread, and the `arguments` map carries the value nodes:

```ts
export type NodeDetails = { readonly "shape"?: NodeDetails$data;
	readonly " $fragments": { "NodeDetails": { readonly "expected a NodeDetails fragment spread"?: never } } }
```

**`@plural`.** A fragment definition marked `@plural` is spread on a list field; the compiler sets `"plural": true` on the artifact and wraps the reference type in `ReadonlyArray<…>` (`typescript/documents.go:401-408`). React's `useFragment` then branches to a plural implementation that registers one cache spec **per array entry** and patches a single slot per message (`hooks/useFragment.ts:209-239`) instead of using the document store.

**`@loading`.** On a query/field/fragment definition/spread. It sets `flags.HasLoading` to `"local"` or `"global"` and emits `"enableLoadingState": "<mode>"` on the artifact; nested fields under it gain `"loading": true` in their selection field, and spread entries gain `"loading": true` (`selection.go:727-732`). The generated data type becomes a union: `export type X$data = <normal> | <generatedLoadingState>` (`typescript/documents.go:437-450`), where loading values are represented at runtime by a symbol, `PendingValue` (`runtime/types.ts:506`: `export const PendingValue = Symbol('houdini_loading')`). A ` $fragments` marker carrying `PendingValue` is a `LoadingType`, which is deliberately *not* assignable to a fragment's brand property, producing a type error if you render a fragment that cannot handle a loading frame (`typescript/documents.go:391-408`).

**`@required`** makes a nullable field non-null in the generated type and sets `"required": true` on the selection field (`SubscriptionSelection.fields[…].required`, `runtime/types.ts:277-278`), bubbling nullability up to the nearest ancestor. For abstract parents, `abstractHasRequired` is also emitted (`typescript/documents.go` `generateInterfaceUnionTypeWithLoading`).

**Directive list** (names from `plugins/graphql/conventions.go:7-61`, SDL from `plugin/schema/generateDefinitions_test.go:63-142`):

| Directive | Locations / args | What it does |
|---|---|---|
| `@list(connection: Boolean, name: String!)` | `FIELD` | Registers the field's value as a named list in the cache; mutations can then insert/remove by name. Emits `"list": {name, connection, type, includeListID?}`. |
| `@paginate(mode: PaginateMode, name: String!)` | `FIELD` | Marks a connection as paginated; injects `pageInfo`/`__typename`/`id`, sets `updates` on edges/pageInfo, emits the `refetch` block and the `::paginated` key suffix (Infinite mode). |
| `@prepend` / `@append` | `FRAGMENT_SPREAD` | Position for `@list` insert operations (`position: "first"`/`"last"`). |
| `@dedupe(cancelFirst: Boolean, match: DedupeMatchMode)` | `MUTATION \| QUERY` | Emits `"dedupe": {cancel, match}`; `DocumentStore.send` then aborts an in-flight request with the same `controllerKey` (`documentStore.ts:145-180`). |
| `@optimisticKey` | `FIELD` | Sets `"optimisticKeys": true` on the artifact + `optimisticKey` on the field; unresolved keys are written as `PendingValue`-based ids and remapped when the server id arrives (`registerKeyMap`, `cache/index.ts:158-162`). |
| `@allLists` | `FRAGMENT_SPREAD` | Insert fragment applies to every list, not just the named one (`target: "all"`). |
| `@parentID(value: ID!)` / `@listID(value: ID!)` | `FRAGMENT_SPREAD` | Pin the parent record / list id for an insert operation instead of deriving it. |
| `@includeListID` | `FIELD` | Include the opaque list id in the operation payload. |
| `@when` / `@when_not` | `FRAGMENT_SPREAD` | Conditional list operations, encoded as filter nodes with variable resolution (`types.ts:225-228`). |
| `@arguments(...)` | `FRAGMENT_DEFINITION` | Declares fragment arguments. |
| `@with(name: …)` | `FRAGMENT_SPREAD` | Passes fragment arguments (value → `arguments` map, clone naming). |
| `@cache(policy: CachePolicy, partial: Boolean)` | `QUERY` | Overrides artifact `"policy"`/`"partial"`. |
| `@mask_enable` / `@mask_disable` | `FRAGMENT_SPREAD` | Force masking on/off for one spread, overriding `defaultFragmentMasking`. |
| `@loading(cascade: Boolean, count: Int)` | `FIELD \| FRAGMENT_DEFINITION \| FRAGMENT_SPREAD \| QUERY` | Generates a loading-state type and cascades `loading: true` into nested selections. |
| `@required` | `FIELD` | Non-nullable in generated types; bubbles up. |
| `@refetch` | `FIELD` | Records a path in `"operations": [{action:"refetch", type, path}]`; the cache plugin calls `cache.refresh([...ids])` after a mutation/subscription write. |
| `@refetchable` | `FRAGMENT_DEFINITION` | Generates an extra `<Name>_Refetch_Query` document so the fragment can refetch itself. |
| `@plural` | `FRAGMENT_DEFINITION` | Fragment is list-shaped; reference type becomes an array. |
| `@endpoint(fields: [String!], id, redirect)` | `MUTATION` | Emits `"endpoint"` metadata (parsed redirect, multipart flag, form id, field allowlist) for progressive-enhancement forms. |
| `@session(merge: Boolean, path: String!)` | `MUTATION` | Emits `"sessionPath"`/`"sessionMerge"`; result field writes the app session. |
| `@componentField(field, prop)` | `FIELD_DEFINITION \| FRAGMENT_DEFINITION \| INLINE_FRAGMENT` | Generates a field whose value is a component factory bound to a fragment. |
| `@__houdini__runtimeScalar(type)` | `QUERY` | Runtime-scalar variable mapping, emitted into `input.runtimeScalars`. |

---

## D. The cache

**Normalized, layered, in-memory.** `Cache` (`packages/houdini/src/runtime/cache/index.ts:31-45`) composes six collaborators, and users are pushed to `_internal_unstable` so the surface can churn:

```ts
export class Cache {
	_internal_unstable: CacheInternal

	constructor({ disabled, componentCache, createComponent, ...config }: ConfigFile & {...} = {}) {
		this._internal_unstable = new CacheInternal({
			cache: this,
			storage: new InMemoryStorage(),
			subscriptions: new InMemorySubscriptions(this),
			lists: new ListManager(this, rootID),
			lifetimes: new GarbageCollector(this),
			staleManager: new StaleManager(this),
			disabled: disabled ?? typeof globalThis.window === 'undefined',
			componentCache, createComponent,
		})
		...
	}
```

**Public API:** `write`, `read`, `subscribe`, `unsubscribe`, `list`, `delete`, `setConfig`, `markTypeStale`, `markRecordStale`, `refresh`, `refreshAll`, `getFieldTime`, `serialize`, `hydrate`, `clearLayer`, `reset`, `getEpoch` (`index.ts:64-410`). Data lives in `InMemoryStorage` as `Layer[]`, each layer holding `fields`, `links`, `operations`, `deletedIDs` and an `optimistic` flag (`cache/storage.ts:374-410`); `topLayer` creates a fresh writable layer above any optimistic one (`:299-311`) and `resolveLayer` merges an optimistic layer down then splices it out (`:290-300`).

**Keys.** Two concepts. `computeKey` builds the field key from field name + sorted args (`runtime/key.ts:1-8`):

```ts
export const computeKey = ({ field, args }: { field: string; args?: { [key: string]: any } }) => {
	const keys = Object.keys(args ?? {})
	keys.sort()

	return args && keys.length > 0
		? `${field}(${keys.map((key) => `${key}: ${stringify(args[key])}`).join(', ')})`
		: field
}
```

`keyRaw` in the artifact is this string *before* variable interpolation; `evaluateKey` resolves `$var` occurrences against runtime variables, tracking string state so `$` inside a quoted string is left alone (`cache/stuff.ts:1-56`). Record ids come from `computeID` (`runtime/config.ts:93-102`):

```ts
export function computeID(configFile: ConfigFile, type: string, data: any): string {
	const fields = keyFieldsForType(configFile, type)
	let id = ''
	for (const field of fields) {
		id += `${data[field]}__`
	}
	return id.slice(0, -2)
}
```

with `keyFieldsForType` falling back to `defaultKeys ?? ['id']` and a built-in `Node` entry whose `resolve.queryField` is `node` (`config.ts:50-70`). `@key`/custom keys in Houdini are therefore config-driven (`config.types[Type].keys`), not directive-driven; the field name `keyRaw` is what `@key`-like behavior maps onto. Root fields are stored under the fixed id `rootID = '_ROOT_'`.

**Notifications.** `SubscriptionSpec` is the whole contract (`runtime/types.ts:329-338`):

```ts
export type SubscriptionSpec = Readonly<{
	rootType: string
	kind?: ArtifactKinds
	selection: SubscriptionSelection
	onMessage: (message: CacheMessage) => void
	parentID?: string
	variables?: () => any
}>
```

with a tagged message union so the cache can push more than data (`types.ts:319-327`): `{kind:'update', data}` | `{kind:'refetch', session?}`. `Cache.subscribe` walks the selection and registers the spec per field, reference-counting by `spec.onMessage` (`cache/index.ts:112-125` → `subscription.ts` `addFieldSubscription`). Writes call `#notifySubscribers` (`cache/index.ts:412-438`):

```ts
	#notifySubscribers(subs: SubscriptionSpec[]) {
		if (subs.length === 0) { return }
		this._internal_unstable.epoch++
		const notified = new Set<SubscriptionSpec['onMessage']>()
		for (const spec of subs) {
			if (!notified.has(spec.onMessage)) {
				notified.add(spec.onMessage)
				spec.onMessage({ kind: 'update', data: this._internal_unstable.getSelection({
					parent: spec.parentID || rootID, selection: spec.selection,
					variables: spec.variables?.() || {}, ignoreMasking: false }).data })
			}
		}
	}
```

`write` returns the specs it notified so mutation plugins can pass them along (`index.ts:66-94`). `refresh(id | id[])` notifies every spec touching those records, **including masked parents**, and is the mechanism by which a mutation tells dependent documents to refetch (`index.ts:206-234`); subscriptions are skipped there because their data is pushed, not pulled.

**Query vs fragment subscriptions.** Both use the same `SubscriptionSpec`, differing only in `parentID` and in the message handler: a query spec (`packages/houdini-core/runtime/plugins/query.ts:59-102`) handles `refetch` by re-sending with `CachePolicy.NetworkOnly` and otherwise resolves `{source: DataSource.Cache}`; a fragment spec (`plugins/fragment.ts`) ignores everything but `update` and never fetches. Query reads also apply the artifact's `policy`/`partial` in the cache plugin's `beforeNetwork`; fragments read with `cache.read({selection, parent, variables, loading})`.

**Optimistic data** is a layer, not a copy. `plugins/mutation.ts:18-56` creates `cache._internal_unstable.storage.createLayer(true)`, writes the optimistic response into it, and threads `{layer, notifySubscribers: toNotify, forceNotify: true}` through the context; after the network response it `clearLayer`s and `resolveLayer`s (`:61-92`), so subscribers see optimistic values then real ones with no special-casing.

**Cache directives** are applied during `writeSelection` from `field.operations` (`cache/index.ts:990-1149`): `insert` → `list.addToList(...)`, `remove` → `list.remove`, `delete` → collect specs then `this.cache.delete(targetID, layer)`, `toggle` → `toggleElement` (add if absent, remove if present, `cache/lists.ts:555-572`), `upsert` → `upsertInList`. `@refetch` is handled after the write by the cache plugin calling `targetCache.refresh([...refreshIDs])`.

**Persistence.** There is **no `sessionStorage` cache persistence anywhere in this checkout** — `grep -rn sessionStorage` over the whole repo returns nothing, and the Svelte plugin config has no cache/storage field (`packages/houdini-svelte/plugin/config/config.go:19-31`). What exists is (a) `InMemoryStorage.serialize()`/`hydrate()` — `JSON.stringify({rank, fields, links})` of the top layer only, with a TODO noting other layers are ignored (`cache/storage.ts:315-333`) — and (b) SSR/streaming hydration in React: `useQueryHandle.ts:204-208` embeds `const __houdini__snapshot__ = ${cache.serialize()}` in a streamed script that calls `window.__houdini__cache__.hydrate(...)` into a fresh layer. `hydrate` also registers the snapshot with `StaleManager` (`cache/index.ts:275-291`), which lazily materializes per-field timestamps so hydration stays O(1) (`cache/staleManager.ts:20-40`). A Vue port should treat persistence as "serialize/hydrate plus SSR streaming", not as a configurable storage adapter.

---

## E. Store / reactive layer

### E.1 The one primitive both frameworks wrap

`DocumentStore` extends a vendored copy of Svelte's `Writable` (`packages/houdini/src/runtime/store.ts:1-2`), whose subscribe/set contract is the only reactive primitive in the whole core (`store.ts:44-59`):

```ts
	subscribe(run: Subscriber<T>, invalidate: Invalidator<T> = noop): Unsubscriber {
		const subscriber: SubscribeInvalidateTuple<T> = [run, invalidate]
		this.#subscribers.add(subscriber)
		if (this.#subscribers.size === 1) {
			this.#stop = this.#start(this.set) || noop
		}
		run(this.state)

		return () => {
			this.#subscribers.delete(subscriber)
			if (this.#subscribers.size === 0) { this.#stop?.(); this.#stop = null }
		}
	}
```

`DocumentStore` passes cleanup as the start-notifier, so **the last unsubscribe tears down the cache subscription** (`documentStore.ts:105-124`):

```ts
		const initialState: QueryResult<_Data, _Input> = {
			data: initialValue ?? null, errors: null, partial: false, stale: false,
			source: null, fetching, variables: initialVariables ?? null,
		}

		super(initialState, () => {
			return () => {
				this.#lastVariables = null
				this.cleanup()
			}
		})
```

`cleanup()` iterates the plugin list calling `plugin.cleanup?.(ctx)` (`:248-252`), which is where the query/fragment plugin unsubscribes its spec. `fetching` defaults to true for queries only: `fetching ??= artifact.kind === ArtifactKind.Query` (`:104`).

`client.observe` is just construction (`runtime/client.ts:89-102`):

```ts
	observe<_Data extends GraphQLObject, _Input extends GraphQLVariables | undefined>({
		enableCache = true, fetching = false, ...rest
	}: ObserveParams<_Data, DocumentArtifact, _Input>): DocumentStore<_Data, _Input> {
		return new DocumentStore<_Data, _Input>({
			client: this, plugins: createPluginHooks(this.plugins),
			fetching, enableCache, config: this.config, ...rest,
		})
	}
```

**The pipeline.** `send({variables, policy, stuff, cacheParams, setup, initialState, …})` (`documentStore.ts:134-246`) builds a context and walks `steps = {forward: ['start','beforeNetwork','network'], backwards: ['end','afterNetwork']}` (`:20-23`) across the plugin list, so plugins can intercept on the way in and out. `setup: true` skips straight to the backward pass with `ctx.initialState ?? this.state` (`:457-470`) — this is how a fragment or an SSR-primed query installs its cache subscription **without a network request**. The tail is where the store is updated (`:516-528`):

```ts
		if (!ctx.silenceEcho || value.data !== this.state.data) {
			this.set(value)
		}
		if (!ctx.promise.resolved) { ctx.promise.resolve(value); ctx.promise.resolved = true }
```

`silenceEcho` exists so a pagination request that only updates an existing page does not re-notify the document. `QueryResult` is the state object (`runtime/types.ts:352-363`) with `data/errors/fetching/partial/stale/source/variables/extensions`. There is no separate `$loading`; `fetching` is it, and `partial`/`stale` come from `getSelection`. `cache.getEpoch()` is a monotonic counter bumped on every notify flush, stamped onto fragment references so hooks can tell which generation they rendered with (`cache/index.ts:406-419`).

### E.2 React

React's glue is ~1.5k LOC of hooks. The bridge is a ref box + `useSyncExternalStore` (`packages/houdini-react/runtime/hooks/useDocumentStore.ts:73-102`):

```ts
	const subscribe: any = React.useCallback(
		(fn: () => void) => {
			return observer.subscribe((val) => {
				const prev = box.current
				const stableData = recycleNodesInto(prev?.data, val.data)
				const next = stableData === val.data ? val : { ...val, data: stableData }
				if (next === prev || (stableData === prev?.data && val.fetching === prev?.fetching &&
					val.errors === prev?.errors && val.source === prev?.source && val.stale === prev?.stale)) {
					return
				}
				box.current = next
				if (isMountedRef.current) { fn() }
			})
		},
		[observer, isMountedRef.current]
	)
	const storeValue = React.useSyncExternalStore(subscribe, () => box.current, () => box.current)
```

Two deliberate behaviors: `recycleNodesInto` preserves object identity of untouched subtrees so `React.memo`'d fragment components bail out, and semantically identical states skip the re-render entirely. The observer is created once per hook instance, optionally seeded from a suspense cache (`useQueryHandle.ts:67-74`); a memoized `initialState` is written into `box.current` **during render** when the fragment parent changes (`useDocumentStore.ts:60-70`).

- `useQuery(document, variables, config)` returns data only and suspends (`useQuery.ts:6-12`).
- `useQueryHandle` returns a `DocumentHandle`: `{artifact, data, variables, partial, fetching, errors, fetch}` plus `loadNext/loadNextPending/loadPrevious/loadPreviousPending/pageInfo` (cursor) or `loadNext/loadNextPending` (offset) or `refetch` (`useDocumentHandle.ts:118-254`).
- `useFragment(reference, document)` returns a value (array for `@plural`); it seeds from `cache.read` and subscribes via `useDocumentSubscription`, which sends `{stuff:{parentID}, setup:true}` in an effect and calls `observer.cleanup()` in the cleanup (`useDocumentSubscription.ts:39-56`).
- `useMutation(document)` returns `[mutate, pending]` where `pending` is `storeValue.fetching` (`useMutation.ts:38-59`); `optimisticResponse` is passed as plain data in `mutate(...)`.
- Pagination uses a **second observer** for page requests (`useDocumentHandle.ts:34-53`) with `cacheParams: {disableSubscriptions: true, applyUpdates: updates}` and `stuff: {silenceLoading: true}`, plus local `forwardPending`/`backwardPending` flags wrapped by `wrapLoad` so a page fetch does not flip the document's `fetching`.
- Lifecycle helpers: `observerRefs.ts:15-45` keeps a store alive across a React mount replay with `observer.subscribe(() => {})` and releases it on a `setTimeout(..., 0)` after the count hits zero; `suspenseCache` shares the observer by query name + variables + fetch key.

### E.3 Svelte

Svelte's `BaseStore` counts subscribers itself and keeps a **user-facing `Writable`** separate from the real `DocumentStore` (`packages/houdini-svelte/runtime/stores/base.ts:65-93`):

```ts
	subscribe(...args: Parameters<Readable<QueryResult<_Data, _Input>>['subscribe']>) {
		const bubbleUp = this.#store.subscribe(...args)
		if (isBrowser && (this.#subscriberCount === 0 || !this.#unsubscribe)) { this.setup() }
		this.#subscriberCount = (this.#subscriberCount ?? 0) + 1

		return () => {
			this.#subscriberCount--
			if (this.#subscriberCount <= 0) {
				this.#unsubscribe?.()
				this.#unsubscribe = null
				bubbleUp()
			}
		}
	}
```

and `setup()` subscribes the observer into the plain store, then optionally sends `{setup: true}`:

```ts
		this.#unsubscribe = this.observer.subscribe((value) => { this.#store.set(value) })
		if (init && this.#params.initialize) {
			return this.observer.send({ setup: true, variables: get(this.observer).variables })
		}
```

A Svelte fragment store does **not** chain off the parent store — it chains by cache record (`stores/fragment.ts:99-155`): read `initialValue[fragmentKey].values[name]` → `{variables, parent}`, `cache.read(...)`, then a fresh `BaseStore` + `send({variables, setup: true, stuff: {parentID: parent}})`, and finally:

```ts
		return {
			initialValue: data,
			variables: marshalInputs({...}) as _Input,
			kind: CompiledFragmentKind,
			subscribe: derived([store], ([$store]) => $store.data).subscribe,
		}
```

Pagination composes stores with `derived`: the cursor query store adds pageInfo (`stores/pagination/query.ts:121-126`):

```ts
		const combined = derived([{ subscribe: super.subscribe.bind(this) }], ([$parent]) => ({
			...$parent,
			pageInfo: extractPageInfo($parent.data, this.artifact.refetch!.path),
		}))
```

and the paginated fragment store's value type is `Readable<{data, fetching, errors, pageInfo}>` plus `fetch/loadNextPage/loadPreviousPage` (`stores/pagination/fragment.ts:378-395`).

**Framework-agnostic pagination lives in the core** (`packages/houdini/src/runtime/pagination.ts:16`, `:416` for offset). `cursorHandlers` derives entity variables from the type config, resolves the load variables, chooses policy by mode, and calls either `fetch` (SinglePage, per-cursor cache keys, `artifact.policy`) or `fetchUpdate` (Infinite, `CachePolicy.NetworkOnly`, with `['append']`/`['prepend']` update lists) — `pagination.ts:64-105`:

```ts
		const isSinglePage = artifact.refetch?.mode === 'SinglePage'
		const policy = isSinglePage ? artifact.policy : CachePolicy.NetworkOnly

		return (isSinglePage ? parentFetch : parentFetchUpdate)(
			{ variables: loadVariables, fetch, metadata, policy, session: await getSession() },
			isSinglePage ? [] : [where === 'start' ? 'prepend' : 'append']
		)
```

Cursors are stored two ways: as **cache keys** (`::paginated` and `first`/`after` args in `keyRaw`, with `updates: ['append'|'prepend']` on the connection fields driving how pages merge) and as **navigation stacks** (`previousCursors`/`nextCursors`) held by the framework layer for SinglePage back/forward (`useDocumentHandle.ts:38-40` in React). `extractPageInfo(data, path)` walks the artifact's `refetch.path` and returns `{startCursor, endCursor, hasNextPage, hasPreviousPage}` (`runtime/pageInfo.ts:14-33`).

---

## F. Config and plugins

`houdini.config.js` default-exports a `ConfigFile` (`packages/houdini/src/lib/config.ts:14-…`). The options that shape architecture: `include`/`exclude` globs (default `src/**/*.{svelte,graphql,gql,ts,js}`), `schemaPath` or `schema` glob, `scalars`, `types` (+`defaultKeys`), `defaultCachePolicy`, `defaultPartial`, `defaultLifetime`, `cacheBufferSize`, `defaultListPosition`, `defaultListTarget`, `defaultPaginateMode`, `defaultFragmentMasking: 'enable' | 'disable'` (`:127`), `module: 'esm' | 'commonjs'`, `projectDir`, `runtimeDir` (default `.houdini`), `definitionsPath`, `persistedQueriesPath`, `pluginTransport: 'websocket' | 'stdio' | 'env:VAR'`, `logLevel`, `router.*`, and:

```ts
	plugins?: HoudiniPluginConfig & Record<string, any>
```

`plugins` is keyed by package name (known plugins get their config typed by augmenting `HoudiniPluginConfig`, `config.ts:330`) or by relative path for local Node plugins. Each entry is resolved to a `PluginMeta {name, executable, directory, config}` — a Go binary, a `.wasm`, or a Node script (`is_node_script`) — then spawned with `--database`/`--plugin-key` (`lib/codegen.ts:503-521`). Defaults are contributed by plugins via a `DefaultConfig` hook, and a plugin can also point at a JS module whose default export mutates the config (`configModule`, `codegen.ts:368-385`).

**The plugin API is a set of optional Go interfaces** (`plugins/plugin.go:10-190`). Mandatory: `Name()`, `Order()` (`core | before | after`). Then, one interface per hook: `IncludeRuntime`, `StaticRuntime`, `TransformRuntime`, `TransformStaticRuntime`, `GenerateRuntime`, `DefaultConfig`, `Config`, `Environment`, `AfterLoad`, `ExtractDocuments`, `AfterExtract`, `Schema`, `BeforeValidate`, `Validate`, `AfterValidate`, `BeforeGenerate`, `ArtifactData`, `Hash`, `IndexFile`, `GenerateDocuments`, `AfterGenerate`, `ArtifactEnd`, `ClientPlugins`. Registration is by method presence: the SDK reflects over the plugin, records the implemented hook names, and writes them to the `plugins` table (or emits a `register` JSON line over stdio), which is how the Node orchestrator knows who to call.

The core plugin's `IncludeRuntime`/`TransformRuntime` pair is how the `$houdini` directory is materialized: return a directory, and the SDK copies it with per-file transformation (`packages/houdini-core/plugin/generateRuntime.go:18-110`). `houdini-react` uses it to inject typed `graphql()` overloads into `.houdini/runtime/index.ts` (`plugin/runtime.go:131-200`), calling `plugins.TriggerHookSerial(ctx, p.DB, "IndexFile", …)` afterwards so other plugins can patch the file too.

**What a Vue plugin would need.** A Go binary (or Node script) in the same shape as `houdini-react`: `Name() = "houdini-vue"`, `Order() = core`, `IncludeRuntime() → "runtime"`, `GenerateRuntime()` to emit per-component wrappers, `UpdateIndexFiles`-equivalent to inject `graphql()` overloads, `ClientPlugins()` to register a client plugin (e.g. an SSR-relay/session relay), plus whatever `GenerateDocuments`-equivalent file generation the framework needs. Nothing in the SDK is Svelte- or React-aware; the only per-framework input is which plugin package the user lists in `houdini.config.js`.

---

## G. Generated types

Types are emitted **into the same artifact `.ts` file** by `typescript.GenerateDocumentTypeDefs` (`plugin/documents/artifacts/typescript/documents.go:203-330`), called from `selection.go:462-477`, with the artifact's own imports hoisted to the top of the file. The naming scheme:

- `<Name>$artifact = typeof artifact` — the artifact's literal type, including literal `name`/`hash`, which is how `CacheTypeDef` tuple matching identifies a document (`packages/houdini-core/runtime/public/types.ts:112-131`).
- `<Name>` — the document handle: `{ readonly "input"?: <Name>$input; readonly "result": <Name>$result | undefined }` for queries, or `{ shape?: <Name>$data; " $fragments": { "<Name>": <brand> } }` for fragments.
- `<Name>$result` — the masked result type (fragment fields replaced by the ` $fragments` marker).
- `<Name>$unmasked` — same selection with masking off.
- `<Name>$input` — variables; `never` for fragments with no variables (`typescript/documents.go:355-383`); `null | undefined` for operations with none.
- `<Name>$optimistic` — mutations only, all fields optional recursively (`generateOptimisticType`, `documents.go:1183`).
- `<Name>$data` — fragments only (the reader's view of the fragment's own fields).
- When `@loading` is present the data type becomes `normal | <loading state>`; the loading variant is generated by `generateLoadingStateType` (`documents.go:1366`) and imports `LoadingType` from `houdini/runtime`.

Scalars/enums/inputs are pulled from generated definition files: `import type { MyEnum$options } from "$houdini/graphql/enums"`, `import type { UserFilter } from "$houdini/graphql/inputs"` (`typescript/documents.go:288-320`). Scalar mapping is `String→string`, `ID→string` (input: `string | number`), `Int|Float→number`, `Boolean→boolean`, then `config.scalars[Name].Type`, then `config.runtimeScalars` recursion, then `any` (`typescript/typescript.go:98-147`). Nullability is computed from a compact modifier string where `!` means non-null and `]` closes a list (`typescript.go:35-91`).

**What `graphql()` returns statically.** The tag is erased. The generic declaration in the `$houdini` template is (`packages/houdini-core/runtime/index.ts:11-27`):

```ts
export function graphql<_Payload, _Result = _Payload>(str: string): _Result
export function graphql(str: string): never {
	if (globalThis?.process?.env?.HOUDINI_PLUGIN) { return str }
	throw new Error(`! graphql template was invoked at runtime. This should never happen ...`)
}
```

Each framework plugin then injects **one overload per document**, matching the literal template string (`houdini-react/plugin/runtime.go:155-175`):

```go
		overloads.WriteString(fmt.Sprintf(
			"export function graphql(str: `%s`): { artifact: %s$artifact };\n",
			content, name,
		))
```

At build time the framework's Vite plugin replaces the tagged template with a runtime value: React swaps in an object literal `{ artifact, refetchArtifact? }` (`packages/houdini-react/package/vite/transform.ts:52-86`); Svelte swaps in `new <Name>Store()`. So `graphql()` is simultaneously a compile-time type carrier (overload → literal string → `$artifact` → `$result`/`$input`) and a build-time placeholder that must never execute.

---

## H. What to copy vs what to change for Vue

**Reuse verbatim (no framework dependency):**

1. `packages/houdini/src/runtime/cache/**` — `Cache`, `CacheInternal`, `InMemoryStorage`/`Layer`, `InMemorySubscriptions`, `ListManager`, `StaleManager`, `GarbageCollector`. 3.6k LOC of normalized-cache logic with zero imports from Svelte or React.
2. `packages/houdini/src/runtime/{types,key,selection,flatten,deepEquals,scalars,pagination,pageInfo,config,store,documentStore,client}.ts` — `DocumentStore`'s pipeline, `Writable`, cursor/offset handlers, `extractPageInfo`, `computeID`/`computeKey`.
3. `packages/houdini-core/runtime/plugins/**` — `cache.ts`, `query.ts`, `fragment.ts`, `mutation.ts`, `subscription.ts`, `fetch.ts`, `optimisticKeys.ts`, `throwOnError.ts`. These are the *behavior* of every feature (policies, partial data, optimistic layers, list operations, refetch) and they talk only to `cache` + `DocumentStore`.
4. The whole Go compile pipeline, the `plugins/` SDK, and the artifact format. Artifacts are framework-neutral; a Vue plugin can consume the same `.houdini/artifacts/*.ts`.
5. `packages/houdini/src/runtime/cache/subscription.ts` reference counting and masked-parent subscriptions. Fragment reactivity in Vue should be built on exactly this, not reinvented.

**Re-implement for Vue:**

1. **The reactivity adapter.** Nothing reusable exists. One composable over `DocumentStore`: hold `shallowRef(observer.state)`, subscribe during setup, tear down in `onScopeDispose`, and expose the whole `QueryResult` rather than flattening it, since `stale`/`source` drive cache and SSR paths. Replicate React's *semantics*, not its API: a synchronous `initialState` seed (in Vue: assign the shallowRef before subscribing), identity recycling of unchanged subtrees (worth it for `v-memo`), and skipping no-op notifications.
2. **A shared-observer registry.** React's `observerRefs` refcount and `suspenseCache` exist because React can mount, suspend, discard and replay. Vue needs the same outcome for a different reason: two components using one query must share one store and one cache subscription. Key by `artifact.name + variables`. This is new code with no counterpart in either existing package.
3. **Fragment binding.** Read ` $fragments[name]` → `{parent, variables}` → `cache.read` for the first value, then `send({setup: true, stuff: {parentID}})`; for `@plural`, register one `SubscriptionSpec` per array slot by hand (as `useFragment.ts:209-239` does) instead of using a document store. A Vue composable can re-run this from a `watch` on props, which is strictly easier than React's rules-of-hooks workaround.
4. **Pagination surface.** Keep `cursorHandlers`/`offsetHandlers` untouched; add local pending flags like `wrapLoad`, and a second observer with `disableSubscriptions: true` + `applyUpdates` so page loads don't re-render the document. Choose deliberately between React's `loadNext/loadPrevious` and Svelte's `loadNextPage/loadPreviousPage` naming; the core function is `loadNextPage`.
5. **A `houdini-vue` Go plugin.** Minimum useful output: typed `graphql()` overloads injected into `.houdini/runtime/index.ts` (copy `houdini-react/plugin/runtime.go:131-200`), `ClientPlugins()` registration, and whatever SSR/session relay the Vue router needs. Per-component sugar (Svelte generates store classes and `load_*`; React generates hooks and route prop types) can be skipped if Vue uses plain composables, because the artifacts and types already exist.
6. **The `graphql()` Vite transform.** Needs `@vue/compiler-sfc` instead of `svelte/compiler`, replacing the tag with an artifact import plus side-effect imports for component fields. This is the only genuinely Vue-specific build step.

**Do not port:** the SvelteKit router, the adapters, `load_*` conventions, Svelte's `derived`-based pagination stores, or React's `useSyncExternalStore`/suspense machinery.

---

## OPEN QUESTIONS / RISKS

1. **The Go compiler is a hard dependency.** Depending on the real compiler from a Vue project means depending on a Go binary (or WASM) plus SQLite, child-process spawn and WebSocket. A pure-Node compiler is a from-scratch rewrite of ~57k LOC of Go, not a port. **Biggest scoping risk.** The cheap alternative: consume `houdini` + `houdini-core` unmodified and write only the `houdini-vue` plugin.
2. **No artifact snapshots are checked in and no TS codegen exists to crib from.** Every artifact example here is a Go golden test. A Vue plugin that needs artifact changes must use the Go hooks (`ArtifactData`, `ArtifactEnd`, `GenerateDocuments`) or write to the DB; there is no JS generator to edit.
3. **The `$houdini` template is text-patched by plugins.** `TransformRuntime`, `IndexFile` and `UpdateIndexFiles` work by string matching markers like `export function graphql<_Payload, _Result = _Payload>(str: string): _Result`. A Vue plugin that fails to match throws at generation time. Fragile by design.
4. **Fragment-reference coupling is load-bearing and undocumented.** ` $fragments` (leading space), `{parent, variables}` and `fragmentKey` are the only channel between parent data and fragment stores (`cache/index.ts:1198-1215`, `types.ts:377`). A composable expecting a different reference shape will silently mis-mask.
5. **`@loading` + `PendingValue` is subtle.** Loading references carry symbol values that are deliberately not assignable to a fragment's brand property (`{ readonly "expected a X fragment spread"?: never }`), and `getSelection({loading: true})` filters which fragment entries appear. Reproducing the safety in Vue's type generator means reproducing the brand trick exactly.
6. **No cache persistence to reuse.** `serialize()` covers the top layer only (explicit TODO at `cache/storage.ts:317-319`) and there is no `sessionStorage` integration in this revision. Persistence is greenfield, and optimistic layers, deleted-id sets and id maps make naive serialization lossy.
7. **SSR/hydration is React-shaped.** Streaming hydration lives in `houdini-react/runtime/hooks/useQueryHandle.ts:200-218` and the React router. Vue SSR needs its own contract over `cache.serialize()`/`hydrate()` plus route-level loading; the core prescribes none.
8. **Line numbers will drift.** Anchors are accurate for `00402734` on a fast-moving `main`; re-verify before relying on them.
