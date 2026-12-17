---
title: "Errors"
group: "Operating"
order: 1
slug: "errors"
---

# Errors

An error surfaces in one of three ways:

1. **Compile diagnostics.** The compiler collects `Diagnostic` objects and reports them with a stable
   `FLMxxxx` code. Nothing is written to the generated tree while an error-severity diagnostic exists.
2. **`QueryResult.errors`.** GraphQL execution errors and transport failures are carried on the result.
   The store never collapses `errors` into `data: null` and never drops it.
3. **Thrown runtime errors.** A small set of classes extends `FlammeRuntimeError`. A transport failure
   rejects the promise a send returns; a GraphQL error payload is data and does not.

`FLM1xxx` and `FLM2xxx` are compiler codes. `FLM3xxx` and `FLM4xxx` are runtime error classes, not
diagnostics, and the `FLM3xxx` block is shared: `@flamme/runtime`'s error classes, the route
generator's route-tree findings (`FLM3001`-`FLM3010`, `FLM3016`, `FLM3017`) and its composition findings
(`FLM3011`-`FLM3015`) all number from 3001, and `FLM3004` is also the Vue development warning
for a client with no subscribe transport. `FLM2004` doubles as the Vite seam error code.

A broken document is reported before it can reach a browser:

```proof
id: flamme-check-reports-error
claim: A broken document fails the check with its code, its message and its line and column.
check: flamme-check-reports-error
expected: The run's diagnostics name `FLM1003`, the document file, and a line and column, and the reported failures are errors, not warnings.
```

A transport failure is tagged, so a caller can branch on the class rather than read the message:

```proof
id: transport-failure-is-network-error
claim: A transport failure reaches the caller as a tagged `NetworkError`, not as a bare message.
check: transport-failure-is-network-error
expected: The rejection is an instance of `NetworkError` with code `FLM3001` and the original failure as its cause.
```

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
the first `Error` instance in the list when there is one (a transport failure, so `instanceof
NetworkError` works), and with the error list itself when every entry is a GraphQL error payload. A
`CacheOnly` miss is expected and never rejects. `ClientConfig.throwOnError: false` disables the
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

Severity is `'error' | 'warning' | 'info'`, and only `error` and `warning` are produced. A diagnostic
carries a location, an optional `related` list and an optional `hint`. `formatDiagnostic` renders one
line as `file:line:column severity CODE: message`, then one indented line per `related` entry, then
`hint:` when present. The CLI prints the terser `file:line:col  FLMxxxx  message` and reports severity
through its exit code.

| Code | Severity | Message (template) | Raised when |
| --- | --- | --- | --- |
| `FLM1001` | error | `Unknown fragment "${name}" spread by "${documentName}" at <path:line:col>.` | A fragment spread that is not in the project index and is not a generated `X_insert`/`X_remove`/`X_toggle` list pseudo-fragment. |
| `FLM1002` | error | `Fragment "${fragment.name}" (<path:line:col>) is never spread by an operation; add it to a query or delete it.` Hint when the project has no operations: `This project has no operations at all; check the "include" globs in flamme.config.ts.` | A fragment not reachable from any operation through the spread graph. |
| `FLM1003` | error | `Anonymous operations are not supported; name the ${document.kind} at <path:line:col>.` | An operation without a name. |
| `FLM1004` | error | `Duplicate document name "<name>": first declared at <a>, redeclared at <b>.` Related entry: `first declared here`. | Two fragments with the same name, or two operations whose document names collide. |
| `FLM1005` | error | `Type "<T>" declares key fields [<fields>] but the selection for "<field>" provides none of them; select "<first>" or fix types: { <T>: { keys: [...] } } in flamme.config.ts.` | A composite selection on a type with key fields where no key field is selected and none can be injected. |
| `FLM1006` | error | `Fragment cycle detected: <A> → <B> → <A>.` | A fragment spread cycle. Reported once per unique cycle. |
| `FLM1007` | error | The message of any `graphql.validate` error, prefixed with `<path:line:col>`. Also `@list is only supported on list and connection fields; "<field>" is <T>.` and `@paginate requires a connection field; "<field>" is <T> and has no "pageInfo" field.` (hint: `select a field whose type has edges/pageInfo, or remove @paginate`). | Any schema validation error, an unknown directive, `@list` on a non-list, or `@paginate` on a non-connection. A field conflict where one side comes from a fragment spread with arguments gets the hint `the fragment spread with arguments selects "<field>" too; give that spread its own reference with @as(name: "…"), as in ...<Name>(<args>) @as(name: "<name>")`. |
| `FLM1008` | error | `Directive "@<name>" is not supported by flamme <major>.x; it is reserved.` Also `Directive "@paginate" is not supported inside a fragment definition; it would generate the companion document "<Name>_Pagination_Query".`, `Directive "@cache" is only supported on operations; it is reserved for fragments.`, `Directive "@optimisticKey" is only supported on a field; it marks the field that will hold a created record's server id.`, `Directive "@listTarget" is only supported on a list operation spread ("...<List>_insert", "...<List>_remove", "...<List>_toggle"); it names the list the operation targets.`, `Directive "@<name>" is not supported inside a fragment definition; the directive belongs on the spread in the operation that requests the data.`, `Directive "@stream" is not supported inside a fragment definition; a fragment has no request of its own, so the stream cannot be delivered. Put the field and its @stream in the operation.`, `Conflicting "@when" and "@when_not" on the spread of "<name>"; a spread is included under one condition.` and `Directive "@<name>" is not supported on a list operation spread ("...<List>_insert"); conditional list operations are reserved and the spread's fields are not selected.` | Any reserved directive, `@key` on a definition, `@paginate` inside a fragment, `@cache` on a fragment, `@optimisticKey` anywhere but a field, `@listTarget` anywhere but a list-operation spread, a conditional directive on a list-operation spread, or `@when` and `@when_not` on one spread. |
| `FLM1009` | error | `Document "<name>" paginates two fields ("<a>", "<b>"); only one paginated field per document is supported.` | A second `@paginate` field in one document. |
| `FLM1010` | error | `Ambiguous document filename "<base>": <a> and <b> cannot both be imported as './<base>'.` Related entry: `the other document with this filename`. | Two document files share a basename. |
| `FLM1011` | error or warning | Many messages. Extraction: `cannot parse the script block`, `graphql(…) must be called with exactly one static string`, ``graphql`…` must be a static string; interpolation is not supported``, `cannot parse the document`, `a document must contain exactly one operation or fragment, found <n>`, `only operations and fragments can be compiled into artifacts`, `cannot read the file`, `cannot parse the single file component`, `cannot read <script src="…">`, `src="…" resolves outside the project`. Validation (error): `@loading(count:) requires an integer literal.`, `@listTarget requires a string literal naming a list: @listTarget(name: "<list>").`, `@<directive> requires a string literal naming a boolean variable: @<directive>(argument: "isLoggedIn").`, `@<directive>(argument: "<variable>") names a variable that "<document>" does not declare.`, `@<directive>(argument: "<variable>") requires a boolean variable; "<document>" declares $<variable>: <type>.` Warning: ``a graphql`…` tag is not bound to an import from '$flamme' and was ignored.`` (hint: `import { graphql } from '$flamme'`), `@cache on a <kind> has no effect; the policy applies to queries only.` and `@required has no effect on "<field>": <T>.<field> is already non-null.` | A malformed extraction surface, a bad `@loading(count:)`, `@listTarget` or `@when` argument, an unbound `graphql` tag (warning), `@cache` on a mutation or subscription (warning), or `@required` on an already non-null field (warning). |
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
| `FLM1023` | warning | `Fragment "<name>" is spread on "<T>", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no " $fragments" reference is generated for it.` Hint: `give "<T>" a key field (schema @key or types: { <T>: { keys: ["id"] } }) to make the fragment addressable, or keep selecting its fields in the parent`. | A fragment spread on a composite type with no key fields. The fields are inlined, so `useFragment` has nothing to read. |
| `FLM1024` | error | `Cannot bind the cursor variable "$$<name>": the document declares it as <T>, but @paginate sends <T2> for "<name>". Rename the variable or remove @paginate.` | A variable `@paginate` needs for its cursor already declared with an incompatible type. |
| `FLM1025` | error | `The persisted-query manifest "<path>" is missing.` or `The persisted-query manifest "<path>" is stale: operation(s) "<names>" changed id.` Hint: run `flamme generate --persisted` and commit the result. | `flamme check --persisted` finds the committed manifest missing or stale. Ids are compared, not bytes. |
| `FLM1026` | error | `The @<directive> label "<label>" is used twice in "<name>"; labels must be unique across a document so a patch can be attributed.` Related entry: `the first use of this label`. Also `@stream(initialCount:) requires a non-negative integer literal; "<field>" has <n>` (or `a non-literal value`) and `@stream is only supported on list fields; "<field>" is <T>.<field>, whose type is <T2>.` | A duplicate `@defer`/`@stream` label, a non-literal or negative `initialCount`, or `@stream` on a non-list field. |
| `FLM1027` | error | `<path:line:col> "<path>" declares the query "<name>" (operation "<name>") in a component; move it to a colocated "+page.gql" document or a "+page.ts" Page export.` | A `query` operation declared inline in a component. A fragment, a mutation or a subscription may be declared inline; a query belongs to the route. |
| `FLM1028` | error | `"<path>" has no "Page" export; …` (the rest names the three fixes: `export const Page = graphql`…``, import the page's query from a shared module, or delete the file). | A `+page.ts` or `+layout.ts` with no binding named `Page`. |
| `FLM1029` | error | `"<path>" exports "Page" but it does not resolve to a document: <detail>.` | A `Page` export that resolves to neither a `graphql()` tag in the module nor an import that names exactly one document. |
| `FLM1030` | error | `<path>: this directory declares both "+page.gql" and "+page.ts"; "+page.gql" is the page's loader. Delete one of them.` | A directory that declares both surfaces for one role. The document file is the loader. |
| `FLM1031` | warning | The `graphql-js` `NoDeprecatedCustomRule` message, verbatim: a use of a deprecated field, argument, input field or enum value. | Any selection of a schema element marked `@deprecated`. |
| `FLM1032` | error, or warning | `The composed document name "<name>" collides with the document "<file>"; rename that document (FLM1032).` (error). `@paginate on "<key>" has no "name"; without one a mutation cannot insert into it.` Hint: `add name: "Moves" to @paginate and spread ...Moves_insert in the mutation` (warning). | A composed route document's generated name already belongs to a user document, which fails the run (`routing.compose: 'route'`), or a `@paginate` field with no `name`. |
| `FLM1049` | error | `<file>:<line>:<col> the document "<name>" nests <n> selection sets deep; the compiler's limit is <limit>.` Also `… reaches <n> selection sets deep once its fragment spreads are expanded; …`. Hint: `split the chain across fragments so no definition nests deeper than <limit> selection sets.` (or `shorten the fragment chain…`). | A document, or the expansion of its fragment spreads, exceeds the compiler's selection-depth limit. The document is dropped and the rest of the project still compiles. |
| `FLM1050` | error | `"<file>" is a page file directly inside the route group "<dir>"; a parenthesised directory shares a layout without adding a URL segment, and declares no page.` Hint: `move "<file>" out of "<dir>": if the data belongs to a component, declare a fragment beside it and read it with useFragment; if the component owns the request, put the query in a standalone document and read it with useQuery(Document, variables).` | A `+page.gql`, `+page.graphql`, `+page.ts` or `+page.vue` directly inside a `(name)` directory. The file is not a document, a module or a component of any record, and the records inside the group are ordinary routes of it. |
| `FLM1051` | error | `Variable "$<var>" of fragment "<Name>" has the type "<Type>", which is not an input type of the schema.` Also `Fragment "<Name>" declares the variable "$<var>" more than once.` | A fragment variable whose type names no scalar, enum or input object of the schema, or a variable declared twice on one fragment. |
| `FLM1052` | error | `The default of variable "$<var>" of fragment "<Name>" does not fit its type "<Type>": <reason>.` | A fragment variable's default that is not a valid value of its type. |
| `FLM1053` | error | `...<Name>(<arg>: …) passes an argument the fragment does not declare; it declares $<vars>.` (or `it declares no variables.`) Also `...<Name>(<arg>: …) passes "<arg>" more than once.` | A spread argument the fragment declares no variable for (on a list-operation spread too), or an argument passed twice. |
| `FLM1054` | error | `...<Name>(<arg>: …) does not fit the variable's type "<Type>": <reason>.` The reason is `<value> is not a "<Type>"`, `"$<var>" is declared as "<Type>"`, or `a list or object containing a variable cannot be part of a cache key; pass the variable itself, or a literal`. | An argument that is not a valid value of its variable's type, an operation or fragment variable whose type cannot flow into it (a nullable variable into a non-null fragment variable, even one with a default, as in graphql-js 17), or a list or object literal that contains a variable. |
| `FLM1055` | error | `The spread of "<Name>" does not pass the required variable "$<var>" ("<Type>", no default); write ...<Name>(<var>: …).` | A spread that leaves a non-null fragment variable without a default unpassed. |
| `FLM1056` | error | `Fragment "<Name>" is spread twice on one record with different arguments, (…) and (…), but a record has one " $fragments" slot per fragment.` Hint: `name one of the spreads with @as(name: "…") so each binding of "<Name>" gets its own reference`. | Two spreads of one fragment without `@as` and with different arguments reach one selection, directly or through other fragments' spreads (the RFC requires identical arguments there). |
| `FLM1057` | error | `@as on the spread of "<Name>" requires a name: @as(name: "japanese"), a string literal that is a valid GraphQL name.` Also `@as on the spread of "<Name>" names a reference, but the spread is unmasked (@mask_disable), so it has none; remove one of the two directives.`, `@as on the spread of "<Name>" names a reference, but "<Type>" has no key fields, so the spread has none.`, `@as is not supported on a list operation spread ("...<List>_insert"); the spread selects no fields and hands out no reference.`, `@as(name: "<alias>") collides with the field "<alias>" in the same selection.` and `@as(name: "<alias>") collides with another @as(name: "<alias>") in the same selection.` | An aliased spread without a usable name, on an unmasked spread, on an embedded parent, on a list-operation spread, or whose name is already a field or another alias of the selection. |
| `FLM1058` | error | `@<include\|skip>(if: $<var>) on the spread of "<Name>" inside fragment "<Owner>" reads "$<var>", which "<Owner>" does not declare; a reference carries only its fragment's own variables, so the condition could not be evaluated when "<Owner>" is read.` (or `… on an inline fragment around the spread of "<Name>" …`) Hint: `declare it as a variable of "<Owner>" (fragment <Owner>($<var>: Boolean!) on …) and pass it with ...<Owner>(<var>: $<var>), or move the condition to the spread of "<Owner>"`. | A masked spread inside a fragment whose `@include`/`@skip`, or the condition of an inline fragment around it, reads a variable the fragment does not declare. An unmasked (`@mask_disable`) spread is exempt. Stricter than the fragment-arguments RFC, which allows an operation variable there. **New in this release and breaking:** such a condition on an operation variable compiled before. |
| `FLM1059` | error | `Variable "$<var>" of fragment "<Name>" is also a variable of its pagination companion "<Name>_Pagination_Query" (the owner's key or a page argument), so a page request could not tell the two apart; rename it.` | A paginated fragment variable named like the owner's key field or a page variable (`first`, `after`, `last`, `before`, `limit`, `offset`). The companion is not generated. |
| `FLM1060` | error | `Variable "$<var>" is declared by fragment "<Name>" but never used in it; a fragment variable is scoped to its fragment, so use it there or remove it.` | A fragment variable no field, directive or spread argument of the fragment's own selection reads (named spreads are not followed), as the fragment-arguments RFC requires. |
| `FLM1061` | error | `Directive "@arguments" was replaced by the fragment-arguments syntax; declare the variables on the fragment: fragment Name($locale: String! = "en") on Type.` and `Directive "@with" was replaced by the fragment-arguments syntax; pass the arguments on the spread: ...Name(locale: "ja").` | A document that uses `@arguments` or `@with`, the directives an earlier design declared and bound fragment arguments with. |
| `FLM2001` | error (thrown `ConfigError`, or a diagnostic from discovery) | Config messages, for example `"<option>" must be one of <set>.`, `No schema source: set one of "schemaPath", "schema" or "url" in flamme.config.ts.`, `"runtimeDir" (<dir>) is inside "include"; move it outside the sources or fix the include globs.` Also `Cannot read directory "<dir>": <message>`. | An invalid config option, no schema source, `runtimeDir` inside `include`, or an unreadable directory during discovery. |
| `FLM2002` | error (thrown `SchemaError`, or a diagnostic) | Schema messages, for example `Cannot read schema file "<path>": <message>`, `Cannot parse "<file>" as JSON: <message>`, `Introspection payload from "<file>" has no __schema field.`, `Cannot introspect "<url>": HTTP <status>.`, `No schema source configured.` Also `Invalid schema: <message>`. Also ``flamme: the Rust compiler is not available (<reason>). Run `pnpm build:native` (or `moon run core:native`) to build it.`` when the native module is not built. | The schema cannot be loaded, parsed or indexed, or `graphql.validate` throws on an invalid schema, or the native module is not built. |
| `FLM2003` | error (thrown `EmitError`, or a diagnostic) | `cannot write <file>: <message>`, or the thrown message. | The generated tree cannot be written. |
| `FLM2004` | error (thrown `ConfigError`) | `"<file>" exports a Promise; export the config object itself (an async config is not awaited, so every option would silently fall back to its default).`, `"<file>" has no default export.`, `Cannot load "<file>": <message>`, `No flamme.config.ts or graphql.config.ts found in "<root>".` | The config module is missing or malformed, or the Vite plugin cannot load a config. |
| `FLM2005` | error | `Compiler plugin "<name>" failed in <hook>: <message>` Hint: `fix or remove the plugin in flamme.config.ts; a plugin that throws fails the run`. Also `Compiler plugin "<name>" defines <hook>, which the Rust compiler cannot run: the IR lives in Rust and is not handed back to a hook that would change it` (hint: `remove the hook, or report the finding without changing the documents`) when a plugin declares `transformDocument`, `validate` or `afterExtract`. | A compiler plugin hook throws, or its returned promise rejects. A plugin that declares `transformDocument`, `validate` or `afterExtract` fails the run before it compiles, because the IR is built inside Rust and is not handed back to a hook that would change it. The run writes nothing, so the previous tree stays intact. The location is `flamme.config.ts:1:1`. |
| `FLM2009` | warning | `The project resolves graphql <version>, whose print() and visit() drop fragment arguments (...F(arg: value)) from the documents compiler plugins receive.` Hint: `use graphql 17 in a plugin that prints or walks documents`. | A compiler plugin is configured, a document declares or passes fragment arguments, and the `graphql` package the project directory resolves is older than 17. The location is `flamme.config.ts:1:1`. |

## Route-table findings (`FLM3001`-`FLM3010`, `FLM3016`, `FLM3017`)

`@flamme/router`'s planner (`planRoutes`) reports a finding about the route tree through
`flammeRoutesPlugin({ onError })`. The tree is still written, and the record a finding names is left
out rather than half-built. Each message names the project-relative file (or directory) it concerns.

| Mode | What the run does |
| --- | --- |
| `'report'` (the default) | Reports every finding as a **warning** diagnostic; the run exits `0`. |
| `'fail'` | Reports them as errors, so the run stops before anything is written and exits `1`. |
| `'ignore'` | Reports nothing and writes the table. |

The Vite plugin's own route pass plans the same tree and logs each finding a registered plugin did not
report, so a project that never registers the plugin still sees them as warnings.

| Code | Message (template) | Raised when |
| --- | --- | --- |
| `FLM3001` | `"<file>" has no index page, so it is not a route record of its own; every root-level page renders it through `meta.layout`. Add an `index.vue` (or a `+page.vue`) to make it the record for `/`, or move the layout to the directory it wraps.` or `"<file>" plans the same route name "<name>" as "<winner>"; "<winner>" wins. Delete one of them, or give this one a route of its own.` | A pathless root layout that owns no page, has a sibling page file, and has no page in its subtree that can serve `/`; or two files planning one route name. |
| `FLM3002` | `"<source>" declares "<document>" but the compiler emitted no such artifact; the route will have no loader for it.` | A route loader whose document produced no artifact (checked only when the run knows the artifact list). |
| `FLM3003` | `"<file>" reads $<variable> (<type>) but the route "<path>" declares no "<variable>" param and the document has no default; add a param, give the variable a default, or map it in `routing.params`.` | A required variable no enclosing route param provides. |
| `FLM3004` | `"<file>" declares <n> query documents (<names>); using "<name>" from the <surface> surface.` | More than one query document among one record's loader candidates (the `.vue` file's own documents plus its colocated `+page.gql`/`+page.ts`). |
| `FLM3007` | `"<file>" is a named document, which this version no longer supports; a page declares one document, and a second selection is a fragment. Move it to "<dir>/+page.gql" if it is the page's own document, or declare a fragment beside the component that reads it and call `useFragment`; a component-owned query is a standalone document read with `useQuery(Document, variables)`.` For a retired **layout** document: `"<file>" is a named layout document, … a layout declares one document. Move the query into "<dir>/+layout.gql" if the layout needs it, or declare a fragment in the component that renders the data.` | The retired `+page.<handle>.gql` / `+layout.<handle>.gql` spelling. It never becomes a loader: the page's own document, a fragment a component reads, or a component-owned query replaces it. |
| `FLM3010` | `"<dir>/404.vue" (or "<dir>/[...notFound].vue") sits in a directory no route record covers; add "<dir>/index.vue" (or "<dir>/+page.vue") or "<dir>/+layout.vue" so the catch-all has a record to nest under, or move it into the directory of the route it belongs to. The catch-all plans no record, because a top-level one would match the whole app rather than this subtree.` | A catch-all file whose directory declares no page, index page or layout, so no record covers the URL it catches. |
| `FLM3016` | `"<file>" is a <role> document by convention, but the project's "routing.documentExtensions" is <extensions>, so "<extension>" is not accepted and the file is ignored. Add "<extension>" to the list, or rename the file to "<accepted>"`. | A file the convention names as a page or layout document (`+page.graphql` beside `+page.gql`) whose extension is not in `routing.documentExtensions`. The file plans no loader. |
| `FLM3017` | `"<document>" is the document of the page "<page>", but only a .vue page can export a generated loader, so the page has none and usePageQuery() fails there (FLM4010). Make the page a .vue component, or read the document with useQuery in the page.` | A Nuxt page that is a `.tsx`/`.ts`/`.jsx`/`.js` file has a document beside it (`routing.convention: 'nuxt'`). The generator adds a page's loader to its `<script>` block, which only a single-file component has, so the page plans no loader. See [Nuxt](/nuxt). |

## Route composition findings (`FLM3011`-`FLM3015`)

`@flamme/router`'s composer (`planComposition`) reports these through the same plugin, once per route
record whose chain of documents it merged. Every one is a **warning**: each participant is valid on
its own, and a project that compiled before composition must keep compiling. Most fall the record back
to one request per document; the two `FLM3014` meanings and the `FLM3013` variable default do not, and
their messages say so.

| Code | Message (template) | Raised when |
| --- | --- | --- |
| `FLM3011` | `The route "<record>" composes "<a>" and "<b>", which declare $<name> as <T1> and <T2>; the route keeps one request per document (FLM3011). Rename one variable or give the two documents the same type.` | The same variable name is declared with two printed types across participants. Falls back. |
| `FLM3012` | `The route "<record>" composes "<a>" and "<b>", which both use the @<directive> label "<label>"; the route keeps one request per document (FLM3012). Rename one label, or drop the explicit label so the compiler derives one.` Related entry: the other declaration site. | Two participants declare the same explicit `@defer`/`@stream` label. Falls back. |
| `FLM3013` | `The route "<record>" composes "<a>" and "<b>", which both select the response key "<key>" for different fields or arguments ("<left>" and "<right>"); the route keeps one request per document (FLM3013). Alias one of the two selections.` Related entry: the other declaration site. Also `… which give $<name> the different defaults <d1> and <d2>; the route keeps the first declaration (FLM3013). Give the two documents one default.` | A response-key conflict (different field or arguments under one key), which falls back, or two conflicting defaults on one variable, which keeps the first default and still composes. Two occurrences of one key with different `@include`/`@skip` conditions are **not** a conflict: both print. |
| `FLM3014` | `The route "<record>" composes "<doc>", whose @cache policy is <policy>; a component-level read of it after the navigation issues its own request (FLM3014). Change the document to CacheOrNetwork, or read it through the route loader.` Also `… which declare different @dedupe values; the composed request carries none and uses the runtime default (FLM3014). Match the two directives, or drop one.` | A participant's effective policy is `NetworkOnly`/`CacheAndNetwork`, or two participants declare different `@dedupe` values. The composition runs in both cases; the `@dedupe` conflict drops the directive. |
| `FLM3015` | `The route "<record>" composes "<a>" and "<b>", which each paginate a field; a document paginates one field, so the route keeps one request per document (FLM3015). Keep one @paginate in the chain, or move the other selection into a fragment.` Related entry: the other `@paginate` field. | Two participants paginate a field. Falls back. |

## Runtime error classes (`FLM3xxx`, `FLM4xxx`)

Every class extends `FlammeRuntimeError`, sets its own `name`, and carries its code as a literal
`readonly code` field. Constructors take the message first, then the code-specific fields, then a shared
`{ hint?: string; cause?: unknown }` options object. `hint` is absent rather than `undefined` when there
is none, and `cause` is passed to `Error`.

| Code | Class | Extra fields | Behaviour |
| --- | --- | --- | --- |
| `FLM3001` | `NetworkError` | `cause?: unknown` | The transport rejected before a response existed. Rejects the send. |
| `FLM3002` | `HttpError` | `status: number`, `body: string` | A non-2xx HTTP response. |
| `FLM3003` | `GraphQLHttpError` | `status: number`, `body: string` | A 2xx response whose body is not JSON, or an `errors`-only body with no `data` key. Raised by the transport and by every multipart path. |
| `FLM3004` | `SubscriptionTransportError` | none | The subscription transport errored or closed before `complete`. Both shipped transports report the failure this code wraps: `createWebSocketTransport` and `createSseTransport`. The same code is also a Vue development warning when a client has no subscribe transport. |
| `FLM4001` | `MissingRecordError` | `type: string` | A payload had no value for any configured key field. Development only; the cache falls back to an inline and key-less storage path. |
| `FLM4002` | `MissingFragmentSpreadError` | `fragment: string`, `parent: RecordId` | `useFragment` was handed a parent whose ` $fragments` marker lacks the fragment. Warned once per fragment name, data is `null`. |
| `FLM4003` | `UnknownListError` | `list: string` | `cache.list("<name>")` for a name no `@list(name:)` registered. A list operation on an unknown name warns instead. |
| `FLM4004` | `UnknownPaginationError` | `artifact: string` | A page method on an artifact with no `refetch` spec, thrown by the handle's `loadNextPage`/`loadPreviousPage` through `cursorHandlers`. `client.fetchNextPage` warns (`FLM4004`) and returns without a request. |
| `FLM4005` | `SnapshotVersionMismatchError` | `found: number`, `expected = 2` | `hydrate` saw an unknown snapshot version or a different compiler major. It throws, so a caller that passes `hydrate` to `createFlamme` sees the rejection rather than a silently ignored snapshot. |
| `FLM4006` | `ClientDisposedError` | none | Any store or client call after `client.dispose()`. Throws in every build. |
| `FLM4007` | `MaskedFieldReadError` | `field: string`, `recordId: RecordId` | A read of a field that masking excluded. Declared, not thrown anywhere in the runtime on this branch; a masked read omits the field. |
| `FLM4008` | `FrozenSnapshotError` | `recordId: RecordId` | A write into a frozen snapshot. Declared, not thrown anywhere in the runtime on this branch. |
| `FLM4022` | `SnapshotScopeMismatchError` | `found: string \| null`, `expected: string` | `hydrate` saw a snapshot whose compatibility `scope` differs from the cache's scope (for example after a key-config or schema change). Leaves the cache untouched. |
| `FLM4023` | `SnapshotLimitExceededError` | `limit: SnapshotLimitKey`, `actual: number`, `max: number` | `hydrate` rejected a snapshot that exceeded one of `DEFAULT_SNAPSHOT_LIMITS` or a custom `hydrate({ limits })` bound. Leaves the cache untouched. |

### Wiring errors thrown as plain `Error`s (`FLM4009`-`FLM4021`)

A misconfiguration around a composable is reported as a plain `Error` whose message carries the code.
It is thrown **synchronously**, not through the tagged-error taxonomy, because the mistake is in the
app's wiring rather than in a request. None of them is a member of the tagged `FlammeError` union, so
no `Effect` program has to handle one.

| Code | Thrown by | When |
| --- | --- | --- |
| `FLM4009` | `useRouteLoaders()` (`@flamme/router`) | No loaders map was provided: `app.provide(routeLoadersKey(), loaders)` did not run before the mount. |
| `FLM4010` | `usePageQuery()` (`@flamme/router`) | The deepest matched page record carries no loader, or the route matches no page record. A record whose own loader is missing falls back to an ancestor page record before it reports. A **carrier** page (a page record with no document of its own, whose composed chain is its ancestors') reports here too rather than reading the composed artifact: a page reads its own document, and it has none. |
| `FLM4011` | `createFlammeRouter()` (`@flamme/router/auto`) | The `$flamme/auto-routes` shim could not be resolved, threw while it evaluated, or loaded without a route table. Pass `routes` explicitly outside a generated build. A project with no `src/pages` is exempt when it passes `handwritten` records **and the shim is missing**: they compose onto an empty base instead of reporting `FLM4011`. A shim that exists and throws is always reported, with the original error as the cause. |
| `FLM4012` | `defineFlammeRoutes()` (`@flamme/router/auto`) | A generated record names a `parent` no record declares: the generated tree is stale or hand-edited. |
| `FLM4013` | `useFlammeAtoms()` (`@flamme/effect/vue`) | No atom client was provided: `app.use(flammeAtomsPlugin(atoms))` did not run before the mount. |
| `FLM4014` | the getter `usePageAtom()` returns, from `pageSourceOf` (`@flamme/effect/vue`) | The route is a page but carries no loader, or there is no page record for the route. |
| `FLM4015` | `usePageQuery({ document })` (`@flamme/router`) | The retired `document` option: a record reads its own document. The message names the fragment that replaces a second selection, or the standalone document a component owns. |
| `FLM4016` | `composeFlammeRoutes()` (`@flamme/router/auto`) | A hand-written route names a `parent` that neither the generated table nor the hand-written records declare. |
| `FLM4017` | `composeFlammeRoutes()` (`@flamme/router/auto`) | A record declares a `path` another record owns in the composed table, which would make one of the two unreachable: a hand-written record reusing one, or a replacement that moves onto a generated record's path. Ownership is read off the composed table, so the path a replacement moved away from is free. |
| `FLM4018` | `composeFlammeRoutes()` (`@flamme/router/auto`) | Two hand-written routes share one `name`, which is what a record's `parent` points at. |
| `FLM4019` | `defineFlammeRoutes()` (`@flamme/router/auto`) | A `parent` chain closes on itself (a self-parent, or two or more records in a cycle). The message names the cycle (`"A" -> "B" -> "A"`). No record in the cycle is a root, so the nesting pass would install none of them. |
| `FLM4020` | `composeFlammeRoutes()` (`@flamme/router/auto`) | A replacement declares a different `path` from the generated record it replaces, and generated records still nest under that name. The message names the record, both paths and every such child: the children's URLs were planned against the generated path, and a pathless child renders at its parent's URL and moves with it. |
| `FLM4021` | a page loader exported from a page component (`@flamme/router`) | The loader ran outside any injection context, so there is no app whose client it could read. vue-router runs loaders inside `app.runWithContext()`; a loader called by hand needs the same (`app.runWithContext(() => ...)`). See [Nuxt](/nuxt). |

The FLM4015 message is the one a migrating caller sees:

```text
usePageQuery({ document: "types" }) was removed (FLM4015): a record reads its own document. If
+page.types.gql selects data a component renders, declare a fragment beside that component and read
it with `useFragment`; if the component owns the query, move it to a standalone document and read it
with `useQuery(Document, variables)`.
```

## Compiler error classes

| Class | Thrown by | Fields |
| --- | --- | --- |
| `CompileError` | `compileProject`, and the Vite codegen path and the CLI, when an error diagnostic exists | `diagnostics: readonly Diagnostic[]`, sorted; `message` is `formatDiagnostics(diagnostics)`. |
| `ConfigError` | Config loading and resolution | `code: 'FLM2001' \| 'FLM2002' \| 'FLM2004' \| 'FLM2005'`; nothing throws it with `FLM2002`. |
| `SchemaError` | Schema loading, parsing and indexing | `code = 'FLM2002'`. |
| `EmitError` | Writing the generated tree | `code = 'FLM2003'`. |

The CLI maps these to exit codes and prints diagnostics to stderr (or stdout for `check`).
`FLM2004` doubles as `VizeSeamError` from `@flamme/vite`, which has two throw sites, both about the
Vize compiled-module rewrite: `@vizejs/native` could not be loaded while `sfc: 'vize'` was requested, and
a `graphql()` document survived the rewrite in a module Vize compiled. The second is the fail-loudly
seam: a surviving tag would otherwise reach the browser as the runtime's `graphql() must be compiled
away` throw and an empty `#app`.
