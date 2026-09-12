# Limitations

This page lists what v1 does not do. Every item is either a declared design gap or something found in the
code that is declared but not wired. Each states what happens today and what it would take. The
"Landed" table is the exception: it records surfaces that were once gaps and are now implemented, so
no row on this page is stale.

## Declared v1 limitations

| Limitation | Behavior in v1 | Why, and what it would take |
| --- | --- | --- |
| Fragment-level pagination | `@paginate` inside a fragment definition is rejected at compile time with `FLM1008`, and the message names the companion document it would generate, `<FragmentName>_Pagination_Query`. Query-level pagination works and is what the Pokedex uses. | A paginated fragment needs a generated companion query artifact, a per-slot subscription and a page store composable. The naming is reserved now so enabling it later changes no generated path or type name. |
| Editor language-service plugin | Not shipped. `vue-tsc` and `vize check` are the type authorities. | `vue-tsc` ignores `compilerOptions.plugins`, so an editor-only mechanism would be invisible to CI. |
| `<gql>` blocks and typed access | The block compiles and runs. Typed access needs an explicit import of the document name from `$flamme`; a project that never imports it gets a warning (`FLM1018`). | `vue-tsc` and Canon generate virtual documents only for template, script and style blocks, and a file-scoped ambient declaration cannot be faked. |
| `@defer` and `@stream` | Not supported. A document using either is `FLM1007`. | Incremental delivery changes the result type and the SSR payload contract, and the mask reference would have to be allowed to exist while its fields are still absent. |
| Persisted-query manifest | Not emitted. Every artifact carries `hash` and `manifest.json` lists hashes. | A persisted-query manifest needs a server-side contract. The enabling identifier is already in place. |
| Reserved directives | The set in [directives.md](directives.md) is rejected with `FLM1008`. | Each one changes what is fetched or written. Silently ignoring one would under-fetch. |
| Second cache backend | None. `InMemoryStorage` only. | The storage interface is internal, so a backend can be added without touching the cache facade. |
| Devtools | No Vue DevTools panel. | The data a panel needs (record, fragment key, subscribers) already exists in the subscription registry. |

## Landed (rows replaced, not carried)

Three rows used to sit here claiming a placeholder router, a placeholder app shell and unwired Pokedex
codegen. All three are implemented, and a stale row on this page is worse than a missing one, so they
are replaced by what the code now does:

| Area | State | What exists |
| --- | --- | --- |
| `@flamme/router` | Implemented, 44 tests. | `queryLoader`, `prefetch`, `QueryLoaderError`, `reroute` and a re-exported `DataLoaderPlugin`; `vue-router@5.3.1` is a dependency and every `vue-router/experimental` import is isolated in `src/loader.ts`. `apps/pokedex` wires it through the route's `meta.loaders`. See [router.md](router.md). |
| `apps/pokedex` UI | Implemented, 110 tests. | The full app: `flamme.config.ts`, `src/client.ts`, `src/documents/Favorites.gql`, 18 components under `src/components/`, and a route carrying the `Info` loader. The seven acceptance behaviours in `spec/spec.md` §14.1 are exercised by `test/integration.test.ts`. See [tutorial-pokedex.md](tutorial-pokedex.md). |
| Pokedex codegen wiring | Implemented. | `apps/pokedex/package.json` has a `codegen` script (`flamme generate`) and `moon.yml` a `codegen` task whose output is `.flamme/**`; `test`, `typecheck` and `build` all depend on it. `.flamme/` is generated and gitignored. |

## Declared but not wired

These are surfaces the code declares but does not use (for `MutationOptions.stream`, the declaration is
in the spec rather than the code). They are safe to rely on only after they are wired.

| Surface | State |
| --- | --- |
| Fragment arguments | Standard GraphQL does not allow arguments on a spread, and `@arguments`/`@with` are reserved (`FLM1008`). `FragmentSpec.arguments` exists but the compiler always writes `{}`. `cloneFragmentName(name, args)` and `canonicalJson(value)` are exported from `@flamme/core` for a future clone-naming scheme, but no compiler path calls them. |
| `@append` | Has no distinct compile-time branch. The list operation's position falls back to `defaultListPosition` (`'last'` by default), which `@prepend` overrides. Setting `defaultListPosition: 'first'` makes `@append` behave like `@prepend`. |
| `config.defaultListTarget` | The option exists and is read, but `@listTarget` is a reserved directive, so the target is always the configured value (`'single'` by default). |
| `Artifact.operations` | Declared as `readonly ListOperation[]`, never written by the emitter. Only `FieldSpec.operations` (from a mutation payload's list pseudo-fragments) is produced. |
| `Artifact.optimisticKeys` | Declared, no writer in the compiler. |
| `Artifact.stripVariables` | Always emitted as `[]`. |
| `InputObject.runtimeScalars` | Always emitted as `{}`. |
| `FieldSpec.required`, `FieldSpec.abstractHasRequired`, `FieldSpec.optimisticKey`, `ListSpec.includeListID` | Declared and documented as reserved for `@required`, `@optimisticKey` and `@includeListID`, all of which are `FLM1008`. They are never `true` in v1. |
| `MaskedFieldReadError` (`FLM4007`) | Exported with the JSDoc "throws in DEV; returns `undefined` in production", but thrown nowhere in `packages/runtime/src`. A masked read omits the field, so the parent sees `undefined` at runtime and a type error at compile time. |
| `FrozenSnapshotError` (`FLM4008`) | Exported with the JSDoc "throws in every build", but thrown nowhere in `packages/runtime/src`. The code itself is not dormant: `@flamme/vue` reuses `FLM4008` for the server-side "one client per SSR request" warning (`client.ts`). |
| `MutationOptions.stream` | `spec/spec.md` §5.1 declares `readonly stream?: boolean` ("streamed into the layer when the response arrives with `hasNext`"), but the runtime's `MutationOptions` (`client.ts`) has no such field and nothing reads one, so a caller cannot pass it. Either the field is implemented or §5.1 drops it. |
| `CacheMessage` `kind: 'refetch'` | Consumed by the query plugin, which re-sends with `NetworkOnly`, but emitted by nothing in the runtime. |
| `AnalyzerReason` `'vize-not-installed'` | Declared in the Vite analyzer, never returned by any branch. The reachable reasons are `forced-vize`, `forced-vue-compiler`, `vize-installed`, `vize-not-in-plugin-list` and `vize-load-failed`. |
| `ConfigError` code `'FLM2002'` | Part of the class's code union, but no `ConfigError` is thrown with it. Schema failures throw `SchemaError`. |

## Behavioral gaps

| Gap | Detail |
| --- | --- |
| Incremental extraction is not forwarded | `ExtractOptions.files` filters discovery when `extractProject` is called directly, but `generate` and `compileProject` call it without `files`, and the Vite HMR `regenerate` ignores its own `files` argument. Every run compiles the whole project. This is deliberate: the barrel, manifest and index describe every document, so compiling a batch alone would rewrite them from that batch. The practical effect is that `GenerateOptions.files` has no effect through the public drivers. |
| Only `.gql` gets an ambient declaration | `ambient.d.ts` declares `declare module '*/<Name>.gql'` for non-fragment documents. Importing a `.graphql` file has no ambient declaration. |
| `GraphQL<...>` is not a document surface | A `GraphQL<...>` type reference with type arguments in a script block is `FLM1022`. A bare `GraphQL` reference is ignored. Use a `.gql` file, a `graphql()` template or a `<gql>` block. |
| CLI command set | Only `generate`, `check` and `init`. `commands/report.ts` and `commands/project.ts` are internal helper modules, not commands. |
| Deep imports are unsupported | `@flamme/core` declares `.` and `./sfc`; the other five packages declare only `.`. Helpers that are exported from a module but not re-exported from `index.ts` are not reachable through a supported import. |
| Registry availability | `@flamme/cli` is `"private": true` with no publish configuration, so `npx flamme` only works with the package installed or linked in the workspace. |
| Compiler plugin `validate` runs per IR document | The `CompilerPlugin.validate` hook is invoked once per compiled document and only when no earlier error diagnostic exists, so a plugin cannot see a project that already failed extraction or validation. |

## Pokedex fixture divergences

- The fixture dataset has 151 species and 38 moves. The source Houdini example described 151 species and
  165 moves. The fixture generator is an independent reimplementation with its own fixed seed, so the
  move set differs by design.
- The React example's `types: { SpeciesMove: { keys: ['name'] } }` is a verified no-op in this codebase:
  `SpeciesMove` has no `name` field and no document selects one. Correct move paging rests on the page
  cache, not on that entry.
- The fixture resolver throws `GraphQLError("No Pokémon found with id <n>")` for an out-of-range id. There
  is no configurable error-injection hook for transport or HTTP failures.

## Related pages

- [errors.md](errors.md) for the codes and classes named here.
- [router.md](router.md) for the adapter's API and its install order.
- [tutorial-pokedex.md](tutorial-pokedex.md) for the app these behaviours are verified against.
