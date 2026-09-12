# Errors and diagnostics

There are three ways an error reaches you:

1. **Compile diagnostics.** The compiler collects `Diagnostic` objects and reports them with a stable
   `HVxxxx` code. Nothing is written to the generated tree while an error severity diagnostic exists.
2. **`QueryResult.errors`.** GraphQL execution errors and transport failures are carried on the result.
   The store never collapses `errors` into `data: null` and never drops it.
3. **Thrown runtime errors.** A small set of classes extends `HoudiniRuntimeError`. A transport failure
   rejects the promise a send returns; a GraphQL error payload is data and does not.

`HV1xxx` and `HV2xxx` are compiler codes. `HV3xxx` and `HV4xxx` are runtime error classes, not
diagnostics. `HV2004` doubles as the Vite seam error code (`VizeSeamError`).

## How a request failure surfaces

| Call | What you get on failure |
| --- | --- |
| `useQuery` | The rejection of `store.send` is swallowed; read `errors`, `fetching` and `data` from the handle. |
| `useQuery.refetch()` | Awaits a `NetworkOnly` send, so it rejects; a GraphQL error payload rejects with the error list. |
| `useQuery.loadNextPage()` | Awaits `client.fetchNextPage`; a GraphQL error payload rejects. |
| `useMutation.mutate()` | Rejects unless `throwOnError: false`. On a data-less GraphQL error payload it throws `new Error(result.errors[0]?.message)`. |
| `useSubscription` | The transport failure is turned into a one-entry `errors` list; `connected` goes `false`. |
| `client.query` / `client.mutate` | Rejects when the request produced no data and at least one error. |
| `client.readQuery` / `client.readFragment` | Never fetches, so it never rejects for network reasons; `errors` is always `null`. |

The rejection value is set by the `throwOnError` plugin, which runs last in the default pipeline
(`cachePlugin`, `fetchPlugin`, the artifact-kind plugin, your plugins, `throwOnError`). It rejects with
the first `Error` instance in the list when there is one (a transport failure, so you can
`instanceof NetworkError`), and with the error list itself when every entry is a GraphQL error payload.
A `CacheOnly` miss is an expected state and never rejects. `ClientConfig.throwOnError: false` disables the
plugin, leaving the errors in the result.

A GraphQL response error is a plain object:

```ts
interface GraphQLResponseError {
  readonly message: string;
  readonly path?: readonly (string | number)[];
  readonly locations?: readonly { readonly line: number; readonly column: number }[];
  readonly extensions?: Readonly<Record<string, unknown>>;
}
```

## Diagnostics (`HV1xxx`, `HV2xxx`)

Severity is `'error' | 'warning' | 'info'`. Only `error` and `warning` are produced. `formatDiagnostic`
renders one line as `file:line:column severity CODE: message`, then one indented line per `related` entry,
then `hint:` when present.

| Code | Severity | Message (template) | Raised when |
| --- | --- | --- | --- |
| `HV1001` | error | `Unknown fragment "${name}" spread by "${documentName}" at <path:line:col>.` | A fragment spread that is not in the project index and is not a generated `X_insert`/`X_remove`/`X_toggle` list pseudo-fragment. |
| `HV1002` | error | `Fragment "${fragment.name}" (<path:line:col>) is never spread by an operation; add it to a query or delete it.` Hint when the project has no operations: `This project has no operations at all; check the "include" globs in houdini-vue.config.ts.` | A fragment not reachable from any operation through the spread graph. |
| `HV1003` | error | `Anonymous operations are not supported; name the ${document.kind} at <path:line:col>.` | An operation without a name. |
| `HV1004` | error | `Duplicate document name "<name>": first declared at <a>, redeclared at <b>.` Related entry: `first declared here`. | Two fragments with the same name, or two operations whose document names collide. |
| `HV1005` | error | `Type "<T>" declares key fields [<fields>] but the selection for "<field>" provides none of them; select "<first>" or fix types: { <T>: { keys: [...] } } in houdini-vue.config.ts.` | A composite selection on a type with key fields where no key field is selected and none can be injected. |
| `HV1006` | error | `Fragment cycle detected: <A> -> <B> -> <A>.` | A fragment spread cycle. Reported once per unique cycle. |
| `HV1007` | error | The message of any `graphql.validate` error, prefixed with `<path:line:col>`. Also `@list is only supported on list and connection fields; "<field>" is <T>.` and `@paginate requires a connection field; "<field>" is <T> and has no "pageInfo" field.` (hint: `select a field whose type has edges/pageInfo, or remove @paginate`). | Any schema validation error, an unknown directive, `@list` on a non-list, or `@paginate` on a non-connection. |
| `HV1008` | error | `Directive "@<name>" is not supported by houdini-vue <major>.x; it is reserved (see spec/spec.md §7.11).` Also `Directive "@paginate" is not supported inside a fragment definition; it would generate the companion document "<Name>_Pagination_Query" (spec/spec.md §7.3, §14.3).` and `Directive "@cache" is only supported on operations; it is reserved for fragments (spec/spec.md §7.8).` | Any reserved directive, `@key` on a definition, `@paginate` inside a fragment, or `@cache` on a fragment. |
| `HV1009` | error | `Document "<name>" paginates two fields ("<a>", "<b>"); only one paginated field per document is supported.` | A second `@paginate` field in one document. |
| `HV1010` | error | `Ambiguous document filename "<base>": <a> and <b> cannot both be imported as './<base>'.` Related entry: `the other document with this filename`. | Two document files share a basename. |
| `HV1011` | error or warning | Many messages. Extraction: `cannot parse the script block`, `graphql(…) must be called with exactly one static string`, `graphql\`…\` must be a static string; interpolation is not supported`, `cannot parse the document`, `a document must contain exactly one operation or fragment, found <n>`, `only operations and fragments can be compiled into artifacts`, `an empty <gql> block declares no document`, `a <gql src="…"> block must be empty`, `<gql src="…"> cannot be read`, `cannot read <script src="…">`, `src="…" resolves outside the project`. Validation (error): `@loading(count:) requires an integer literal.` Warning: `a graphql\`…\` tag is not bound to an import from '$houdini-vue' and was ignored.` (hint: `import { graphql } from '$houdini-vue'`) and `@cache on a <kind> has no effect; the policy applies to queries only.` | A malformed extraction surface, a bad `@loading(count:)`, an unbound `graphql` tag (warning), or `@cache` on a mutation or subscription (warning). |
| `HV1012` | error | `List "<name>" is also declared on type "<T>" at <path:line:col>.` Related entry: `first declared on "<T>" here`. | The same `@list(name:)` registered with a different element type. |
| `HV1013` | error | `@loading(count: <n>) requires a list field; "<field>" is <Parent>.<name>.` | `@loading(count:)` on a non-list field. |
| `HV1014` | error | `Conflicting mask directives on the spread of "<name>".` | Both `@mask_enable` and `@mask_disable` on one fragment spread. |
| `HV1015` | error | `Type "<T>" has more than one @key directive; declare the key fields once.` or `@key on type "<T>" names <fields>, which is not a scalar field of the type.` | A schema `@key` repeated on one type, or naming a non-scalar field. |
| `HV1016` | error | `Unknown list fragment "<name>"; no @list(name: "<list>") exists.` | A spread named `X_insert`/`X_remove`/`X_toggle` whose list is not registered. |
| `HV1017` | error | `<target> is imported by <file> but is not matched by include; add it to houdini-vue.config.ts.` | A `.gql`/`.graphql` import whose target is excluded from discovery or produced no document. |
| `HV1018` | warning | `<path> declares <gql> "<name>" but never imports it from '$houdini-vue'; the block compiles, but the component has no typed handle for it.` Hint: `import { <name> } from '$houdini-vue'`. | A `<gql>` block whose document name is never imported. |
| `HV1019` | error | `Document name "<name>" (<path>) cannot be used as a TypeScript identifier; rename the <kind>.` Hint: `for example "<name>$doc"`. | A document name that is not a usable identifier or collides with a reserved type name. |
| `HV1020` | error | `Operation "<name>" and fragment "<name>" collide onto one artifact name; rename one of them (they are separate documents).` Related entry: `the fragment with the same name`. | An operation and a fragment share a name. |
| `HV1021` | error | `"<field>" is aliased to "<alias>", which is a key field of "<T>"; the cache would compute record ids from the alias. Select the real key field or rename the alias.` | An alias equal to a key-field name of the parent type but different from the field's real name. |
| `HV1022` | error | `GraphQL<…> is not a supported document surface; use a .graphql/.gql file, a graphql\`…\` template, or a <gql> block.` | A `GraphQL<…>` type reference with type arguments in a script block. A bare `GraphQL` reference is ignored. |
| `HV2001` | error (thrown `ConfigError`) | Config messages, for example `"<option>" must be one of <set>.`, `No schema source: set one of "schemaPath", "schema" or "url" in houdini-vue.config.ts.`, `"runtimeDir" (<dir>) is inside "include"; move it outside the sources or fix the include globs.` Also `Cannot read directory "<dir>": <message>`. | An invalid config option, no schema source, `runtimeDir` inside `include`, or an unreadable directory during discovery. |
| `HV2002` | error (thrown `SchemaError`, or a diagnostic) | Schema messages, for example `Cannot read schema file "<path>": <message>`, `Cannot parse "<file>" as JSON: <message>`, `Introspection payload from "<file>" has no __schema field.`, `Cannot introspect "<url>": HTTP <status>.`, `No schema source configured.` Also `Invalid schema: <message>`. | The schema cannot be loaded, parsed or indexed, or `graphql.validate` throws on an invalid schema. |
| `HV2003` | error (thrown `EmitError`, or a diagnostic) | `cannot write <file>: <message>`, or the thrown message. | The generated tree cannot be written. |
| `HV2004` | error (thrown `ConfigError`) | `"<file>" exports a Promise; export the config object itself (an async config is not awaited, so every option would silently fall back to its default).`, `"<file>" has no default export.`, `Cannot load "<file>": <message>`, `No houdini-vue.config.ts or graphql.config.ts found in "<root>".` | The config module is missing or malformed, or the Vite plugin cannot load a config. |

The full trigger list for `HV1011` lives in `packages/core/src/extract.ts` and
`packages/core/src/validate.ts`.

## Runtime error classes (`HV3xxx`, `HV4xxx`)

Every class extends `HoudiniRuntimeError`, sets its own `name`, and carries its code as a literal
`readonly code` field. Constructors take the message first, then the code-specific fields, then a shared
`{ hint?: string; cause?: unknown }` options object. `hint` is absent rather than `undefined` when there
is none, and `cause` is passed to `Error`.

| Code | Class | Extra fields | Behavior |
| --- | --- | --- | --- |
| `HV3001` | `NetworkError` | `cause?: unknown` | The transport rejected before a response existed. Rejects the send. |
| `HV3002` | `HttpError` | `status: number`, `body: string` | A non-2xx HTTP response. |
| `HV3003` | `GraphQLHttpError` | `status: number`, `body: string` | A 2xx response whose body is not JSON, or an `errors`-only body with no `data` key. |
| `HV3004` | `SubscriptionTransportError` | none | The subscription transport errored or closed before `complete`. |
| `HV4001` | `MissingRecordError` | `type: string` | A payload had no value for any configured key field. Development only; the cache falls back to an inline and key-less storage path. |
| `HV4002` | `MissingFragmentSpreadError` | `fragment: string`, `parent: RecordId` | `useFragment` was handed a parent whose ` $fragments` marker lacks the fragment. Warned once per fragment name, data is `null`. |
| `HV4003` | `UnknownListError` | `list: string` | A `@list` operation named a list that was never registered. |
| `HV4004` | `UnknownPaginationError` | `artifact: string` | A page request was made against an artifact with no `refetch` spec. `client.fetchNextPage` warns (`HV4004`) and returns without a request. |
| `HV4005` | `SnapshotVersionMismatchError` | `found: number`, `expected = 1` | `hydrate` saw an unknown snapshot version or a different compiler major. The snapshot is ignored. |
| `HV4006` | `ClientDisposedError` | none | Any store or client call after `client.dispose()`. Throws in every build. |
| `HV4007` | `MaskedFieldReadError` | `field: string`, `recordId: RecordId` | A read of a field that masking excluded. Declared, not thrown anywhere in the runtime on this branch; a masked read omits the field. |
| `HV4008` | `FrozenSnapshotError` | `recordId: RecordId` | A write into a frozen snapshot. Declared, not thrown anywhere in the runtime on this branch. |

## The Vite seam error

`VizeSeamError` is exported from `@houdini-vue/vite` and carries `code = 'HV2004'`, an optional `hint` and
a `format()` method. It is thrown when a document surface cannot be served: an unanalyzable SFC, a
`<gql>` block index that does not exist, a `src` target outside the project, a `<gql>` block with no
compiled artifact, or a `graphql()` document still uncompiled in the module Vize's compiler produced.
The last two are the fail-loudly seams: under `vize()` the transform receives
`<abs>.vue.ts?vue&vize` rather than the SFC, and both a surviving tag and an unserved block would
otherwise reach the browser as the runtime's `graphql() must be compiled away` throw and an empty
`#app`. In a build, `buildEnd` additionally reports any `.vue` file with a `<gql>` block that neither
the primary rewrite nor the secondary compiled-module rewrite served. See
[getting-started.md](getting-started.md).

## Compiler error classes

| Class | Thrown by | Fields |
| --- | --- | --- |
| `CompileError` | `compileProject`/`validateProject` and the Vite codegen path when an error diagnostic exists | `diagnostics: readonly Diagnostic[]`, sorted; `message` is `formatDiagnostics(diagnostics)` |
| `ConfigError` | Config loading and resolution | `code: 'HV2001' | 'HV2002' | 'HV2004'` |
| `SchemaError` | Schema loading, parsing and indexing | `code = 'HV2002'` |
| `EmitError` | Writing the generated tree | `code = 'HV2003'` |

The CLI maps these to exit codes and prints diagnostics to stderr (or stdout for `check`). See
[api-reference.md](api-reference.md) and the CLI section of [getting-started.md](getting-started.md).

## Related pages

- [cache.md](cache.md) for `partial` and `stale`, which are states rather than errors.
- [fragments.md](fragments.md) for the `HV4002` masked-read contract.
- [getting-started.md](getting-started.md) for CLI exit codes and diagnostic formatting.
