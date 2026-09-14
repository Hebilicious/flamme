# gql.tada type parity: evidence and gaps

Research note for Flamme (`/home/heb/GitHub/houdini-vue`). No repository code was changed.

**Date checked:** 2026-09-14 (UTC).

**Versions inspected** (npm `latest` dist-tags plus the exact release tags/sources):

| Package | Version | How read |
| --- | --- | --- |
| `gql.tada` | 1.11.3 | npm `latest`; tag `gql.tada@1.11.3`; the published tarball `dist/*.d.ts` and the tag's `src/` |
| `@gql.tada/cli-utils` | 1.9.3 | npm tarball (`dist/chunks/*`) plus the 1.11.3 tag's `packages/cli-utils/src/` |
| `@gql.tada/internal` | 1.2.2 | npm `latest` metadata plus the tag's `packages/internal/src/` |
| `@0no-co/graphqlsp` | 1.17.5 | npm tarball `dist/chunks/api-chunk.js` plus the `main` source at `7a939c4`. `gql.tada` 1.11.3 depends on `^1.17.3` |
| `@graphql-codegen/cli` | 7.4.1 | npm tarball `cjs/*` |
| `@graphql-codegen/client-preset` | 6.2.0 | npm tarball `cjs/*` |
| `@graphql-codegen/typescript-operations` | 6.1.6 | npm tarball `cjs/*` |
| `@graphql-codegen/typed-document-node` | 7.1.0 | npm tarball `cjs/*` |
| `graphql-language-service-cli` (bin `graphql-lsp`) | 3.5.0 | npm tarball `dist/*` plus the graphiql monorepo source |
| `graphql-language-service` | 5.7.0 | npm tarball; pulled in transitively by the CLI. Its own `graphql` bin is a deprecation stub |
| `graphql-language-service-server` | 2.15.0 | the graphiql monorepo source; no `bin` |
| `clipanion` | 4.0.0-rc.4 | npm tarball `lib/advanced/Cli.js` (exit-code behaviour of the gql.tada CLI) |
| `graphql` (test projects) | 16.14.2 | the peer version resolved when installing gql.tada 1.11.3 and the codegen CLI; npm `latest` is 17.0.2 |
| Flamme | workspace revision of 2026-09-14 | `packages/core/src/emit.ts`, `packages/core/src/diagnostics.ts`, `packages/core/src/validate.ts`, `packages/runtime/src/artifact.ts`, `packages/cli/src/*`, `docs/*.md` |

Corrections to the terms of the brief, established from source:

- **`Incremental` is not a gql.tada export at any subpath in 1.11.3.** A grep of the published tarball's `dist/` for `Incremental` returns nothing. The name belongs to `@graphql-codegen/typescript-operations`: `getIncrementalUtilityType()` emits `export type Incremental<T> = T | { [P in keyof T]?: P extends ' $fragmentName' | '__typename' ? T[P] : never };` ([visitor.js](https://github.com/dotansimha/graphql-code-generator/blob/master/packages/plugins/typescript/operations/src/visitor.ts)). Flamme has its own `Incremental<T>` at `packages/runtime/src/artifact.ts:235`, exported from `@flamme/runtime`.
- **There is no `packages/core/src/errors.ts`.** Flamme's compile diagnostics are declared in `packages/core/src/diagnostics.ts` and raised from `extract.ts`, `validate.ts`, `schema.ts`, `generate.ts`, `persisted.ts` and `page-module.ts`. `packages/cli/src/errors.ts` is the CLI's own error module.
- **There is no diagnostic `52002`.** It was `MISSING_OPERATION_NAME_CODE` (`'Operation should contain a name.'`, severity warning) and was removed in `@0no-co/graphqlsp` 1.13.0 ([commit 6d9ce44](https://github.com/0no-Co/GraphQLSP/commit/6d9ce44d46dc6adbaf387ad5c96e4125570c3a94), "Remove missing operation name (#362)"). `ALL_DIAGNOSTICS` in the plugin source is `[52001, 52004, 52003, 52005, 52006, 52007, 52008, 52009, 520100, 520101, 520102, 520103]`.

---

## 1. Q1: gql.tada's type-level surface for a document

The complete public surface of `gql.tada` 1.11.3 is 20 symbols, readable from the published entry point ([dist/gql-tada.d.ts](https://unpkg.com/gql.tada@1.11.3/dist/gql-tada.d.ts), source [src/index.ts](https://raw.githubusercontent.com/0no-co/gql.tada/refs/tags/gql.tada@1.11.3/src/index.ts)):

```ts
// values
export { parse, graphql, readFragment, maskFragments, unsafe_readResult, initGraphQLTada } from './api';

// types
export type {
  setupCache, setupSchema, parseDocument, AbstractSetupSchema, AbstractSetupCache,
  GraphQLTadaAPI, TadaDocumentNode, TadaPersistedDocumentNode,
  ResultOf, VariablesOf, FragmentOf,
} from './api';
export type { DocumentDecoration } from './utils';
export type { $tada } from './namespace';   // required for isolatedModules
export type { mapType as __mapType } from './introspection';
```

Subpaths and their exports:

| Subpath | Exports |
| --- | --- |
| `gql.tada` | the 20 symbols above |
| `gql.tada/testing` | `maskFragments`, `readResult`, `unsafe_readResult` ([dist/gql-tada-testing.d.ts](https://unpkg.com/gql.tada@1.11.3/dist/gql-tada-testing.d.ts)) |
| `gql.tada/ts-plugin` | `export { default } from '@0no-co/graphqlsp'` |
| `gql.tada/internal` | `export * from '@gql.tada/internal'` |
| `gql.tada/cli` | `import '@gql.tada/internal'; import '@0no-co/graphqlsp';` (the CLI entry) |

Exact signatures, copied from `src/api.ts` and `src/parser.ts` at tag `gql.tada@1.11.3`:

```ts
// api.ts:427-432
interface TadaDocumentNode<
  Result = { [key: string]: any },
  Variables = { [key: string]: any },
  Decoration = void,
> extends DocumentNode,
    DocumentDecoration<Result, Variables>,
    DefinitionDecoration<Decoration> {}

// api.ts:445-452
interface TadaPersistedDocumentNode<Result = { [key: string]: any }, Variables = { [key: string]: any }>
  extends DocumentNode, DocumentDecoration<Result, Variables> {
  definitions: readonly DefinitionNode[];
  documentId: string;
}

// api.ts:460
type ResultOf<Document> = Document extends DocumentDecoration<infer Result, any> ? Result : never;

// api.ts:468-469
type VariablesOf<Document> =
  Document extends DocumentDecoration<any, infer Variables> ? Variables : never;

// api.ts:502
type FragmentOf<Document extends FragmentShape> = makeFragmentRef<Document>;
// api.ts:504
type resultOrFragmentOf<Document extends FragmentShape> = FragmentOf<Document> | ResultOf<Document>;

// parser.ts:405-409
export type parseDocument<In extends string> =
  _takeDocumentRec<[], tokenize<In>> extends _match<[...infer Definitions], any>
    ? Definitions extends [] ? never
      : { kind: Kind.DOCUMENT; definitions: Definitions }
    : never;

// utils.ts:45-53
export interface DocumentDecoration<Result = any, Variables = any> {
  __apiType?: (variables: Variables) => Result;
  __ensureTypesOfVariablesAndResultMatching?: (variables: Variables) => Result;
}

// api.ts:93-153 (members of the object initGraphQLTada() returns)
interface GraphQLTadaAPI<Schema extends SchemaLike, Config extends AbstractConfig> {
  readonly __name: Schema['name'];
  <const In extends unknown extends setupCache['__cacheDisabled'] ? keyof setupCache : never,
   const Fragments extends readonly FragmentShape[]>(input: In, fragments?: Fragments): setupCache[In];
  <const In extends string, const Fragments extends readonly FragmentShape[]>(
    input: In, fragments?: Fragments
  ): getDocumentNode<parseDocument<In>, Schema, getFragmentsOfDocuments<Fragments>, Config['isMaskingDisabled']>;
  scalar<const Name extends string, Value>(name: Name, value: /* 5 overloads */): Value;
  persisted<Document extends DocumentNodeLike = never>(
    documentId: string, document?: Document
  ): Document extends DocumentDecoration<infer Result, infer Variables>
    ? TadaPersistedDocumentNode<Result, Variables> : never;
}

// api.ts:39-43
interface AbstractSetupSchema {
  introspection: IntrospectionLikeInput;
  scalars?: ScalarsLike;
  disableMasking?: boolean;
}
interface setupSchema extends AbstractSetupSchema {}          // api.ts:83, declaration-merged
interface AbstractSetupCache { readonly __cacheDisabled: unknown }  // api.ts:87-89
interface setupCache extends AbstractSetupCache {}            // api.ts:91
```

What each one yields, and how it is used:

| Export | Yields | Use |
| --- | --- | --- |
| `graphql(input, fragments?)` | A `TadaDocumentNode<Result, Variables, Decoration>`. Runtime value is a real `DocumentNode`; `Result`/`Variables` ride along as phantom members | Create and compose documents. Spread fragments by passing them in the second argument, which creates the mask |
| `graphql.scalar(name, value)` | The value, type-checked against the schema scalar/enum. `ReturnType<typeof graphql.scalar<'Media'>>` recovers the scalar's TS type | Type a prop or helper that takes one scalar rather than a whole fragment |
| `graphql.persisted(hash, document?)` | A `TadaPersistedDocumentNode<Result, Variables>` with `documentId` | Persisted operations; `definitions` is empty when the document is passed only as a generic |
| `parse(input)` | `parseDocument<In>` (the type-level parse of the literal) | Exposed for completeness; `graphql()` calls it internally |
| `parseDocument<In>` | `{ kind; definitions }`, the tokenized/parsed AST as a type, or `never` | The entry point of type-level document parsing |
| `ResultOf<D>` | The response object type for an operation **or a fragment** | Read a result, or accept a fragment's own fields |
| `VariablesOf<D>` | The variables object type | Type a `variables` argument |
| `FragmentOf<F>` | The **mask** for a masked fragment, or the plain result when unmasked | The type a child component accepts as its prop |
| `TadaDocumentNode` | DocumentNode + `DocumentDecoration<Result, Variables>` + `DefinitionDecoration` | The type GraphQL clients consume |
| `setupSchema` / `setupCache` | Declaration-merge points | Configure the schema and scalars project-wide, or the type cache |
| `initGraphQLTada<Setup>()` | A `graphql` function bound to an explicit schema | Per-file or per-schema configuration instead of a global merge |
| `DocumentDecoration` | `__apiType?: (variables) => Result` | The structural link that makes `ResultOf`/`VariablesOf` work, and the hook `TypedDocumentNode` consumers use |
| `$tada` | The private symbol namespace (`fragmentRefs`, `definition`, `ref`, ...) | Exported only so `isolatedModules` consumers can name it |
| `__mapType` | The introspection type mapper | Internal |
| `readFragment(doc, mask)` | The unmasked result, with arrays/nullability/optionality unwrapped | Unmask in the component that declares the fragment |
| `maskFragments(docs, data)` | A mask | Accept masked data where a mask is expected |
| `unsafe_readResult` / `readResult` | The result cast to the document's result type | Bypass masking in tests |
| `setupCache` | The `__cacheDisabled` knob the `turbo` cache slots into | Type-cache integration |

Fragment specific, from `src/namespace.ts`:

```ts
type makeFragmentRef<Document> =
  Document extends FragmentShape<infer Definition, infer Result>
    ? Definition['masked'] extends false
      ? Result
      : { [$tada.fragmentRefs]: { [Name in Definition['fragment']]: Definition['on'] } }
    : never;
```

So for a fragment document `F`:

- `ResultOf<typeof F>` is the fragment's plain result object (its selected fields), through `FragmentShape<Definition, Result> extends DocumentDecoration<Result>`.
- `FragmentOf<typeof F>` is a **required unique-symbol brand** `{ [$tada.fragmentRefs]: { Name: OnType } }` while masked, and collapses to the same plain object as `ResultOf` when `Definition['masked']` is `false`. That flag is set by `decorateFragmentDef`, which calls `isMaskedRec` over the fragment definition's directives and returns `false` if any directive is named `_unmask`; `disableMasking: true` in the setup also forces it false.
- `readFragment` accepts either shape because it is overloaded over `resultOrFragmentOf<Document> | null | undefined | {}` (api.ts:577-627).

### 1a. Type surface against what generated per-document artifacts can provide

`Incremental<T>` is listed because the brief named it; the gql.tada column says so explicitly.

| gql.tada surface | Kind | Flamme type name (where one exists) | Source |
| --- | --- | --- | --- |
| `graphql()` tag, returns `TadaDocumentNode` | runtime tag + phantom types | `graphql` from `$flamme` (compiled away by the Vite plugin); a `.gql` import resolves to the artifact's default export | `docs/getting-started.md`, `docs/api-reference.md` |
| `TadaDocumentNode<R, V>` | document handle with phantom `R`/`V` | `Artifact<'query'\|'mutation'\|'subscription'\|'fragment', TData, TInput, TKey>` (runtime); generated non-fragment handle `export type <Name> = Artifact<'<kind>', <Name>$result, <Name>$input, never>` | `packages/runtime/src/artifact.ts`; `packages/core/src/emit.ts:474` |
| `ResultOf<D>` | generic accessor | `<Name>$result` per document; generic form `ArtifactData<A> = A extends { readonly __data?: infer D } ? D : never` | `packages/core/src/emit.ts:477`; `packages/runtime/src/artifact.ts:75` |
| `VariablesOf<D>` | generic accessor | `<Name>$input`; generic form `ArtifactInput<A>` | `packages/core/src/emit.ts:478`; `packages/runtime/src/artifact.ts:77` |
| `FragmentOf<F>` (mask) | required brand | `<Name>$key` = `{ readonly " $fragments": { readonly <Name>: FragmentRef } }`; generic form `ArtifactKey<A>` | `packages/core/src/emit.ts:460-464`; `packages/runtime/src/artifact.ts:79` |
| `ResultOf<typeof F>` for a fragment | plain result | `<Name>$data` (the fragment's own view, what the declaring component may read) | `packages/core/src/emit.ts:470` |
| `readFragment(doc, mask)` | runtime unmask | `useFragment(reference, artifact)` in `@flamme/vue`; `client.readFragment(cache, artifact, ref)` | `docs/api-reference.md` |
| `maskFragments(docs, data)` | test helper | None. Flamme's mask is a real cache-backed reference, so no identity helper can honestly stand in | `docs/parity.md` |
| `unsafe_readResult` / `readResult` | test helpers | None | |
| `$tada.fragmentRefs` brand | symbol-keyed brand | `FragmentReference { parent: RecordId; variables: Variables }`, aliased as `FragmentRef` | `packages/runtime/src/artifact.ts` |
| `props.ts` descriptors (no gql.tada analogue) | runtime validator + Vue prop | `is<Name>Key(value): value is <Name>$key` and `<Name>Prop` with `type`/`required`/`validator` | `packages/core/src/props.ts:103-120` |
| `Incremental<T>` | **not gql.tada's** | Flamme's own `export type Incremental<T>` plus per-label `is<Label>Ready(result)` and `has<Label>(value)` predicates | `packages/runtime/src/artifact.ts:235`; `packages/core/src/emit.ts:559-620` |
| `parseDocument<In>` | type-level parse | None. Parsing happens in the compiler (`@flamme/core` extraction and validation), not in the checker | `packages/core/src/extract.ts`, `packages/core/src/validate.ts` |
| `setupSchema` / `AbstractSetupSchema` | schema config | `flamme.config.ts` `FlammeConfig` (`schemaPath`/`schema`/`url`, `scalars`, `types`), resolved by `resolveConfig`; types land in `.flamme/schema.d.ts`, `.flamme/enums.ts`, `.flamme/inputs.ts` | `packages/core/src/config.ts`; `packages/core/src/emit.ts:1498-1556` |
| `initGraphQLTada<Setup>()` | per-file schema binding | None. One schema per project, from `flamme.config.ts` | `docs/concepts.md` |
| `setupCache` | turbo type cache | None. Closest is per-artifact content hashing in `.flamme/manifest.json` plus the CLI's unchanged-file skip | `packages/core/src/emit.ts:1578`; `docs/agents-and-ci.md` |
| `graphql.scalar(name, value)` | scalar accessor | None. Scalar mapping is a config table (`BUILT_IN_SCALARS`, `ScalarConfig`), not a callable | `packages/core/src/config.ts`; `docs/api-reference.md` |
| `graphql.persisted(hash, doc)` | persisted document handle | None. Flamme's model is the `.flamme/persisted.json` manifest plus `--persisted` and Apollo-style APQ at runtime | `docs/agents-and-ci.md`; `docs/persisted-queries.md` |
| `@_unmask` on a fragment definition | masking opt-out | `@mask_disable` on the **spread** (`@mask_enable` to re-enable); conflict is `FLM1014`. There is no definition-level opt-out | `packages/core/src/validate.ts:49-56`; `docs/directives.md` |
| `disableMasking: true` | global masking opt-out | No global flag; per-spread directives only | |
| `@_optional` / `@_required` | nullability overrides | `@required` exists and matches `@_required` (makes a nullable field non-null, `FieldSpec.required`). **`@_optional` has no Flamme equivalent** | `packages/core/src/validate.ts:60`; `docs/directives.md:62,261` |
| `DocumentDecoration` (`__apiType`) | structural link | `Artifact`'s `__data` / `__input` / `__key` members | `packages/runtime/src/artifact.ts:75-79` |
| `__mapType` | introspection mapper | None | |

---

## 2. Q2: gql.tada's numbered language-service diagnostics

All codes live in `@0no-co/graphqlsp`, not in `gql.tada` or `@gql.tada/internal`. `gql.tada/ts-plugin` is literally `export { default } from '@0no-co/graphqlsp'`. The docs site has no page listing them; the authority is the plugin source ([diagnostics.ts](https://github.com/0no-Co/GraphQLSP/blob/main/packages/graphqlsp/src/diagnostics.ts), [checkImports.ts](https://github.com/0no-Co/GraphQLSP/blob/main/packages/graphqlsp/src/checkImports.ts), [fieldUsage.ts](https://github.com/0no-Co/GraphQLSP/blob/main/packages/graphqlsp/src/fieldUsage.ts), [getSchema.ts](https://github.com/0no-Co/GraphQLSP/blob/main/packages/graphqlsp/src/graphql/getSchema.ts)). Messages below are quoted from the shipped bundle of `@0no-co/graphqlsp` 1.17.5 (`dist/chunks/api-chunk.js`).

Severity mapping for the GraphQL-derived codes is one line in the plugin: `code: typeof e.code === 'number' ? e.code : e.severity === 2 ? 52004 : 52001`.

### 2a. Diagnostics against the Flamme code that covers the same condition

| gql.tada / GraphQLSP | Severity | Exact message | Fires when | Flamme equivalent | Notes |
| --- | --- | --- | --- | --- | --- |
| `52001` | error | verbatim `graphql`/`graphql-language-service` validation error, first line only: `diag.message.split('\n')[0]` | Any diagnostic from `specifiedRules` minus `NoUnusedFragmentsRule` and `ExecutableDefinitionsRule`, plus syntax errors | `FLM1007` | Flamme runs the same `specifiedRules` (minus `NoUnusedFragmentsRule` and `KnownFragmentNamesRule`) and reports every error as `FLM1007`, severity `error` ([validate.ts:636-645](https://github.com/heb/houdini-vue/blob/main/packages/core/src/validate.ts)) |
| `52002` | n/a | removed | n/a | n/a | Removed in `@0no-co/graphqlsp` 1.13.0 |
| `52003` | warning | ``Unused co-located fragment definition(s) "${names.join(', ')}" in ${moduleSpecifier}`` | `shouldCheckForColocatedFragments` (default true) and an imported module exports fragments that the file neither spreads nor references | `FLM1002`, partial | `FLM1002` is project-level: `Fragment "<name>" is never spread by an operation`. `52003` is per-file and fires even when the fragment is used elsewhere. Flamme's `flamme refs <Fragment>` covers the reverse question |
| `52004` | warning | verbatim `NoDeprecatedCustomRule` message from `graphql-language-service` | A validation diagnostic with `severity === 2`, which for the plugin means `graphql.validate(schema, doc, [NoDeprecatedCustomRule])` flagged a deprecated field or enum value | **none** | Flamme does not run `NoDeprecatedCustomRule`, and grepping `packages/core/src` for `deprecat` finds nothing. This is an unmapped condition |
| `52005` | warning | ``Field(s) ${names.map((x) => `'${x}'`).join(', ')} are not used.`` and ``Field ${field} is not used.`` | `trackFieldUsage` (default true), a leaf field never read in the file. Mutations and subscriptions skipped; `id`, `_id`, `__typename` and `config.reservedKeys` excluded | **none** | Flamme has no field-usage tracking. `flamme explain <Document>` shows the compiled selection but does not compare it against reads |
| `52006` | **error** | `Failed to load the GraphQL schema: ${err}`, or `Failed to write the typings file to "${loc}": ${err}`, or `The generated typings file "${path}" is not part of the TypeScript project. Check that it is matched by the "include" patterns of your tsconfig.json.`, or `... Update the GraphQLSP plugin's entry in "compilerOptions.plugins" in your tsconfig.json.` | Invalid plugin config, schema load/reload failure, typings write failure, or the written typings file is absent from the program | `FLM2001`, `FLM2002`, `FLM2003`, `FLM2004`, `FLM1017` | Flamme splits the same class of failure across config (`FLM2001`/`FLM2004`), schema (`FLM2002`), emit (`FLM2003`) and "imported document not matched by include" (`FLM1017`). Flamme has no analogue of the "generated typings not in the program" check because the artifacts are ordinary `.flamme/**` files reached through `$flamme` |
| `52007` | warning | `Found GraphQL documents in tagged templates, but GraphQLSP is configured to search for graphql()/gql() calls. ...` and the inverse | Documents found in the mode the plugin is not configured for; only checked when the file has no document in the configured mode | `FLM1011`, partial | Flamme has no mode switch. The closest warning is ``a graphql`…` tag is not bound to an import from '$flamme' and was ignored`` (`FLM1011`, warning, hint `import { graphql } from '$flamme'`) |
| `52008` | **error** | `This document refers to the schema named "${name}", which isn't configured. Configured schemas are: ${names}.` (or `No named schemas are configured in the "schemas" option.`) | Multi-schema mode, document names a schema not in config, checked only after a schema has loaded | **none** | Flamme is single-schema per project |
| `52009` | warning | `GraphQL documents with non-static template interpolation cannot be validated.` | `ts.isTemplateExpression(node) && !isStatic` | `FLM1011` | Flamme's message is ``graphql`…` must be a static string; interpolation is not supported`` |
| `520100` | warning | `Missing generic pointing at the GraphQL document.` / `Provided generic should be a typeQueryNode in the shape of graphql.persisted<typeof document>.` / `Provided argument should be an identifier or invocation of "graphql" in the shape of graphql.persisted(hash, document).` | Malformed `graphql.persisted()` call | **none** | Flamme has no persisted-call surface |
| `520101` | warning | `The call-expression is missing a hash for the persisted argument.` | Persisted call with no first argument | **none** | |
| `520102` | warning | `Can't find reference to "${ref}".` / `Referenced type "${ref}" is not a GraphQL document.` | The persisted call's identifier or type argument cannot be resolved | **none** | |
| `520103` | warning | `The persisted document's hash is outdated` | First argument starts with `sha256:` and the computed hash differs. The constant is spelled `MISSMATCH_HASH_TO_DOCUMENT` in source | `FLM1025`, partial | `FLM1025` is the manifest-level check (`flamme check --persisted` reports a missing or stale `.flamme/persisted.json`, error, exit 1). It never inspects a source-level hash literal |

Flamme codes that have no gql.tada counterpart are the whole `FLM1011`-`FLM1017`, `FLM1019`-`FLM1030` range: masking-conflict (`FLM1014`), cache-key and alias hazards (`FLM1005`, `FLM1015`, `FLM1021`), list and pagination rules (`FLM1009`, `FLM1012`, `FLM1013`, `FLM1016`), page-module surfaces (`FLM1027`-`FLM1030`), `@defer`/`@stream` label uniqueness (`FLM1026`), and persisted manifest drift (`FLM1025`).

---

## 3. Q3: how gql.tada types each construct

### Variables and optionality

`getVariablesType` walks the operation's `variableDefinitions` ([src/variables.ts:84-116](https://raw.githubusercontent.com/0no-co/gql.tada/refs/tags/gql.tada@1.11.3/src/variables.ts)):

```ts
Variable extends { defaultValue: undefined; type: { kind: Kind.NON_NULL_TYPE } }
  ? { [Name in Variable['variable']['name']['value']]: unwrapTypeRefRec<Variable['type'], Introspection, true> }
  : { [Name in ...]?: unwrapTypeRefRec<...> | null }
```

So a `NON_NULL` variable with **no** default is a required property, and everything else (nullable, or non-null **with** a default) is an optional property typed `T | null`. This matches the GraphQL spec: a variable with a default may be omitted. The optionality is a plain `?:`. Under `exactOptionalPropertyTypes: true` the property is `?: T`; gql.tada does not reference that compiler flag anywhere in `src/`, so it is the compiler's ordinary optional-property behaviour rather than a designed distinction.

Input objects use the same rule in `getInputObjectTypeRec`, with `isOneOf` input objects modelled as a union of single-key objects (`getInputObjectTypeOneOfRec`).

### Custom scalars

Built-in defaults live in `src/introspection.ts`: `interface DefaultScalars { readonly ID: string; readonly Boolean: boolean; readonly String: string; readonly Float: number; readonly Int: number }`. (The docs table on the writing-graphql page omits `ID`; the source includes it.)

Configured scalars are merged by `addIntrospectionScalars`:

```ts
type addIntrospectionScalars<Schema, Scalars extends ScalarsLike = DefaultScalars> = {
  ...;
  types: mapIntrospectionScalarTypes<Scalars> & Schema['types'];
};
type mapIntrospectionScalarTypes<Scalars extends ScalarsLike = DefaultScalars> = obj<{
  [P in keyof Scalars | keyof DefaultScalars]: {
    name: P;
    type: P extends keyof Scalars ? Scalars[P] : P extends keyof DefaultScalars ? DefaultScalars[P] : never;
  };
}>;
```

For a scalar that is neither built-in nor declared in `scalars`, the type comes from `Schema['types']`, which the generated `graphql-env.d.ts` emits as the literal `unknown` (`printIntrospectionType` falls through to `return 'unknown'` in [preprocess.ts:81](https://raw.githubusercontent.com/0no-co/gql.tada/refs/tags/gql.tada@1.11.3/packages/internal/src/introspection/preprocess.ts)). So the default for an undeclared custom scalar is **`unknown`**, not `any`. `getScalarType` itself returns `never` for a name absent from the types map. Enums are typed as the union of their `enumValues` unless overridden by `scalars`.

### `@include` / `@skip` optionality

Both make the affected field an optional property (`?`). The single decision point is `isOptional` in `src/selection.ts:73-78`:

```ts
type isOptional<Node> = Node extends { directives: any[] }
  ? Node['directives'][number]['name']['value'] & ('include' | 'skip' | 'defer') extends never
    ? false : true
  : false;
```

For a field, `isOptional extends true` produces `{ [Alias]?: ... }`. For a fragment spread or inline fragment, it moves the whole contributed selection from `fields` into a `rest` union with `{}` (selection.ts:183-200), so the spread's contribution is one branch of a union that includes the empty object. Note `@defer` shares this branch: a deferred selection is typed `?` rather than as a separate incremental result.

### `@defer` / `@stream` incremental results

- `@defer` is recognised only as an optionality trigger, through the same `isOptional` list (`'include' | 'skip' | 'defer'`).
- **`@stream` is not handled at all.** `isOptional` does not list it, so a `@stream` field is typed as if unconditional. Grepping the 1.11.3 `src/` for `stream` finds no type-level handling.
- gql.tada has **no** `Incremental` type and no `Promise`/`AsyncIterable` shape for deferred payloads. Deferred fields are simply optional in the one result type. The `Incremental<T>` machinery people associate with `@defer` in this ecosystem is emitted into the client preset's generated `graphql.ts` by `@graphql-codegen/typescript-operations`; the preset's `fragment-masking.ts` imports it to type `isFragmentReady`. Flamme implements the same shape itself (`packages/runtime/src/artifact.ts:235`) and generates `is<Label>Ready` and `has<Label>` per deferred target (`packages/core/src/emit.ts:559`).

### Fragment references and masking

- Masking is on by default. A spread of a masked fragment contributes, at the parent's type, a reference under `$tada.fragmentRefs` (namespace.ts:82-91) rather than the fragment's fields.
- `@_unmask` **on the fragment definition** turns masking off for that fragment (`isMaskedRec` in namespace.ts:24-34). `disableMasking: true` in `setupSchema`/`initGraphQLTada` does it globally.
- `graphql()` strips `_unmask` from the parsed fragment definition at runtime ([api.ts:333-337](https://raw.githubusercontent.com/0no-co/gql.tada/refs/tags/gql.tada@1.11.3/src/api.ts)), so the directive never reaches a server.
- `FragmentOf<F>` is the mask, with a **required** unique-symbol key, so `{}` and a plain object are not assignable. This is the sharpest contrast with `@graphql-codegen/client-preset`, whose brand is `{ ' $fragmentRefs'?: { [key in TKey]: TType } }` with `?`, which `{}` satisfies.
- `readFragment(doc, mask)` unmaskes; `ResultOf<F>` is the fragment's own result type regardless of masking.

### Unions and interfaces

`getAbstractSelectionRec` (selection.ts:140-155) maps over `Type['possibleTypes']` and builds a mapped type keyed by each possible type name, seeded with `{ __typename?: PossibleType }`. So an abstract-type selection is a discriminated union over `__typename`. Narrowing relies on that discriminant: the source comments call out that the seed "protects against various edge cases where users forget to select `__typename`". Inline fragments and fragment spreads on an abstract type contribute through `getSpreadSubtype`, and a spread whose type condition does not match the current possible type yields a `makeUndefinedFragmentRef` entry rather than the fields.

### Aliases

`getFieldAlias` (selection.ts:80-86) returns `Node['alias']['value']` when an alias is present and `Node['name']['value']` otherwise. The response key, not the field name, becomes the property. Args are resolved through the real field name (`Type['fields'][Node['name']['value']]`), so an alias never changes which schema field is selected.

### Default values

- Field arguments with defaults are a schema concern and do not alter the result type.
- Variable defaults make the variable optional in `VariablesOf` (see above).
- `@_required` (also spelled `required`) on a field or spread makes a nullable field non-null through `getTypeDirective` (selection.ts:66-71), which returns `false` for `required`/`_required`, `true` for `optional`/`_optional`, and `void` otherwise. `@_optional` does the reverse: it makes a schema-non-null field nullable. Flamme has `@required` but no `@optional`.

---

## 4. Q4: editor and CLI story

**In the editor:** the tsconfig `compilerOptions.plugins` entry loads `gql.tada/ts-plugin`, which re-exports `@0no-co/graphqlsp`. It generates and maintains the `graphql-env.d.ts` introspection file, reports the numbered diagnostics above, offers a code action to update a `graphql.persisted()` hash, and supports rename and extract-fragment refactors. `.vue` and `.svelte` support is marked experimental by the CLI's own warning string (`${code('.vue')} and ${code('.svelte')} file support is experimental.`) and is reached through `@gql.tada/vue-support` / the CLI, not the tsconfig plugin.

**The tsc-only path.** Plain `tsc` does **not** run any of the numbered diagnostics. The official CLI reference states it directly:

> However, these diagnostics aren't run when `tsc` or other TypeScript compiler processes are used, since those neither load plugins nor are part of the TypeScript language service API.
> ([website/reference/gql-tada-cli.md](https://raw.githubusercontent.com/0no-co/gql.tada/refs/tags/gql.tada@1.11.3/website/reference/gql-tada-cli.md), rendered at https://gql-tada.0no.co/reference/gql-tada-cli)

What `tsc --noEmit` does with a bad document was measured against an installed `gql.tada@1.11.3` project with a generated `graphql-env.d.ts` and the plugin entry present. `tsc --noEmit` **exited 0** for all three of `graphql('query { nope }')` (unknown field), `graphql('query { hello }')` (missing required argument) and `graphql('query { hello(name: 1) }')` (wrong argument type). The invalid document's inferred result type degrades rather than failing: a `graphql('query { nope }')` result probed as `{ nope: unknown }`. `gql-tada check` reported all three and exited 1.

So the tsc-only path does not check documents at all. It only enforces the inferred types where they are *used*: assigning `{ nope: 'hi' }` to `ResultOf<typeof good>` gives `TS2353`, and treating `ResultOf<typeof bad>` as `string` gives `TS2322`. `tsc` also accepts the `compilerOptions.plugins` array without error, because it ignores it; that entry matters to the gql.tada CLI and the editor plugin, not to `tsc`.

This corrects a reading of api.ts:399-411 in isolation. `getDocumentNode` does return `never` when `getDocumentType` is `never`, but a bad *field* does not make `getDocumentType` `never`; it yields a widened type. And an unused expression statement is not a type error, so nothing is reported unless the value reaches a checked position.

**The replacement for tsc is `gql-tada check`:**

> The `gql-tada check` command exists to run these diagnostics in a standalone command, outside of editing the relevant files and reports these errors to the console.

`check` takes `--tsconfig,-c`, `--fail-on-warn,-w` (default `false`) and `--level,-l` (`info` | `warn` | `error`, default `info`). The `turbo` command is separate: it writes **one typings cache file** (not a cache directory). There is no `.turbo` folder anywhere in the published package. The destination order is `--output` > `tadaTurboLocation` > `<dir of tadaOutputLocation>/../graphql-cache.d.ts` with a printed hint > stdout when piped > error. The file declares `module 'gql.tada' { interface setupCache { ... } }` with one `TadaDocumentNode<Result, Vars>` entry per document plus a `/** @gql.tada/hash sha256:... */` comment, sorted by argument key. It reads the existing cache file so entries whose document and schema hashes still match are reused, and it fingerprints the schema from `tadaOutputLocation`.

`turbo` requires a tsconfig `compilerOptions.plugins` entry named `gql.tada/ts-plugin`, `@0no-co/graphqlsp` or `gql.tada/lsp`; without one it exits 1 with `Could not find a valid GraphQLSP plugin entry in: tsconfig.json`.

### Command inventory (`gql.tada` 1.11.3, bin `gql-tada` and `gql.tada`)

| Command | Options | Purpose |
| --- | --- | --- |
| `init [dir]` | | Locate schema, place `graphql-env.d.ts`, configure `tsconfig.json`, install deps. Marked work in progress |
| `doctor` | | Check installed versions, configuration and schema. Marked work in progress |
| `check` | `--tsconfig,-c`, `--fail-on-warn,-w`, `--level,-l` | Run the plugin diagnostics outside an editor |
| `generate-schema [schema]` | `--tsconfig,-c`, `--output,-o`, `--header` | Introspect a URL, SDL file or introspection JSON into an SDL file |
| `generate-output` | `--disable-preprocessing`, `--tsconfig,-c`, `--output,-o` | Write the `graphql-env.d.ts` typings file |
| `turbo` | `--tsconfig,-c`, `--fail-on-warn,-w`, `--output,-o` | Write the type cache |
| `generate-persisted` | `--disable-normalization`, `--tsconfig,-c`, `--fail-on-warn,-w`, `--output,-o` | Scan `graphql.persisted()` calls into a JSON manifest |
| `scan` (experimental) | `--tsconfig,-c`, `--format,-f json`, `--graph`, `--output,-o`, `--fail-on-warn,-w` | Project-level schema-usage report |

The same functions are exported programmatically from `@gql.tada/cli-utils`: `generateOutput()`, `generatePersisted()`, `generateSchema()`, `generateTurbo()`, plus `scan`. `@gql.tada/cli-utils` itself has no `bin`; the binaries belong to the `gql.tada` package.

Two CLI facts that matter to a script: `generate-output`, `generate-schema`, `generate-persisted` and `turbo` also accept the two-word aliases `generate output`, `generate schema`, `generate persisted` and `generate turbo`. There is no `--version` and no top-level `--help`; `gql-tada --help` is a clipanion `Unknown Syntax Error` and exits 1, while `gql-tada` with no arguments prints the command index and exits 0. Per-command `-h` works and exits 0.

---

## 5. Q5: what generated per-document types can and cannot match

### Impossible, or structurally out of reach, from generated per-document types

| gql.tada surface | Why generated artifacts cannot match it |
| --- | --- |
| `parseDocument<In>` and the whole type-level parser/tokenizer | It parses a **string literal** in the checker. A generated artifact is the product of a build step; there is no literal left to parse, and no way to make a build step into a type-level function |
| `graphql(input, [fragments])` returning a document whose types are inferred from that literal | Same reason. The generated equivalent is an artifact whose types were computed at build time |
| Document-shaped inference errors located inside the document text | A generated artifact has no document text at the use site. Errors land either at compile time with an `FLMxxxx` code and a real source location, or at the artifact's use site |
| `graphql.scalar('Name', value)` and `ReturnType<typeof graphql.scalar<'Name'>>` | Requires a callable that is generic over schema type names. Flamme's scalar mapping is a config table plus emitted `.flamme/schema.d.ts` types |
| `initGraphQLTada<Setup>()` for per-file or per-schema typing | Flamme resolves one schema per project |
| The turbo type cache (`setupCache`, `tadaTurboLocation`) | Its purpose is to avoid re-evaluating type-level parsing. With precomputed artifact types there is nothing to cache. Flamme's analogue is content hashing plus the unchanged-file skip in `flamme generate` |
| `graphql.persisted<typeof doc>('sha256:...')` with the plugin's hash code action and 520100-520103 | The type-level form exists to erase the document from the bundle while keeping its type. Flamme's persisted model is the manifest plus the runtime APQ retry, and its check is manifest drift (`FLM1025`) |
| Editor-only services: rename, extract fragment, the persisted-hash code action | These are LSP features. Flamme's decision on this is explicit and documented: an LSP is "editor sugar an agent cannot consume" ([docs/limitations.md:21](https://github.com/heb/houdini-vue/blob/main/docs/limitations.md)) |

### Matched by `@graphql-codegen/client-preset`, which does generate per-document types

The client preset emits `graphql.ts`, `gql.ts` (or its `.d.ts` variant), `fragment-masking.ts` when masking is on, `index.ts`, and `persisted-documents.json` when persisted operations are enabled ([presets/client/src/index.ts](https://github.com/dotansimha/graphql-code-generator/blob/master/packages/presets/client/src/index.ts)).

So the preset demonstrates that per-document generated types can carry:

| Surface | How the preset does it |
| --- | --- |
| Per-operation result and variables types | `typescript-operations` + `typed-document-node` emit `export type FooQueryVariables = Exact<{...}>` and `export type FooQuery = {...}` in the shared `graphql.ts` |
| A typed document constant | `export const FooDocument = {...} as unknown as DocumentNode<FooQuery, FooQueryVariables>` ([typed-document-node/src/visitor.ts](https://github.com/dotansimha/graphql-code-generator/blob/master/packages/plugins/typescript/typed-document-node/src/visitor.ts)) |
| String-literal to document mapping | `gql.ts` holds a `documents` registry and generated `graphql()` overloads, so `graphql('...')` still returns the right typed document |
| Fragment masking | `fragment-masking.ts` emits `FragmentType<T>`, `makeFragmentData()`, `useFragment()`, `isFragmentReady()`, and imports `ResultOf` from `@graphql-typed-document-node/core` to type `makeFragmentData`'s parameter. `ResultOf` and `VariablesOf` themselves live in `@graphql-typed-document-node/core` and are **not** re-exported by the generated files |
| `@defer` partial typing | `typescript-operations` emits `export type Incremental<T> = T | { [P in keyof T]?: P extends ' $fragmentName' | '__typename' ? T[P] : never };`; `fragment-masking.ts` imports it to type `isFragmentReady` |

The structural difference from gql.tada is the brand strength. The preset's mask is all-optional, so `{}` is assignable; gql.tada's uses a required unique symbol. Flamme's `$key` is closer to gql.tada's, and goes further by being a real `FragmentRef` payload that `props.ts` can validate at runtime. That is already recorded in `docs/parity.md`.

What the preset cannot match either: `parseDocument`, `graphql.scalar`, the type-level `graphql()` inference, the numbered language-service diagnostics (it has no language service), and the turbo cache.

---

## 6. Q6: machine-readable feedback loop for an agent

| Tool | Command | Exit code | Output format | Evidence |
| --- | --- | --- | --- | --- |
| gql.tada | `gql-tada check` | `0` clean; `1` when `summary.error > 0`, or when `--fail-on-warn` and `summary.warn > 0`. Otherwise falls through `exitCode() || 0` | Human terminal text. When `process.env.GITHUB_ACTIONS` is truthy, additionally `::error file=…,line=…,col=…::message` workflow commands. **No JSON option** | [check/runner.ts](https://raw.githubusercontent.com/0no-co/gql.tada/refs/tags/gql.tada@1.11.3/packages/cli-utils/src/commands/check/runner.ts) throws `logger.problemsSummary(summary)`; [check/index.ts](https://raw.githubusercontent.com/0no-co/gql.tada/refs/tags/gql.tada@1.11.3/packages/cli-utils/src/commands/check/index.ts) returns `exitCode() || (typeof result === 'object' ? result.exit : 0)`; the throw reaches clipanion's outer catch, which returns `1` and `runExit` assigns `process.exitCode` ([clipanion lib/advanced/Cli.js](https://unpkg.com/clipanion@4.0.0-rc.4/lib/advanced/Cli.js)). The GH annotation is emitted only under `GITHUB_ACTIONS` (`githubAnnotation` in `@gql.tada/cli-utils` `dist/chunks/index-chunk.mjs`) |
| gql.tada | `gql-tada scan --format json` and `gql-tada scan --graph` | `0` / `1`, same `--fail-on-warn` rule | **JSON on stdout**, shape `{ version: 1, overview, operations, fragments, rules }` with 8 rule keys (`field-usage`, `input-usage`, `deprecated-usage`, `orphan-fragments`, `cross-feature-fragments`, `operation-complexity`, `fetch-depth`, `directive-usage`). `--graph` emits only the module/document/fragment/schema relationship graph. `--output` writes to a file instead | [gql-tada-cli.md](https://raw.githubusercontent.com/0no-co/gql.tada/refs/tags/gql.tada@1.11.3/website/reference/gql-tada-cli.md); [scan/types.ts](https://raw.githubusercontent.com/0no-co/gql.tada/refs/tags/gql.tada@1.11.3/packages/cli-utils/src/commands/scan/types.ts); [scan/output/json.ts](https://raw.githubusercontent.com/0no-co/gql.tada/refs/tags/gql.tada@1.11.3/packages/cli-utils/src/commands/scan/output/json.ts) |
| gql.tada | `gql-tada turbo`, `gql-tada generate-persisted` | `0` / `1`, same `--fail-on-warn` rule | Writes a cache file or a JSON manifest. Not a diagnostic stream | the four commands all use the same `exitCode() || ...` return |
| gql.tada | `@gql.tada/cli-utils` | Programmatic | `generateOutput`, `generatePersisted`, `generateSchema`, `generateTurbo`; `silent` and `failOnWarn` options | [gql-tada-cli.md](https://raw.githubusercontent.com/0no-co/gql.tada/refs/tags/gql.tada@1.11.3/website/reference/gql-tada-cli.md) |
| graphql-codegen | `graphql-codegen --check` | Documented as `0: no changes were detected`, `1: some changes are missing in existing files`. Also `1` on any generation error | On stale files, `console.log('The following stale files were detected:\n' + files.map(f => \`  - ${f}\n\`))`, then return 1. Nothing is written (check mode is dry mode). The docs warn that Prettier-formatted outputs always look stale | Docs: [codegen-config, CLI Flags and Dry-run mode](https://the-guild.dev/graphql/codegen/docs/config-reference/codegen-config). Source: [cli.ts](https://github.com/dotansimha/graphql-code-generator/blob/master/packages/graphql-codegen-cli/src/cli.ts) `runCli`; [generate-and-save.ts](https://github.com/dotansimha/graphql-code-generator/blob/master/packages/graphql-codegen-cli/src/generate-and-save.ts) pushes into `context.checkModeStaleFiles` and returns before writing. **Caveat:** `--check` is read (`cliFlags.check === true` calls `context.enableCheckMode()`) but is not declared in `buildOptions()`, so it does not appear in `--help` in 7.4.1; it works because yargs is not configured strict |
| graphql-codegen | `--watch/-w`, `--errors-only/-e`, `--silent/-s`, `--verbose/-v`, `--debug/-d`, `--overwrite/-o`, `--ignore-no-documents` | | `--debug` prints `@graphql-tools` debug logs; `--verbose` switches the listr renderer to `[STARTED]/[COMPLETED]` lines; `--silent` removes the task list but leaves the stderr summary and the exit code. **`--errors-only` is documented but not wired up in 7.4.1**: the flag is assigned to `config.errorsOnly` and never consumed, and a clean run still prints the full task list ([issue 8477](https://github.com/dotansimha/graphql-code-generator/issues/8477)). No JSON diagnostic format | `buildOptions()` in [config.ts](https://github.com/dotansimha/graphql-code-generator/blob/master/packages/graphql-codegen-cli/src/config.ts) |
| graphql-codegen | (no analogue) | n/a | On validation failure the summary is plain text on stderr, for example `✖ Generate [FAILED: GraphQL Document Validation failed with 1 errors; Error 0: Cannot query field "nope" on type "Query". at <file>:1:13]` then `One or more errors occurred, no files were generated...`, exit 1, no files written. File, line and column are inside the message text only. The CLI has **no numbered diagnostic codes** | source review and an empirical run of `@graphql-codegen/cli` 7.4.1 |
| graphql-lsp | `graphql-lsp server` | Long running | LSP JSON-RPC over stdio, node IPC, or a socket (`--method`, `--port`) | [graphql-language-service-cli/src/cli.ts](https://github.com/graphql/graphiql/blob/main/packages/graphql-language-service-cli/src/cli.ts); [startServer.ts](https://github.com/graphql/graphiql/blob/main/packages/graphql-language-service-server/src/startServer.ts) |
| graphql-lsp | `graphql-lsp validate --file <path> --schemaPath <schema>` | **`0` even when diagnostics exist.** `_getDiagnostics` returns `GRAPHQL_SUCCESS_CODE` unconditionally; only a thrown error (a missing file, or an unsupported schema extension) returns `1` | **JSON on stdout**: an object keyed by index, each `{ severity, message, source, range }`. `severity` is the LSP number (`1` error, `2` warning). `source` is one of `GraphQL: Validation`, `GraphQL: Syntax`, `GraphQL: Deprecation`. **There is no `code` field.** Verified: an unknown field printed one record and exited 0; a clean file printed `{}` and exited 0. This is the closest thing to a one-shot machine-readable GraphQL check in the JS ecosystem, but the exit code is not a gate | [client.ts](https://github.com/graphql/graphiql/blob/main/packages/graphql-language-service-cli/src/client.ts); [getDiagnostics.ts](https://github.com/graphql/graphiql/blob/main/packages/graphql-language-service/src/interface/getDiagnostics.ts) |
| graphql-lsp | `graphql-lsp autocomplete`, `graphql-lsp outline` | `0` / `1` as above | JSON on stdout | same file |
| (n/a) | The `graphql-language-service` package's own `graphql` bin | n/a | A deprecation stub: it prints that the CLI moved to `graphql-language-service-cli` as of 3.0.0 and that the executable is now `graphql-lsp`. Do not depend on the `graphql` bin name | `dist/temp-bin.js` in the `graphql-language-service` 5.7.0 tarball |
| Flamme | `flamme check [--json] [--persisted]` | `0` clean (warnings allowed); `1` any `error`-severity diagnostic; `2` config or usage error; `3` schema load failure; `4` CLI bug (the only code that prints a stack) | `--json` prints one JSON array on stdout and nothing else, each record `{ code, severity, message, file, line, column, hint }` with `hint` `null` when absent. Without `--json`, `file:line:column  FLMxxxx  message` with two spaces as separators, on stdout for `check` and stderr for `generate` | `packages/cli/src/exit-codes.ts`; `packages/cli/src/commands/report.ts`; `packages/cli/src/diagnostics-output.ts`; `packages/cli/src/args.ts`; [docs/agents-and-ci.md](https://github.com/heb/houdini-vue/blob/main/docs/agents-and-ci.md) |
| Flamme | `flamme explain <Document>` / `--fragment <Name>`, `flamme refs <Fragment>` | `0` / `1` / `2` as above | Human text: one document's compiled shape including root type, hash, source, the `$result`/`$input`/`$unmasked`/`$artifact` type names, variables with defaults, lists, pagination, cache keys and the printed `raw` document; `refs` lists every spreader with its kind and location | `docs/agents-and-ci.md` |
| Flamme | `flamme generate [--watch] [--force] [--silent] [--persisted]` | `0` / `1` / `2` / `3` / `4` | Writes the generated tree; diagnostics to stderr | `packages/cli/src/args.ts` |
| Flamme | Programmatic | `main`/`run`, `EXIT_CODES`, `exitMessage(code)`, `parseArgs(argv)` from `@flamme/cli` | | `docs/agents-and-ci.md`; `docs/api-reference.md` |

Practical reading for an agent: gql.tada's only gated, non-interactive document-validation path is `gql-tada check` (exit code plus text, GitHub annotations under CI, no JSON). Its only JSON report is `gql-tada scan --format json`, and that is a schema-usage report, not a document-validation report. `graphql-lsp validate` prints useful JSON but its exit code is always `0`, so a caller must parse stdout and count records. `graphql-codegen --check` gates on drift only, not on document validity, and its validation failures are unstructured stderr text. Flamme's `flamme check --json` is the only one of the three that gives both a gating exit code and a structured diagnostic record with a stable code, a source location and a hint.

Measured exit codes for the gql.tada CLI, on an installed 1.11.3 project: a clean project prints `✓ No problems found` and exits 0; a project containing `graphql('query { nope }')` prints `src/index.ts / 3:37 error Cannot query field "nope" on type "Query".` plus `✖ 1 problems (1 errors, 0 warnings)` and exits 1. Every failure mode is exit 1; there is no distinct code per failure class.

---

## 7. Concrete gaps an implementer would have to close

Ordered by what each buys toward "type-safety parity with gql.tada".

1. **Deprecated-field and deprecated-enum-value diagnostics (`52004`).** Flamme's validation runs `specifiedRules` only (`packages/core/src/validate.ts:636`), which does not include `NoDeprecatedCustomRule`. Adding it as a second `validate` pass and reporting a new warning code (the natural slot is inside the `FLM1011` warning band, or a new `FLM1031`) is the smallest closeable gap, and it is one pass over the same `validationDocument` the file already builds.
2. **Field-usage tracking (`52005`).** Flamme has no notion of a selection being unread. `flamme explain` prints the selection but never compares it to reads. A warning when a document's `$result`/`$data` field is never destructured is a new analysis over the emitted types, not a compiler change.
3. **Per-file unused-fragment reporting (`52003`).** `FLM1002` is project-level reachability. gql.tada's check is the sharper one for a colocated-fragment library: "this file imports a component's module but does not spread the fragment it exports". Flamme spreads fragments by project-global name with no import, so the mechanism differs, but the compound check (imported module exports a fragment, this file neither spreads nor references it) is portable. `flamme refs` supplies the reverse index already.
4. **A `--json` (or `--format json`) mode for the diagnostics gql.tada reports that Flamme does not.** Once gaps 1 to 3 exist, they need records in the existing `flamme check --json` array, which is already shaped for it.
5. **A definition-level masking opt-out to match `@_unmask`.** Flamme has `@mask_disable` on the spread only. `@_unmask` on the fragment definition is a different ergonomic: the fragment author, not the spreader, decides. This is a compiler and emitter change plus a new reserved-directive entry.
6. **`@_optional` to match Flamme's existing `@required`.** `@required` already exists and covers gql.tada's `@_required`. There is no way to make a schema-non-null field nullable in the generated types, which gql.tada supports with `@_optional`. `SCHEMA_DIRECTIVE_DEFINITIONS` already declares `@required on FIELD | FRAGMENT_SPREAD`, so the parser and validator path is half-built.
7. **`@stream` result typing.** Flamme implements `@stream` end to end (multipart parsing, `is<Label>Ready`, `has<Label>`, `Incremental<T>`) but gql.tada does not type `@stream` at all. This is a case where Flamme is ahead, so no work is needed to reach parity; it is listed to record that the gap runs the other way.
8. **Not worth closing.** `parseDocument`, `graphql.scalar`, `graphql.persisted<typeof doc>`, `setupCache`/`turbo` and the rename/extract-fragment code actions are ruled out by the compiler-first design (`docs/parity.md`, `docs/limitations.md`). The one that is arguable is the turbo-style type cache, and `docs/parity.md` already records the position: there is nothing to cache when types are precomputed, and per-entry invalidation hashing is what `manifest.json` hashes plus file mtimes already provide.

---

## 8. Unverified

| Claim | Why it is unverified | What would settle it |
| --- | --- | --- |
| That `@stream` is entirely untyped by gql.tada 1.11.3 rather than handled outside `src/selection.ts` | A grep of the 1.11.3 `src/` and the published `dist/` for `stream` finds no type-level handling, and no doc page mentions `@stream`. Absence of a code path is strong evidence but not a runtime observation | Run `graphql()` over a document using `@stream` in a gql.tada project and inspect the inferred `ResultOf` |
| Whether gql.tada's `52005` field-usage tracking has any interaction with SFCs (`.vue`) at all | The CLI's own warning marks `.vue` and `.svelte` support experimental, and the diagnostics are wired for TypeScript source files. The exact coverage is not stated | Read the `EXTERNAL_WARNING` branch of the scan/check runners against a `.vue` fixture, or run `gql-tada check` on a Vue project |
| Whether `graphql-codegen --check` is intentional or vestigial in 7.4.1 | The flag is read by `updateContextWithCliFlags` but absent from `buildOptions()`, so it is undocumented in `--help`. It is documented on the website, so it is deliberate; only the `--help` omission is unexplained | A maintainer statement, or the git history of `packages/graphql-codegen-cli/src/config.ts` around the `check` option |
| `--fail-on-warn` turning a *warning* into exit 1 for `turbo`, `scan` and `generate-persisted` | Read from source only (`warningSummary()` returning a `CLIError` whose default `exit` is 1). No gql.tada warning was successfully synthesized to observe it | Run each command against a project that produces a warning diagnostic (for example a deprecated field for `52004`, or an unspread colocated fragment for `52003`) with and without `-w` |
