---
title: "Errors"
---

# Errors and diagnostics

There are three ways an error reaches you:

1. **Compile diagnostics.** The compiler collects `Diagnostic` objects and reports them with a stable
   `FLMxxxx` code. Nothing is written to the generated tree while an error severity diagnostic exists.
2. **`QueryResult.errors`.** GraphQL execution errors and transport failures are carried on the result.
   The store never collapses `errors` into `data: null` and never drops it.
3. **Thrown runtime errors.** A small set of classes extends `FlammeRuntimeError`. A transport failure
   rejects the promise a send returns; a GraphQL error payload is data and does not.

`FLM1xxx` and `FLM2xxx` are compiler codes. `FLM3xxx` and `FLM4xxx` are runtime error classes, not
diagnostics. `FLM2004` doubles as the Vite seam error code (`VizeSeamError`).

The `FLM3xxx` block is **shared**, so the number alone does not identify a source: `@flamme/runtime`'s
error classes and the router generator's route-tree findings both number from 3001, and `FLM3004` is
additionally the Vue development warning for a client with no subscribe transport. The route
generator's findings are listed under [Route-table findings](#route-table-findings-flm3001flm3009).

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

## Diagnostics (`FLM1xxx`, `FLM2xxx`)

Severity is `'error' | 'warning' | 'info'`. Only `error` and `warning` are produced. `formatDiagnostic`
renders one line as `file:line:column severity CODE: message`, then one indented line per `related` entry,
then `hint:` when present.

| Code | Severity | Message (template) | Raised when |
| --- | --- | --- | --- |
| `FLM1001` | error | `Unknown fragment "${name}" spread by "${documentName}" at <path:line:col>.` | A fragment spread that is not in the project index and is not a generated `X_insert`/`X_remove`/`X_toggle` list pseudo-fragment. |
| `FLM1002` | error | `Fragment "${fragment.name}" (<path:line:col>) is never spread by an operation; add it to a query or delete it.` Hint when the project has no operations: `This project has no operations at all; check the "include" globs in flamme.config.ts.` | A fragment not reachable from any operation through the spread graph. |
| `FLM1003` | error | `Anonymous operations are not supported; name the ${document.kind} at <path:line:col>.` | An operation without a name. |
| `FLM1004` | error | `Duplicate document name "<name>": first declared at <a>, redeclared at <b>.` Related entry: `first declared here`. | Two fragments with the same name, or two operations whose document names collide. |
| `FLM1005` | error | `Type "<T>" declares key fields [<fields>] but the selection for "<field>" provides none of them; select "<first>" or fix types: { <T>: { keys: [...] } } in flamme.config.ts.` | A composite selection on a type with key fields where no key field is selected and none can be injected. |
| `FLM1006` | error | `Fragment cycle detected: <A> → <B> → <A>.` | A fragment spread cycle. Reported once per unique cycle. |
| `FLM1007` | error | The message of any `graphql.validate` error, prefixed with `<path:line:col>`. Also `@list is only supported on list and connection fields; "<field>" is <T>.` and `@paginate requires a connection field; "<field>" is <T> and has no "pageInfo" field.` (hint: `select a field whose type has edges/pageInfo, or remove @paginate`). | Any schema validation error, an unknown directive, `@list` on a non-list, or `@paginate` on a non-connection. |
| `FLM1008` | error | `Directive "@<name>" is not supported by flamme <major>.x; it is reserved.` Also `Directive "@paginate" is not supported inside a fragment definition; it would generate the companion document "<Name>_Pagination_Query".`, `Directive "@cache" is only supported on operations; it is reserved for fragments.`, `Directive "@optimisticKey" is only supported on a field; it marks the field that will hold a created record's server id.`, `Directive "@listTarget" is only supported on a list operation spread ("...<List>_insert", "...<List>_remove", "...<List>_toggle"); it names the list the operation targets.`, `Directive "@<name>" is not supported inside a fragment definition; the directive belongs on the spread in the operation that requests the data.`, `Directive "@stream" is not supported inside a fragment definition; a fragment has no request of its own, so the stream cannot be delivered. Put the field and its @stream in the operation.`, `Conflicting "@when" and "@when_not" on the spread of "<name>"; a spread is included under one condition.` and `Directive "@<name>" is not supported on a list operation spread ("...<List>_insert"); conditional list operations are reserved and the spread's fields are not selected.` | Any reserved directive, `@key` on a definition, `@paginate` inside a fragment, `@cache` on a fragment, `@optimisticKey` anywhere but a field, `@listTarget` anywhere but a list-operation spread, a conditional directive on a list-operation spread, or `@when` and `@when_not` on one spread. |
| `FLM1009` | error | `Document "<name>" paginates two fields ("<a>", "<b>"); only one paginated field per document is supported.` | A second `@paginate` field in one document. |
| `FLM1010` | error | `Ambiguous document filename "<base>": <a> and <b> cannot both be imported as './<base>'.` Related entry: `the other document with this filename`. | Two document files share a basename. |
| `FLM1011` | error or warning | Many messages. Extraction: `cannot parse the script block`, `graphql(…) must be called with exactly one static string`, ``graphql`…` must be a static string; interpolation is not supported``, `cannot parse the document`, `a document must contain exactly one operation or fragment, found <n>`, `only operations and fragments can be compiled into artifacts`, `cannot read the file`, `cannot parse the single file component`, `cannot read <script src="…">`, `src="…" resolves outside the project`. Validation (error): `@loading(count:) requires an integer literal.`, `@listTarget requires a string literal naming a list: @listTarget(name: "<list>").`, `@<directive> requires a string literal naming a boolean variable: @<directive>(argument: "isLoggedIn").`, `@<directive>(argument: "<variable>") names a variable that "<document>" does not declare.`, `@<directive>(argument: "<variable>") requires a boolean variable; "<document>" declares $<variable>: <type>.` Warning: ``a graphql`…` tag is not bound to an import from '$flamme' and was ignored.` (hint: `import { graphql } from '$flamme'`), `@cache on a <kind> has no effect; the policy applies to queries only.` and `@required has no effect on "<field>": <T>.<field> is already non-null.` | A malformed extraction surface, a bad `@loading(count:)`, `@listTarget` or `@when` argument, an unbound `graphql` tag (warning), `@cache` on a mutation or subscription (warning), or `@required` on an already non-null field (warning). |
| `FLM1012` | error | `List "<name>" is also declared on type "<T>" at <path:line:col>.` Related entry: `first declared on "<T>" here`. | The same `@list(name:)` registered with a different element type. |
| `FLM1013` | error | `@loading(count: <n>) requires a list field; "<field>" is <Parent>.<name>.` | `@loading(count:)` on a non-list field. |
| `FLM1014` | error | `Conflicting mask directives on the spread of "<name>".` | Both `@mask_enable` and `@mask_disable` on one fragment spread. |
| `FLM1015` | error | `Type "<T>" has more than one @key directive; declare the key fields once.` or `@key on type "<T>" names <fields>, which is not a scalar field of the type.` | A schema `@key` repeated on one type, or naming a non-scalar field. |
| `FLM1016` | error | `Unknown list fragment "<name>"; no @list(name: "<list>") exists.` Also `@listTarget(name: "<list>") names a list that no document declares; no @list(name: "<list>") exists.` | A spread named `X_insert`/`X_remove`/`X_toggle` whose list is not registered, or a `@listTarget(name: "<list>")` naming a list no document declares. |
| `FLM1017` | error | `<target> is imported by <file> but is not matched by include; add it to flamme.config.ts.` | A `.gql`/`.graphql` import whose target is excluded from discovery or produced no document. |
| `FLM1019` | error | `Document name "<name>" (<path>) cannot be used as a TypeScript identifier; rename the <kind>.` Hint: `for example "<name>$doc"`. | A document name that is not a usable identifier or is a reserved word. |
| `FLM1020` | error | `Operation "<name>" and fragment "<name>" collide onto one artifact name; rename one of them (they are separate documents).` Related entry: `the fragment with the same name`. | An operation and a fragment share a name. |
| `FLM1021` | error | `"<field>" is aliased to "<alias>", which is a key field of "<T>"; the cache would compute record ids from the alias. Select the real key field or rename the alias.` | An alias equal to a key-field name of the parent type but different from the field's real name. |
| `FLM1022` | error | `<path:line:col> GraphQL<…> is not a supported document surface; use a .graphql/.gql file, a graphql\`…\` tag, or the Page export of a +page.ts.` | A `GraphQL<…>` type reference with type arguments in a script block. A bare `GraphQL` reference is ignored. |
| `FLM1023` | warning | `Fragment "<name>" is spread on "<T>", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no " $fragments" reference is generated for it.` Hint: `give "<T>" a key field (schema @key or types: { <T>: { keys: ["id"] } }) to make the fragment addressable, or keep selecting its fields in the parent` | A fragment spread on a composite type with no key fields. The fields are inlined; no reference is written, so `useFragment` has nothing to read. |
| `FLM1024` | error | `Cannot bind the cursor variable "$$<name>": the document declares it as <T>, but @paginate sends <T2> for "<name>". Rename the variable or remove @paginate.` | A variable `@paginate` needs for its cursor already declared with an incompatible type. |
| `FLM1025` | error | `The persisted-query manifest "<path>" is missing.` or `The persisted-query manifest "<path>" is stale: operation(s) "<names>" changed id.` Hint: run `flamme generate --persisted` and commit the result | `flamme check --persisted` finds the committed manifest missing or stale. Ids are compared, not bytes. |
| `FLM1026` | error | `The @<directive> label "<label>" is used twice in "<name>"; labels must be unique across a document so a patch can be attributed.` Related entry: `the first use of this label`. Also `@stream(initialCount:) requires a non-negative integer literal; "<field>" has <n>` (or `a non-literal value`) and `@stream is only supported on list fields; "<field>" is <T>.<field>, whose type is <T2>.` | A duplicate `@defer`/`@stream` label, a non-literal or negative `initialCount`, or `@stream` on a non-list field. |
| `FLM1027` | error | `<path:line:col> "<path>" declares the query "<name>" (operation "<name>") in a component; move it to a colocated "+page.gql" document or a "+page.ts" Page export.` | A `query` operation declared inline in a component. A fragment, a mutation or a subscription may be declared inline; a query belongs to the route. |
| `FLM1028` | error | `"<path>" has no "Page" export; …` (the rest names the three fixes: `export const Page = graphql`…``, import the page's query from a shared module, or delete the file) | A `+page.ts` or `+layout.ts` with no binding named `Page`. |
| `FLM1029` | error | `"<path>" exports "Page" but it does not resolve to a document: <detail>.` | A `Page` export that resolves to neither a `graphql()` tag in the module nor an import that names exactly one document. |
| `FLM1030` | error | `<path>: this directory declares both "+page.gql" and "+page.ts"; "+page.gql" is the page's loader. Delete one of them.` | A directory that declares both surfaces for one role. The document file is the loader. |
| `FLM1031` | warning | The `graphql-js` `NoDeprecatedCustomRule` message, verbatim: a use of a deprecated field, argument, input field or enum value. | Any selection of a schema element marked `@deprecated`. |
| `FLM2001` | error (thrown `ConfigError`, or a diagnostic from discovery) | Config messages, for example `"<option>" must be one of <set>.`, `No schema source: set one of "schemaPath", "schema" or "url" in flamme.config.ts.`, `"runtimeDir" (<dir>) is inside "include"; move it outside the sources or fix the include globs.` Also `Cannot read directory "<dir>": <message>`. | An invalid config option, no schema source, `runtimeDir` inside `include`, or an unreadable directory during discovery. |
| `FLM2002` | error (thrown `SchemaError`, or a diagnostic) | Schema messages, for example `Cannot read schema file "<path>": <message>`, `Cannot parse "<file>" as JSON: <message>`, `Introspection payload from "<file>" has no __schema field.`, `Cannot introspect "<url>": HTTP <status>.`, `No schema source configured.` Also `Invalid schema: <message>`. | The schema cannot be loaded, parsed or indexed, or `graphql.validate` throws on an invalid schema. |
| `FLM2003` | error (thrown `EmitError`, or a diagnostic) | `cannot write <file>: <message>`, or the thrown message. | The generated tree cannot be written. |
| `FLM2004` | error (thrown `ConfigError`) | `"<file>" exports a Promise; export the config object itself (an async config is not awaited, so every option would silently fall back to its default).`, `"<file>" has no default export.`, `Cannot load "<file>": <message>`, `No flamme.config.ts or graphql.config.ts found in "<root>".` | The config module is missing or malformed, or the Vite plugin cannot load a config. |
| `FLM2005` | error | `Compiler plugin "<name>" failed in <hook>: <message>` Hint: `fix or remove the plugin in flamme.config.ts; a plugin that throws fails the run` | A compiler plugin hook throws, or its returned promise rejects. One diagnostic names the plugin and the hook; the error severity stops the write, so nothing is written and the previous tree stays intact (`packages/core/src/plugins/host.ts`). The location is `flamme.config.ts:1:1` for a run-level hook and the document's source for `transformDocument`/`validate`. |

The full trigger list for `FLM1011` lives in `packages/core/src/extract.ts` and
`packages/core/src/validate.ts`, and the `FLM1027`-`FLM1030` rules live in
`packages/core/src/extract.ts` and `packages/core/src/page-module.ts`. The table above is every code
`packages/core/src` and `packages/vite/src` can raise; `FLM1018` (the retired SFC custom-block document
surface) is reserved and raised nowhere.

## Route-table findings (`FLM3001`-`FLM3010`)

`@flamme/router`'s planner (`planRoutes`) reports a finding about the route tree through
`flammeRoutesPlugin({ onError })`, the compiler plugin `flamme generate`, `flamme check` and the Vite
plugin's compiler pass all run: the tree is still written, and the record the finding is about is left
out rather than half-built. The file in each message is the project-relative file (or directory) the
finding is about. `'report'` (the default) reports every finding as a **warning** diagnostic and the
run exits `0`; `'fail'` reports them as errors, so the run stops before anything is written and exits
`1`; `'ignore'` reports nothing and writes the table. The Vite plugin's own route pass plans the same
tree and logs each finding a registered plugin did not report, so a project that never registers the
plugin still sees them as warnings. The three modes are tabulated in
[plugins.md](/plugins#a-compiler-plugin).

| Code | Message (template) | Raised when |
| --- | --- | --- |
| `FLM3001` | `"<file>" has no index page, so it is not a route record of its own; …` or `"<file>" plans the same route name "<name>" as another file; the first one wins.` | A pathless root layout that owns no page and has a sibling page file, or two files (a page and a group) planning one route name. |
| `FLM3002` | `"<source>" declares "<document>" but the compiler emitted no such artifact; the route will have no loader for it.` | A route loader whose document produced no artifact (checked only when the run knows the artifact list). |
| `FLM3003` | `"<file>" reads $<variable> (<type>) but the route "<path>" declares no "<variable>" param and the document has no default; …` | A required variable no enclosing route param provides (for a route group, the enclosing route's path is named). |
| `FLM3004` | `"<file>" declares <n> query documents (<names>); using "<name>" from the <surface> surface.` | More than one query document among one record's loader candidates (the `.vue` file's own documents plus its colocated `+page.gql`/`+page.ts`). |
| `FLM3005` | `"<dir>" is a route group with no component; add "<dir>/+page.vue" to render its section, or delete the group.` | A `(name)` directory with no `+page.vue`. The group plans no record. |
| `FLM3006` | `"<dir>" is a route group with no document; add "<dir>/+page.gql" (or a "+page.ts" exporting "Page"), or delete the group.` or `"<file>" declares no query, so the route group "<dir>" has no loader; …` | A `(name)` directory with no document (or page module), or a document that carries no query and the component that would render it. The group plans no record. |
| `FLM3007` | `"<file>" is a named document, which this version no longer supports; a page declares one document, and a second is a route group. Move it to "<dir>/(<handle>)/+page.gql", read it with usePageQuery() from "<dir>/(<handle>)/+page.vue", and render <RouterView /> where its section goes.` For a retired **layout** document: `"<file>" is a named layout document, … a layout declares one document. Move the query into "<dir>/+layout.gql" if the layout needs it, or into a route group's "+page.gql" if it belongs to a page's section; a group declares a page document, not a second layout one.` | The retired `+page.<handle>.gql` / `+layout.<handle>.gql` spelling. It never becomes a loader. A page document's replacement is a route group; a layout's second document has no group equivalent (a group's `+layout.vue` carries no document of its own), so its message says so instead of naming a file the planner rejects. |
| `FLM3008` | `"<file>" is inside the route group "<dir>", which declares only "+page.vue", "+page.gql" (or "+page.ts" exporting "Page") and an optional "+layout.vue"; move the file out of the group.` | A file in a group's directory that the convention does not use, including a file below a group's directory. |
| `FLM3009` | `"<group dir>" is a route group at the pages root, but no "index.vue" page renders there; add "<pagesDir>/index.vue" and put "<RouterView />" where the group's section goes, or move the group into the directory of the route it belongs to. The group plans no record.` Or, in a directory no record covers: `"<group dir>" is a route group in "<dir>", which declares no page, index page or layout record; add "<dir>/index.vue" or "<dir>/+layout.vue", …`. Or, inside a group that plans no record: `"<group dir>" is a route group inside "<group>", which plans no record of its own; …` | A group whose enclosing directory has no route record to nest under: a top-level group with no root `index.vue` (the root `+layout.vue` is not a candidate, because the group's pathless record would take `/` and drop the layout's redirect), or a group in a directory no page, index page or layout declares. The group plans no record rather than being re-parented to `path: ''` at the URL root. |
| `FLM3010` | `"<dir>/404.vue" (or "<dir>/[...notFound].vue") sits in a directory no route record covers; add "<dir>/index.vue" or "<dir>/+layout.vue" so the catch-all has a record to nest under, or move it into the directory of the route it belongs to. The catch-all plans no record, because a top-level one would match the whole app rather than this subtree.` | A catch-all file whose directory declares no page, index page or layout, so no record covers the URL it catches. It plans no record rather than a flat record at the directory's absolute path, which would match every path in the app. |

## Runtime error classes (`FLM3xxx`, `FLM4xxx`)

Every class extends `FlammeRuntimeError`, sets its own `name`, and carries its code as a literal
`readonly code` field. Constructors take the message first, then the code-specific fields, then a shared
`{ hint?: string; cause?: unknown }` options object. `hint` is absent rather than `undefined` when there
is none, and `cause` is passed to `Error`.

| Code | Class | Extra fields | Behavior |
| --- | --- | --- | --- |
| `FLM3001` | `NetworkError` | `cause?: unknown` | The transport rejected before a response existed. Rejects the send. |
| `FLM3002` | `HttpError` | `status: number`, `body: string` | A non-2xx HTTP response. |
| `FLM3003` | `GraphQLHttpError` | `status: number`, `body: string` | A 2xx response whose body is not JSON, or an `errors`-only body with no `data` key. Raised by the transport and by every multipart path. |
| `FLM3004` | `SubscriptionTransportError` | none | The subscription transport errored or closed before `complete`. Both shipped transports report the failure this code wraps: `createWebSocketTransport` and `createSseTransport`. The same code is also a Vue development warning when a client has no subscribe transport. |
| `FLM4001` | `MissingRecordError` | `type: string` | A payload had no value for any configured key field. Development only; the cache falls back to an inline and key-less storage path. |
| `FLM4002` | `MissingFragmentSpreadError` | `fragment: string`, `parent: RecordId` | `useFragment` was handed a parent whose ` $fragments` marker lacks the fragment. Warned once per fragment name, data is `null`. |
| `FLM4003` | `UnknownListError` | `list: string` | `cache.list("<name>")` for a name no `@list(name:)` registered. A list operation on an unknown name warns instead. |
| `FLM4004` | `UnknownPaginationError` | `artifact: string` | A page method on an artifact with no `refetch` spec, thrown by the handle's `loadNextPage`/`loadPreviousPage` through `cursorHandlers`. `client.fetchNextPage` warns (`FLM4004`) and returns without a request. |
| `FLM4005` | `SnapshotVersionMismatchError` | `found: number`, `expected = 1` | `hydrate` saw an unknown snapshot version or a different compiler major. It throws; a caller that passes `hydrate` to `createFlamme` sees the rejection rather than a silently ignored snapshot. |
| `FLM4006` | `ClientDisposedError` | none | Any store or client call after `client.dispose()`. Throws in every build. |
| `FLM4007` | `MaskedFieldReadError` | `field: string`, `recordId: RecordId` | A read of a field that masking excluded. Declared, not thrown anywhere in the runtime on this branch; a masked read omits the field. |
| `FLM4008` | `FrozenSnapshotError` | `recordId: RecordId` | A write into a frozen snapshot. Declared, not thrown anywhere in the runtime on this branch. |

### Wiring errors thrown as plain `Error`s (`FLM4009`-`FLM4015`, `FLM4016`-`FLM4020`)

A misconfiguration in a composable's surroundings is reported as a plain `Error` whose message carries
the code, thrown **synchronously** rather than through the tagged-error taxonomy, because the mistake is
in the app's wiring and not in a request. None of them is a member of the tagged `FlammeError` union, so
none is a case an `Effect` program has to handle.

| Code | Thrown by | When |
| --- | --- | --- |
| `FLM4009` | `useRouteLoaders()` (`@flamme/router`) | No loaders map was provided: `app.provide(routeLoadersKey(), loaders)` did not run before the mount. |
| `FLM4010` | `usePageQuery()` (`@flamme/router`) | The deepest matched page record carries no loader, or the route matches no page record. A record whose own loader is missing falls back to an ancestor page record before it reports. |
| `FLM4011` | `createFlammeRouter()` (`@flamme/router/auto`) | The `$flamme/auto-routes` shim could not be resolved, threw while it evaluated, or loaded without a route table. Pass `routes` explicitly outside a generated build. A project with no `src/pages` is exempt when it passes `handwritten` records **and the shim is missing**: they compose onto an empty base instead of reporting `FLM4011`. A shim that exists and throws is always reported, with the original error as the cause, because treating it as "no generated routes" would install a router with every generated route missing. |
| `FLM4012` | `defineFlammeRoutes()` (`@flamme/router/auto`) | A generated record names a `parent` no record declares: the generated tree is stale or hand-edited. |
| `FLM4013` | `useFlammeAtoms()` (`@flamme/effect/vue`) | No atom client was provided: `app.use(flammeAtomsPlugin(atoms))` did not run before the mount. |
| `FLM4014` | the getter `usePageAtom()` returns, from `pageSourceOf` (`@flamme/effect/vue`) | The route is a page but carries no loader, or there is no page record for the route. |
| `FLM4015` | `usePageQuery({ document })` (`@flamme/router`) | The retired `document` option: a route's second document is a route group. The message names the group the document moved to. |
| `FLM4016` | `composeFlammeRoutes()` (`@flamme/router/auto`) | A hand-written route names a `parent` that neither the generated table nor the hand-written records declare. |
| `FLM4017` | `composeFlammeRoutes()` (`@flamme/router/auto`) | A record declares a `path` another record owns in the composed table, which would make one of the two unreachable: a hand-written record reusing one, or a replacement that moves onto a generated record's path. Ownership is read off the composed table, so the path a replacement moved away from is free. |
| `FLM4018` | `composeFlammeRoutes()` (`@flamme/router/auto`) | Two hand-written routes share one `name`, which is what a record's `parent` points at. |
| `FLM4019` | `defineFlammeRoutes()` (`@flamme/router/auto`) | A `parent` chain closes on itself (a self-parent, or two or more records in a cycle). The message names the cycle (`"A" -> "B" -> "A"`). No record in the cycle is a root, so the nesting pass would install none of them. |
| `FLM4020` | `composeFlammeRoutes()` (`@flamme/router/auto`) | A replacement declares a different `path` from the generated record it replaces, and generated records still nest under that name. The message names the record, both paths and every such child: the children's URLs were planned against the generated path, and a pathless child (a route group) renders at its parent's URL and moves with it. |

`FLM4013` is no longer raised by `packages/router`: nothing there carries the code, and a route's
second document is a route group, so there is no handle to look up. It survives only as the "no atom
client" code in `@flamme/effect/vue` (`packages/effect/src/vue/app.ts`). Read the message rather than
the number alone.

```text
usePageQuery({ document: "types" }) was removed (FLM4015): a route's second document is a route group
now. Move +page.types.gql to `(types)/+page.gql`, add `(types)/+page.vue` beside it, call
`usePageQuery()` from that component with no argument, and render `<RouterView />` in the parent where
the section goes. The parent cannot read the group’s document.
```

```text
No Flamme atom client was provided (FLM4013). Call `app.use(flammeAtomsPlugin(atoms))` before the app
mounts, where `atoms` is what `createFlammeAtoms()` returned.
```

```text
The route "/:id?" is a page but carries no loader (FLM4014). A page declares its query with a colocated
`+page.gql` (or a `+page.ts` "Page" export); a page with no query reads no atom.
```

See [effect.md](/effect#in-a-vue-app-atoms-and-page-queries) and
[routing.md](/routing#a-second-document-a-route-group).

## The Vite seam error

`VizeSeamError` is exported from `@flamme/vite` and carries `code = 'FLM2004'`, an optional `hint` and
a `format()` method that renders `FLM2004  <message>` plus the hint. It has exactly two throw sites,
both about the Vize compiled-module rewrite: `@vizejs/native` could not be loaded while `sfc: 'vize'`
was requested, and a `graphql()` document survived the rewrite in a module Vize compiled. The second is
the fail-loudly seam: under `vize()` the transform receives `<abs>.vue.ts?vue&vize` rather than the
SFC, and a surviving tag would otherwise reach the browser as the runtime's
`graphql() must be compiled away` throw and an empty `#app`. An unparsable SFC and a `.gql` file with no
index record return no transform instead of throwing. See [getting-started.md](/getting-started).

## Compiler error classes

| Class | Thrown by | Fields |
| --- | --- | --- |
| `CompileError` | `compileProject`, and the Vite codegen path and the CLI, when an error diagnostic exists | `diagnostics: readonly Diagnostic[]`, sorted; `message` is `formatDiagnostics(diagnostics)` |
| `ConfigError` | Config loading and resolution | `code: 'FLM2001' | 'FLM2002' | 'FLM2004'`; nothing throws it with `FLM2002` |
| `SchemaError` | Schema loading, parsing and indexing | `code = 'FLM2002'` |
| `EmitError` | Writing the generated tree | `code = 'FLM2003'` |

The CLI maps these to exit codes and prints diagnostics to stderr (or stdout for `check`). See
[api-reference.md](/api-reference) and the CLI section of [getting-started.md](/getting-started).

## Related pages

- [cache.md](/cache) for `partial` and `stale`, which are states rather than errors.
- [fragments.md](/fragments) for the `FLM4002` masked-read contract.
- [getting-started.md](/getting-started) for CLI exit codes and diagnostic formatting.
