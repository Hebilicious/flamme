# Fragments as first-class citizens: gql.tada vs graphql-codegen client preset vs Houdini

Research for `houdini-vue` (compiler-first Vue GraphQL client, fragment-first, artifacts at build time,
true runtime masking). Written for the Phase 1 research gate.

## Scope, sources, method

| Source | Version / ref | Where |
| --- | --- | --- |
| `0no-co/gql.tada` | 1.11.3 (`main`, `--depth 50`) | `/tmp/hv-research/gql-tada` |
| `0no-co/graphqlsp` (the actual TS plugin) | `main` | `/tmp/hv-research/graphqlsp` |
| `0no-co/graphql.web` (runtime parser + type-level kinds) | `main` | `/tmp/hv-research/graphql-web` |
| `dotansimha/graphql-code-generator` | `2e79816` (2026-09-11), `@graphql-codegen/client-preset@6.1.3` | `/tmp/hv-research/graphql-code-generator` |
| `HoudiniGraphQL/houdini` | `main` (houdini 2.0.10 / houdini-svelte 3.0.5); TS codegen path checked at tag `houdini@1.4.2` | `/tmp/hv-research/houdini` |

Rules applied: source preferred over docs; every claim below is source-verified unless it carries
**[UNVERIFIED]** or **[DOC-ONLY]**. Paths are repo-relative with the package prefix (the clones are scratch).

Two premise corrections up front, because they change what "borrow from gql.tada" means:

1. **gql.tada ships no Vite/webpack plugin and no bundler plugin injection of the TS plugin.** `gql.tada@1.11.3`
   `package.json` `exports` has exactly `.`, `./cli`, `./internal`, `./testing`, `./ts-plugin`, `./package.json`.
   Registration is the tsconfig `compilerOptions.plugins` array only, and `gql.tada/ts-plugin` is a one-line
   re-export: `gql-tada/src/ts-plugin/index.ts` is literally `export { default } from '@0no-co/graphqlsp';`.
   There is no `graphql.system` API anywhere in the package or docs (repo-wide grep: zero hits).
2. **graphql-codegen has no `maskingType` and no `autoUnmask` option.** Repo-wide grep returns zero hits.
   `FragmentMaskingConfig` is `{ unmaskFunctionName?: string }` (`graphql-code-generator/packages/presets/client/src/index.ts:18-23`).

---

## A. gql.tada: architecture + type-level machinery

### A.1 The three moving parts

`gql-tada/website/get-started/installation.md:12-16` names them: the library (`gql.tada`), the TypeScript plugin
(`gql.tada/ts-plugin` → `@0no-co/graphqlsp`), and the CLI (`@gql.tada/cli-utils`, exposed as `gql.tada/cli`).

The artifact surface is deliberately tiny: **exactly one generated file for the schema**
(`tadaOutputLocation`, usually `src/graphql-env.d.ts`) and **zero generated files per document**. Documents are
plain `graphql(...)` calls in your source; there is no document registry and no per-query typegen.

### A.2 What `graphql-env.d.ts` actually contains

The file is written by the TS plugin (`graphqlsp/packages/graphqlsp/src/graphql/getSchema.ts:90-132`,
`swapWrite` at `:55-85` writes to a `.tmp` sibling, renames, then touches mtime) using
`gql-tada/packages/internal/src/introspection/output.ts:52-96`. For `.d.ts` output with preprocessing on it emits:

```ts
export type introspection_types = { /* ... */ };

export type introspection = {
  name: never;
  query: 'Query';
  mutation: never;
  subscription: never;
  types: introspection_types;
};

import * as gqlTada from 'gql.tada';

declare module 'gql.tada' {
  interface setupSchema {
    introspection: introspection
  }
}
```

The `introspection_types` block is not raw JSON. It is an inlined, *type-level* minification produced by
`gql-tada/packages/internal/src/introspection/preprocess.ts:59-95`, which prints each type as a flat object
literal with `printTypeRef` (`:15-23`):

```ts
const printTypeRef = (typeRef: IntrospectionTypeRef) => {
  if (typeRef.kind === 'NON_NULL') {
    return `{ kind: 'NON_NULL'; name: never; ofType: ${printTypeRef(typeRef.ofType)}; }`;
  } else if (typeRef.kind === 'LIST') {
    return `{ kind: 'LIST'; name: never; ofType: ${printTypeRef(typeRef.ofType)}; }`;
  } else {
    return `{ kind: ${printName(typeRef.kind)}; name: ${printName(typeRef.name)}; ofType: null; }`;
  }
};
```

Enums print as a union: `{ name: 'PokemonType'; enumValues: 'Bug' | 'Dark' | ...; }`. This is why the plugin
can infer document types: the schema is already a TypeScript type, not JSON that has to be walked with
`JSON.stringify`-style type tricks. An `examples/example-pokemon-vue/src/graphql-env.d.ts` from the repo shows
the real product.

Users then either rely on the declaration merge above or build their own function
(`gql-tada/website/get-started/installation.md:230-241`):

```ts
import { initGraphQLTada } from 'gql.tada';
import type { introspection } from './graphql/graphql-env.d.ts';

export const graphql = initGraphQLTada<{
  introspection: introspection;
  scalars: { DateTime: string; JSON: any };
}>();

export type { FragmentOf, ResultOf, VariablesOf } from 'gql.tada';
export { readFragment } from 'gql.tada';
```

### A.3 `initGraphQLTada`, the `graphql()` overloads, and where masking is configured

`gql-tada/src/api.ts:96-175` (types) and `:311-376` (`initGraphQLTada`). The type-level setup:

```ts
type schemaOfSetup<Setup extends AbstractSetupSchema> = addIntrospectionScalars<
  mapIntrospection<matchOr<IntrospectionLikeInput, Setup['introspection'], never>>,
  matchOr<ScalarsLike, Setup['scalars'], {}>
>;

type configOfSetup<Setup extends AbstractSetupSchema> = {
  isMaskingDisabled: Setup['disableMasking'] extends true ? true : false;
};
```

`mapIntrospection` (`gql-tada/src/introspection.ts:191-203`) turns either raw `IntrospectionQuery` JSON *or* an
already-preprocessed `SchemaLike` into a `{ name, query, mutation, subscription, types }` shape, so the same
code path serves both `graphql-env.d.ts` formats. `mapObject`/`mapInterface`/`mapUnion` (`:117-154`) index
fields by name into a plain object map, which makes selection resolution a property lookup.

The document function has two overloads — a cache overload and the real one (`gql-tada/src/api.ts:137-152`):

```ts
<
  const In extends unknown extends setupCache['__cacheDisabled'] ? keyof setupCache : never,
  const Fragments extends readonly FragmentShape[],
>(input: In, fragments?: Fragments): setupCache[In];

// Overload for cache miss
<const In extends string, const Fragments extends readonly FragmentShape[]>(
  input: In,
  fragments?: Fragments
): getDocumentNode<
  parseDocument<In>,
  Schema,
  getFragmentsOfDocuments<Fragments>,
  Config['isMaskingDisabled']
>;
```

and the document type decorates itself with both result/variables and the *fragment definition*:

```ts
export type getDocumentNode<
  Document extends DocumentNodeLike,
  Introspection extends SchemaLike,
  Fragments extends { [name: string]: any } = {},
  isMaskingDisabled = false,
> =
  getDocumentType<Document, Introspection, Fragments> extends never
    ? never
    : TadaDocumentNode<
        getDocumentType<Document, Introspection, Fragments>,
        getVariablesType<Document, Introspection>,
        decorateFragmentDef<Document, isMaskingDisabled>
      >;

interface TadaDocumentNode<Result = ..., Variables = ..., Decoration = void>
  extends DocumentNode, DocumentDecoration<Result, Variables>, DefinitionDecoration<Decoration> {}
```

`DocumentDecoration` (`gql-tada/src/utils.ts:45-54`) is the `graphql-typed-document-node` compatibility pair
`__apiType` / `__ensureTypesOfVariablesAndResultMatching`; `ResultOf` and `VariablesOf` (`src/api.ts:432-446`)
are conditional-type extractors over it, so they work for any client that reads those fields.

### A.4 Type-level document parsing

Four stages, all pure conditional types over the literal string:

1. **Tokenize** — `gql-tada/src/tokenizer.ts:177`: `export type tokenize<In extends string> = tokenizeRec<_state<In, []>>;`
   The file enumerates every character class as a literal union (`digit`, `letter`) and has a performance note:
   `// PERF(@kitten): unions cause excessive instantiations` (`:28`), which is why `skipIgnored` is an expanded
   chain of `In extends \` ${infer In}\`` checks rather than a union match. Tokens are the `const enum Token`
   (`:1-19`): `Name, Var, Directive, Spread, ..., BlockString, String, Integer, Float`.
2. **Parse** — `gql-tada/src/parser.ts` builds a real GraphQL-AST *type* out of those tokens with parser
   combinators that thread the remaining input: `takeValue`, `takeArguments`, `takeDirective`, `takeDirectives`,
   `takeType`, `takeSelectionSet`, `takeVarDefinition(s)`, `takeFragmentDefinition`, `takeOperationDefinition`.
   The entry point (`:405-410`):

   ```ts
   export type parseDocument<In extends string> =
     _takeDocumentRec<[], tokenize<In>> extends _match<[...infer Definitions], any>
       ? Definitions extends [] ? never : { kind: Kind.DOCUMENT; definitions: Definitions }
       : never;
   ```

   Note `takeFragmentDefinition` (`:315-336`) parses `fragment Name on Type` + directives + selection set and
   **has no `variableDefinitions` slot** — gql.tada does not support fragment arguments (RFC "fragment
   variables"). See §D.
3. **Resolve against the schema** — `gql-tada/src/selection.ts`. `getDocumentType` (`:270-280`) picks the first
   definition, builds a fragment map from the remaining definitions (`getFragmentMapRec`, `:282-292`), and
   recurses through selections with `unwrapTypeRec` (`:21-63`) which handles `NON_NULL` → `LIST` → named type,
   turning nullability into `| null` and lists into `Array<...>`.
4. **Attach variables** — `gql-tada/src/variables.ts:113-116`:

   ```ts
   type getVariablesType<Document extends DocumentNodeLike, Introspection extends SchemaLike>
     = _getVariablesRec<Document['definitions'][0]['variableDefinitions'], Introspection>;
   ```

Client-side type directives are honoured during resolution: `getTypeDirective` (`selection.ts:65-71`) reads
`@required`/`_required` (non-optional) and `@optional`/`_optional` (optional), and `isOptional` (`:73-77`) marks
anything under `@include`/`@skip`/`@defer` optional. Abstract types distribute over `possibleTypes`
(`:140-158`), with a documented workaround in the interface branch (`:101-105`, `narrowTypename`) that protects
against unmergeable types when `__typename` was not selected above a masked fragment.

### A.5 Fragments: the mask is a `unique symbol` on the fragment document

This is the whole mechanism, and it lives in `gql-tada/src/namespace.ts:14-91`:

```ts
declare namespace $tada {
  const fragmentRefs: unique symbol;
  export type fragmentRefs = typeof fragmentRefs;

  const definition: unique symbol;
  export type definition = typeof definition;

  const ref: unique symbol;
  export type ref = typeof ref;
}

type isMaskedRec<Directives extends readonly unknown[] | undefined> = Directives extends readonly [
  infer Directive, ...infer Rest,
]
  ? Directive extends { kind: Kind.DIRECTIVE; name: any }
    ? Directive['name']['value'] extends '_unmask'
      ? false
      : isMaskedRec<Rest>
    : isMaskedRec<Rest>
  : true;

type decorateFragmentDef<Document extends DocumentNodeLike, isMaskingDisabled = false> =
  Document['definitions'][0] extends { kind: Kind.FRAGMENT_DEFINITION; name: any }
    ? {
        fragment: Document['definitions'][0]['name']['value'];
        on: Document['definitions'][0]['typeCondition']['name']['value'];
        masked: isMaskingDisabled extends true
          ? false
          : isMaskedRec<Document['definitions'][0]['directives']>;
      }
    : void;

type makeFragmentRef<Document> =
  Document extends FragmentShape<infer Definition, infer Result>
    ? Definition['masked'] extends false
      ? Result
      : { [$tada.fragmentRefs]: { [Name in Definition['fragment']]: Definition['on'] }; }
    : never;
```

So `FragmentOf<typeof frag>` is either **the fragment's real result type** (if `@_unmask` or global
`disableMasking`) or **a required property keyed by a private `unique symbol`** whose value is a
name → type-condition map. Nothing at runtime can have that key, so a masked `FragmentOf` is only obtainable
from a query result that actually spread the fragment.

The spread side (`gql-tada/src/selection.ts:85-114`): when the parser sees a `FRAGMENT_SPREAD`, it looks the
name up in the fragments passed to `graphql(..., [fragments])`. That map is built by
`getFragmentsOfDocuments` (`namespace.ts:58-80`), which synthesises a definition-like entry whose
`[$tada.ref]` is `makeFragmentRef<Document>`, so the spread contributes either the unmasked result or the mask:

```ts
: Node extends { kind: Kind.FRAGMENT_SPREAD; name: any }
  ? Node['name']['value'] extends keyof Fragments
    ? Fragments[Node['name']['value']] extends { [$tada.ref]: any }
      ? Type extends { kind: 'INTERFACE'; name: any }
        ? narrowTypename<Fragments[Node['name']['value']][$tada.ref], PossibleType>
        : Fragments[Node['name']['value']][$tada.ref]
      : getPossibleTypeSelectionRec<...>  // inline fragment declared in the same document
    : never
  : never;
```

Two consequences worth stealing or avoiding (see §E):

* Passing fragments to `graphql()` is what *colocates* them: composition is explicit and typed, and a fragment
  that is declared in the same document is inlined by selection, whereas an imported fragment document is
  referenced by mask. A spread of a fragment that was **not** passed in does not fail with `never`: it resolves
  through `getSpreadSubtype` (`selection.ts:116-129`, returns `void`) to `makeUndefinedFragmentRef`
  (`selection.ts:198-203`), whose type condition is the literal string `'Undefined Fragment'`
  (`namespace.ts:105-109`). So a forgotten import shows up in hovers as an `Undefined Fragment` ref instead of a
  mystery error — a small but very copyable DX trick.
* The mask brand is **required and symbol-keyed**, which is much stronger than the codegen brand (§C): a plain
  object is not assignable to a masked `FragmentOf<T>` without a cast.

`obj<T>` (`utils.ts:16`) flattens intersections for readable hovers; `overload<T>` (`utils.ts:19-21`) turns a
union into an intersection and is what lets `getFragmentsOfDocuments` produce a single lookup object from an
array of fragment documents.

### A.6 The `setupCache` / `turbo` idea (build-time precomputation)

Type-level parsing costs type-checker time proportional to documents × selections. gql.tada's answer is a
**type cache**: `gql-tada turbo` runs the TS compiler programmatically, asks the checker for the type of each
`graphql()` call, and writes `declare module 'gql.tada' { interface setupCache { "<document text>": <type> } }`
(`gql-tada/packages/cli-utils/src/commands/turbo/thread.ts:300-385`; emission at
`packages/cli-utils/src/commands/turbo/runner.ts:300-313`; cache parsing at `.../turbo/cache.ts:20-58`). Keys are
`JSON.stringify(call.node.text)` — the exact source text — with a `@gql.tada/hash <hash>` comment per member for
invalidation. The first `graphql()` overload then returns `setupCache[In]` with no re-derivation. Docs frame it
as "essentially a compromise between codegen tools and the pure type inference approach"
(`gql-tada/website/get-started/workflows.md:270-290`).

---

## B. gql.tada: runtime masking semantics + Vue SFC support

### B.1 Masking is 100% type-level; there is no runtime marker

`readFragment` is identity (`gql-tada/src/api.ts:600-602`):

```ts
function readFragment(...args: [unknown] | [unknown, unknown]) {
  return args.length === 2 ? args[1] : args[0];
}
```

The typed overload set above it (`api.ts:488-599`) exists purely to add/remove `| null | undefined` and `Array`
around `resultOfT<Document, T>`, including the `__typename` narrowing case. `maskFragments` in
`gql-tada/src/testing.ts:194-196` is also identity (`return data;`).

So: masked data at runtime is the *same object* the query returned, with all fields present; the mask exists
only in the type. Also, because `$tada.fragmentRefs` is a `unique symbol`, the mask key never exists at runtime,
so there is no marker to read, to serialize, or to mis-use.

`graphql()` at runtime does three fragment-related things (`gql-tada/src/api.ts:320-360`): it parses the input
with `@0no-co/graphql.web`'s `parse`, appends the definitions of every passed fragment document (deduped by
object identity via a `seen` Set), and strips the `_unmask` directive off a fragment's own directive list so it
is never sent to the server:

```ts
if ((isFragment = definitions[0].kind === Kind.FRAGMENT_DEFINITION) && definitions[0].directives) {
  definitions[0].directives = definitions[0].directives.filter(
    (directive) => directive.name.value !== '_unmask'
  );
}
```

The `loc` getter is lazy and exists only for `graphql-tag` compatibility when fragment documents are
interpolated into other documents (`api.ts:344-359`, using `concatLocSources` from `utils.ts:64-81`).

`@_unmask` therefore means: *do not mask this fragment's type where it is spread*. It is per fragment, or global
via `disableMasking: true` in `initGraphQLTada` (`api.ts:55`, `configOfSetup`). The persisted-document path
strips it too (`graphqlsp/packages/graphqlsp/src/persisted.ts:338-347`), and the plugin's directive allowlist
contains both `_unmask` and `unmask` so it is not reported as an unknown directive
(`graphqlsp/packages/graphqlsp/src/diagnostics.ts:37-55`).

### B.2 The TS plugin (`@0no-co/graphqlsp`) — how it works

`graphqlsp/packages/graphqlsp/src/index.ts:33-50` builds the classic proxy: copy every `LanguageService` method
onto `Object.create(null)` and delegate; then override specific ones. Overridden: `getSemanticDiagnostics`
(`:93`), `getCodeFixesAtPosition` (`:115`), `getCompletionsAtPosition` (`:148`), `getEditsForRefactor` (`:175`),
`getApplicableRefactors` (`:226`), `getDefinitionAtPosition` (`:288`), `getDefinitionAndBoundSpan` (`:310`),
`findReferences` (`:332`), `getReferencesAtPosition` (`:343`), `getRenameInfo` (`:357`),
`findRenameLocations` (`:370`), `getQuickInfoAtPosition` (`:394`). Every handler is wrapped in
`guard(operation, fallback, run)` (`:84-91`) so a plugin crash degrades to the vanilla language service instead
of killing the editor feature. An instance marker `Symbol.for('@0no-co/graphqlsp')` (`:31`, `:43-47`, `:76`) keeps
a second, editor-contributed copy of the plugin dormant.

Template detection is name-based: `graphqlsp/packages/graphqlsp/src/ast/templates.ts` is the entire file and
reads `export const templates = new Set(['gql', 'graphql']);`, extensible via the `template` config option
(`index.ts:69-71`). Source spans for diagnostics come from `resolveTemplate`
(`graphqlsp/.../ast/resolve.ts:19-70`), which also resolves *interpolated* template expressions when the type
checker proves they are string literals, and records `resolvedSpans` so diagnostic offsets map back to the
original template.

Diagnostic codes (`diagnostics.ts:57-60`): `52001` semantic, `52003` missing colocated fragment, `52004`
deprecated field usage, `52006` misconfiguration, `52007` mode mismatch. `52003` is the interesting one for
fragment-first design: `getColocatedFragmentNames` (`checkImports.ts:10-60`) walks every import in the file,
finds fragment definitions in the imported module, and warns "Unused co-located fragment definition(s)" when a
file imports a component but not its fragment (`gql-tada/website/guides/fragment-colocation.md:385-418`). There
is also `trackFieldUsage` (`fieldUsage.ts`, `UNUSED_FIELD_CODE`) and an "extract fragment" refactor
(`extractFragment.ts`).

Fragment rename/references are real features, not stubs: `references.ts` implements `findReferences`,
`getRenameInfo` and `findRenameLocations` for fragment names.

### B.3 Registration: tsconfig only (no bundler plugins)

`gql-tada/website/get-started/installation.md:45-59`:

```json
{ "compilerOptions": { "strict": true,
  "plugins": [{ "name": "gql.tada/ts-plugin", "schema": "./schema.graphql",
                "tadaOutputLocation": "./src/graphql-env.d.ts" }] } }
```

Prior to TypeScript 5.5 the docs instruct installing `@0no-co/graphqlsp` directly and using it as the `name`
(`installation.md:293-341`). The example Vue app's `vite.config.mts` contains only `vue()` and no GraphQL plugin
(`gql-tada/examples/example-pokemon-vue/vite.config.mts`). **[UNVERIFIED]** the exact TS-side resolution rule
that changed in 5.5; only the documented behavior is cited here.

### B.4 Vue SFC support (the key part)

**Editor: not supported.** `installation.md:373-385`: "If you're using Vue's `.vue` files and Svelte's
`.svelte` files, the TypeScript plugin won't be able to run in your editor under normal circumstances. ... `gql.tada`
won't have any output in these cases." The documented workaround is the CLI.

**CLI: `@gql.tada/vue-support` (1.0.3) produces virtual TS for the SFC script block.** The package depends on
`@vue/compiler-dom` and `@vue/language-core` (`gql-tada/packages/vue-support/package.json`). Its whole public
surface is `check()` and `transform(sourceFile)` (`packages/vue-support/src/index.ts:93-134`):

```ts
export const transform = (sourceFile: ts.SourceFile): VirtualCode | undefined => {
  if (!VueVirtualCode || !createPlugins) {
    return undefined;
  } else if (!plugins) {
    const pluginContext = {
      modules: { typescript: ts, '@vue/compiler-dom': vueCompilerDOM },
      compilerOptions: {}, globalTypesHolder: undefined, vueCompilerOptions,
    };
    plugins = createPlugins(pluginContext);
    plugins.push(useVueFilePlugin());
  }

  const snapshot = ts.ScriptSnapshot.fromString(sourceFile.getFullText());
  const root = new VueVirtualCode(sourceFile.fileName, 'vue', snapshot, vueCompilerOptions, plugins,
    ...([ts, false] as any as [typeof ts]));
  for (const code of forEachEmbeddedCode(root)) if (code.id.startsWith('script_')) return code;
};
```

Notes on this file, all directly relevant to us:

* It carries **compatibility shims for renamed `@vue/language-core` APIs** (`index.ts:70-89`):
  `VueVirtualCode` else `VueGeneratedCode`; `createPlugins` else `getBasePlugins` else
  `getDefaultVueLanguagePlugins`; `resolveVueCompilerOptions({})` else `getDefaultCompilerOptions()`. `check()`
  throws a "this version seems to be unsupported" error listing which symbols were missing. Expect to pay this
  tax ourselves.
* It pushes its own `useVueFilePlugin()` (`index.ts:8-59`) — a `VueLanguagePlugin` with `version: 2` that
  re-parses in `parseSFC` and hand-patches block offsets in `updateSFC`, including a workaround for inserted
  end tags (`// #3449` at `:38`).
* It returns **only the first `script_*` embedded code**, i.e. the SFC's script block as TypeScript. Template
  expressions are not analysed. That is enough for the plugin's diagnostics (which only look at `graphql()`
  calls), but it means template-level fragment usage is invisible.

**Wiring in the CLI.** `packages/cli-utils/src/ts/transformers.ts` lazily imports the support package and raises
`TadaErrorCode.VUE_SUPPORT` with an install hint when absent; `transformExtensions = ['.svelte', '.vue']`.
`packages/cli-utils/src/ts/factory.ts:173-190` then materialises the virtual file:

```ts
async addVirtualFiles(sourceFiles) {
  for (const sourceFile of sourceFiles) {
    const virtualFileId = `${sourceFile.fileName}.ts`;
    const virtualCode = await transform(sourceFile);
    if (virtualCode) {
      factory
        .addSourceFile({ fileId: virtualFileId, sourceText: virtualCode.snapshot })
        .addMappedFile(sourceFile, { mappings: virtualCode.mappings, fileId: virtualFileId });
    }
  }
  return factory;
}
```

So `src/components/PokemonItem.vue` becomes a root source file `src/components/PokemonItem.vue.ts`, and a
`SourceMappedFile` (an `@volar/source-map`, `packages/cli-utils/src/ts/mapping.ts:12-30`) maps diagnostics back.
`factory.resolveModuleName` (`factory.ts:198-237`) rewrites relative import specifiers for the shifted virtual
path, and `commands/turbo/thread.ts:139-186` uses it to adjust import clauses. Files whose virtual name ends in
`.vue.ts`/`.svelte.ts` get `shouldCheckForColocatedFragments: false` and `trackFieldUsage: false`
(`commands/check/thread.ts:61-70`), because cross-file import analysis is not meaningful there.

**The Vue authoring pattern the example uses** (`gql-tada/examples/example-pokemon-vue/src/components/*.vue`):
the fragment lives in a **non-setup** `<script lang="ts">` block so it can be exported and imported by parents;
the child takes `data: FragmentOf<typeof frag> | null` and reads it inside `computed()`:

```vue
<script lang="ts">
import { computed } from "vue";
import { FragmentOf, graphql, readFragment } from "../graphql";
export const pokemonTypesFragment = graphql(`
  fragment PokemonTypes on Pokemon {
    types
  }
`);
</script>
<script setup lang="ts">
const props = defineProps<{ data: FragmentOf<typeof pokemonTypesFragment> | null }>();
const data = computed(() => readFragment(pokemonTypesFragment, props.data));
</script>
```

`PokemonItem.vue` composes: `graphql(\`fragment PokemonItem on Pokemon { id name ...PokemonTypes }\`,
[pokemonTypesFragment])`, and `PokemonList.vue` composes the query with `[PokemonItemFragment]` and passes
`pokemon` straight down as the prop. The CLI prints "`.vue` and `.svelte` file support is experimental"
(`commands/check/runner.ts:63-69`).

**Assessment.** gql.tada's Vue story is a *type-checking* story bolted onto Volar, not a compiler integration:
artifacts are not emitted per SFC, `graphql()` is not transformed, the tag still runs at runtime, and the editor
gets nothing. For a Houdini-style client the useful parts are the Volar virtual-code extraction trick and the
`SourceMappedFile` diagnostic mapping.

---

## C. graphql-codegen client preset: masking machinery

### C.1 What the preset emits

Target directory (`./src/gql/`) gets `graphql.ts` (types + document constants), `gql.ts` (`graphql()`
overloads keyed by source string), `fragment-masking.ts`, `index.ts` re-exports, and optionally
`persisted-documents.json` (`graphql-code-generator/website/content/plugins/presets/preset-client.mdx:470-478`).
Composition is in `packages/presets/client/src/index.ts:196-215`: `graphql.ts` = `typescript` +
`typescript-operations` + `typed-document-node`; `gql.ts` = `gql-tag-operations`; masking file =
`fragment-masking-plugin`.

### C.2 `fragment-masking.ts` — the whole generated helper (verbatim literals)

From `packages/presets/client/src/fragment-masking-plugin.ts:4-90,133-184`:

```ts
import { ResultOf, DocumentTypeDecoration, TypedDocumentNode } from '@graphql-typed-document-node/core';
import { FragmentDefinitionNode } from 'graphql';
import { Incremental } from './graphql';

export type FragmentType<TDocumentType extends DocumentTypeDecoration<any, any>> = TDocumentType extends DocumentTypeDecoration<
  infer TType,
  any
>
  ? [TType] extends [{ ' $fragmentName'?: infer TKey }]
    ? TKey extends string
      ? { ' $fragmentRefs'?: { [key in TKey]: TType } }
      : never
    : never
  : never;

// return non-nullable if `fragmentType` is non-nullable
export function useFragment<TType>(
  _documentNode: DocumentTypeDecoration<TType, any>,
  fragmentType: FragmentType<DocumentTypeDecoration<TType, any>>
): TType;
// ... 7 more overloads: | undefined, | null, | null | undefined,
//     Array<...>, Array<...> | null | undefined, ReadonlyArray<...>,
//     ReadonlyArray<...> | null | undefined

export function useFragment<TType>(
  _documentNode: DocumentTypeDecoration<TType, any>,
  fragmentType: FragmentType<DocumentTypeDecoration<TType, any>> | Array<FragmentType<DocumentTypeDecoration<TType, any>>> | ReadonlyArray<FragmentType<DocumentTypeDecoration<TType, any>>> | null | undefined
): TType | Array<TType> | ReadonlyArray<TType> | null | undefined {
  return fragmentType as any;
}

export function makeFragmentData<
  F extends DocumentTypeDecoration<any, any>,
  FT extends ResultOf<F>
>(data: FT, _fragment: F): FragmentType<F> {
  return data as FragmentType<F>;
}

export function isFragmentReady<TQuery, TFrag>(
  queryNode: DocumentTypeDecoration<TQuery, any>,
  fragmentNode: TypedDocumentNode<TFrag>,
  data: FragmentType<TypedDocumentNode<Incremental<TFrag>, any>> | null | undefined
): data is FragmentType<typeof fragmentNode> {
  const deferredFields = (queryNode as { __meta__?: { deferredFields: Record<string, (keyof TFrag)[]> } }).__meta__
    ?.deferredFields;

  if (!deferredFields) return true;

  const fragDef = fragmentNode.definitions[0] as FragmentDefinitionNode | undefined;
  const fragName = fragDef?.name?.value;

  const fields = (fragName && deferredFields[fragName]) || [];
  return fields.length > 0 && fields.every(field => data && field in data);
}
```

There is no `graphql` augmentation in this file; the unmask function name defaults to `useFragment`
(`defaultUnmaskFunctionName`, `:23`) and is configurable per the docs (`presetConfig.fragmentMasking.unmaskFunctionName`,
renamed to `getFragmentData` in the docs' example to dodge React hook lint rules).

### C.3 Where the brand comes from, and how weak it is

The query/fragment pair is produced by `typescript-operations`, which the preset forces to
`inlineFragmentTypes: 'mask'` (`packages/presets/client/src/index.ts:253`, `:325`). The emission sites are in
`packages/plugins/other/visitor-plugin-common/src/selection-set-to-object.ts`:

```ts
// :1041-1057 — a masked spread contributes a string-keyed ref, not fields
if (fragmentsSpreadUsages.length) {
  if (this._config.inlineFragmentTypes === 'combine') {
    fields.push(...fragmentsSpreadUsages);
  } else if (this._config.inlineFragmentTypes === 'mask') {
    fields.push(`{ ' $fragmentRefs'?: { ${fragmentsSpreadUsages
      .map(name => options.unsetTypes ? `'${name}': Incremental<${name}>` : `'${name}': ${name}`)
      .join(`;`)} } }`);
  }
}

// :1262-1269 — the fragment type carries a name brand
const fragmentMaskPartial =
  this._config.inlineFragmentTypes === 'mask'
    ? ` & { ' $fragmentName'?: '${mergedTypeString}' }`
    : '';
```

Verbatim generated output, from `packages/presets/client/tests/client-preset.spec.ts:1719-1743` (`toMatchInlineSnapshot` at `:1718`; `documentNodeImportFragments` mode, fragments AB/AA/AC and query OI):

```ts
export type AbFragment = (
  { b: string }
  & { ' $fragmentRefs'?: { 'AcFragment': AcFragment;'AaFragment': AaFragment } }
) & { ' $fragmentName'?: 'AbFragment' };

export type AaFragment = { b: string } & { ' $fragmentName'?: 'AaFragment' };

export type OiQuery = { a: { ' $fragmentRefs'?: { 'AbFragment': AbFragment;'AcFragment': AcFragment } } };

export const AcFragmentDoc = {"kind":"Document","definitions":[...]} as unknown as DocumentNode<AcFragment, unknown>;
export const OiDocument = {"kind":"Document","definitions":[...]} as unknown as DocumentNode<OiQuery, OiQueryVariables>;
```

and the canonical two-line shape from `tests/client-preset.fragment-masking.spec.ts:694-696`:

```ts
export type GetUserQuery = { user: { id: string } & { age?: number | null } & { ' $fragmentRefs'?: { 'UserNicknamesFragment': UserNicknamesFragment } } | null };
export type UserNicknamesFragment = { nicknames: Array<string> | null } & { ' $fragmentName'?: 'UserNicknamesFragment' };
```

**Enforcement analysis (source-derived):**

* The mask removes the fragment's fields from the *parent's* view, so a parent component cannot read
  `data.nicknames` after spreading `...UserNicknamesFragment`: the field is not in `GetUserQuery`. That part is a
  real compile-time block.
* But `FragmentType<T>` resolves to an object whose only member is **optional**
  (`{ ' $fragmentRefs'?: ... }`). `{}` is therefore assignable to `FragmentType<typeof UserNicknamesFragment>`.
  Masking at the prop boundary is a *convention enforced by absent fields*, not a type-level guarantee that the
  value really carries the fragment. gql.tada's `unique symbol` brand is strictly stronger here.
* At runtime nothing exists: `useFragment` is `return fragmentType as any;`, there is no marker property, and
  the JSON payload contains every field the query selected. Passing a parent's raw data to a child and reading
  a fragment's fields from it is a runtime no-op that types cannot detect once the value has been widened.

### C.4 `documentMode`

Enum: `packages/plugins/other/visitor-plugin-common/src/client-side-base-visitor.ts:27-33`
(`graphQLTag | documentNode | documentNodeImportFragments | external | string`), documented at `:133-141`,
default `graphQLTag` at `:275`. Behavior (`_includeFragments` `:331-355`, `_gql` `:363-455`):

| mode | how fragments enter the document |
| --- | --- |
| `graphQLTag` | `gql\`... ${FooFragmentDoc}\`` — fragment documents interpolated as variables |
| `documentNode` | fragments `print()`ed into the document text, then `JSON.stringify(gqlTag([doc]))`; `optimizeDocumentNode` strips `loc`/`description`/empty arrays |
| `documentNodeImportFragments` | document text has no fragments; the AST is built via `gqlTag([doc])` and every transitive fragment definition is pushed into `definitions`, stringified with `loc` removed |
| `string` | fragments `print()`ed in; result is `new TypedDocumentString(\`...\`, { fragmentName })`; this is the only mode that flips `isStringDocumentMode`, which changes `fragment-masking.ts` to use `TypedDocumentString` / `__meta__.fragmentName` |
| `external` | operation gets `${Name}` interpolation; fragment docs come from `externalFragments`/`fragmentImports` |

`typed-document-node`'s own default is `documentNodeImportFragments`
(`packages/plugins/typescript/typed-document-node/src/visitor.ts:35`), which is the client preset's effective
default for `graphql.ts`. The docs' "DocumentMode" section shows `documentNode` output
(`typed-document-node.mdx`-style `{ kind: 'Document', ... }` constant) and the `string` output.

### C.5 `@defer`, and what does *not* have masking

`_findDeferredFields` (`client-side-base-visitor.ts:485-515`) collects `@defer`ed spreads into
`{ [fragmentName]: string[] }` and `_getGraphQLCodegenMetadata` (`:461-483`) attaches it as
`__meta__.deferredFields`; the snapshot shows `{"__meta__":{"hash":"sha256:...","deferredFields":{"Foo":["value"]}}}`.
`isFragmentReady` then checks `field in data` per deferred field, and deferred spreads are typed
`Incremental<FooFragment>` (which `typescript-operations` emits as
`T | { [P in keyof T]?: P extends ' $fragmentName' | '__typename' ? T[P] : never }`,
`packages/plugins/typescript/operations/src/visitor.ts:754`).

`fragment-matcher` emits only Apollo `possibleTypes`/introspection and has zero masking code
(`packages/plugins/other/fragment-matcher/src/index.ts`). `typed-document-node` has zero masking code — it only
emits `as unknown as DocumentNode<Result, Vars>` (`packages/plugins/typescript/typed-document-node/src/visitor.ts:113`).
All masking types come from `typescript-operations` + `visitor-plugin-common` under `inlineFragmentTypes: 'mask'`.

### C.6 Comparison to Houdini's approach (as stated by The Guild)

The Hive blog post ("Unleash the power of Fragments with GraphQL Codegen", 2022-08-05) frames the preset as
bringing Relay's patterns to any client without adopting Relay: a fragmentized component tree composed into one
operation, colocated documents, and "Data (fragment) masking" so "a component can only access the data defined
in its fragment definitions". Its `Avatar` example is the same shape as the docs above
(`FragmentType<typeof Avatar_UserFragment>` prop + `useFragment`). It is a *pattern* port: no normalized cache,
no fragment-scoped subscriptions, no pagination on fragments, no fragment arguments. Houdini reaches the same
authoring shape but backs it with artifacts, a cache, and per-fragment subscriptions (§D).

---

## D. Comparative table

Houdini facts below are source-verified in `/tmp/hv-research/houdini` (main = 2.0.10) unless flagged; the TS
codegen path (`packages/houdini/src/codegen/generators/artifacts/index.ts`) exists at `houdini@1.4.2`, on main
the compiler is Go (`packages/houdini-core/`).

| Dimension | Houdini (artifact/cache model) | gql.tada (type-level) | codegen client preset |
| --- | --- | --- | --- |
| **Where types come from** | Build-time compiler emits one artifact per document containing `raw`, `hash`, `selection`, `rootType` *and* the types: `$artifact`, `$result`, `$input`, `$data` (`packages/houdini-core/plugin/documents/artifacts/typescript/documents.go`). Types derived from schema + flattened, unmasked selection. | No per-document files. Types computed in the type checker: `tokenize` → `parseDocument` → `getDocumentType` against the `graphql-env.d.ts` introspection *type* (`src/tokenizer.ts`, `src/parser.ts`, `src/selection.ts`). Optional `turbo` cache of pre-evaluated types (`cli-utils/.../turbo/`). | Build-time codegen writes `graphql.ts` types (`export type FooQuery = {...}`), a `gql.ts` string→document-overload map, and `fragment-masking.ts`. |
| **Masking enforcement** | **Runtime + types.** The mask is a real property: `export const fragmentKey = ' $fragments'` (`packages/houdini/src/runtime/types.ts:377`). Query results carry `{[fragmentKey]: {loading, values: {FragName: {parent, variables}}}}` (`runtime/cache/index.ts:1199-1218`); the child's store re-reads through the cache with the fragment's own selection (`houdini-svelte/runtime/stores/fragment.ts:128-152`: `cache.read({ selection: this.artifact.selection, parent, variables, loading })`). Unselected fields are genuinely absent at runtime. Opt-outs: `@mask_disable` / `@mask_enable` on spreads (compiler: `packages/houdini-core/plugin/documents/artifacts/typescript/masking_test.go`). | **Type only, hard brand.** `FragmentOf<T>` = `{[$tada.fragmentRefs]: {Name: OnType}}` with a required `unique symbol` key (`src/namespace.ts:82-91`), so arbitrary objects are not assignable. `readFragment` is identity (`src/api.ts:600-602`); no runtime marker. Opt-out: `@_unmask` on the fragment or `disableMasking: true` globally. | **Type only, weak brand.** Parent type hides fields behind `{ ' $fragmentRefs'?: { 'FooFragment': FooFragment } }`; `FragmentType<T>` = `{ ' $fragmentRefs'?: { [key in TKey]: TType } }` — all-optional, so `{}` is assignable. `useFragment` is `return fragmentType as any;`. Opt-outs: none (only `inlineFragmentTypes: 'combine'` globally, or turning `fragmentMasking` off). |
| **Fragment arguments** | Yes. Build-time clone: `newFragmentName = fragmentName + "_" + murmurHash(json(args))` (`packages/houdini-core/plugin/fragmentArguments/transform.go:382-389`); values travel via the spread's `@with` and are recorded as `fragments.<Name>.arguments` in the parent artifact's selection and in the cache's ` $fragments`. | **No.** `takeFragmentDefinition` has no variable-definitions slot (`src/parser.ts:315-336`); `getVariablesType` only reads definition[0] (`src/variables.ts:113-116`). Fragments may only use the operation's variables. | No (GraphQL-level; fragments are concatenated into the operation). |
| **Colocation in components** | Fragment lives next to the component and is passed as the `graphql()` argument; the Vite transform replaces the tag with `new <Name>Store()` at build time (`houdini-svelte/package/vite/transform/tags.ts:12-28`), so no document text ships. | Fragment is a `graphql()` value in the module, composed by passing `[fragments]` to the parent's `graphql()` call; the tag still runs at runtime. Colocation mistakes are caught by the `52003` "unused co-located fragment" diagnostic. | Fragment + `graphql(/* GraphQL */ \`...\`)` in the component file; codegen scans files and maps each source string to a document via `gql.ts` overloads. `options.plugins[].babelOptimizerPlugin` / SWC plugin can rewrite tags to artifact imports (extra opt-in). |
| **Pagination on fragments** | Yes. `@paginate` generates a companion query artifact `<Name>_Pagination_Query` (`plugins/graphql/conventions.go:87`, `packages/houdini-core/plugin/lists/paginationDocuments.go`); the fragment artifact's `refetch` holds `{path, method, pageSize, targetType, mode, direction}` (`src/runtime/types.ts:150-160`); `pageInfo` is `extractPageInfo(data, refetch.path)` and `paginatedFragment()` exposes `fetch`/`loadNextPage`/`loadPreviousPage`. | No. Pagination is whatever your client offers; the mask is a plain type. | No. `useFragment` returns static data; pagination is the client's concern (Apollo/urql). |
| **Subscription / reactivity** | Yes, per fragment. `FragmentStore.get` subscribes to the cache for the record IDs behind the mask (`store.observer.send({variables, setup: true, stuff: {parentID: parent}})`, `stores/fragment.ts:154-166`), handled by the fragment runtime plugin which subscribes to `cache.subscribe(...)` and resolves on updates. Parent writes flow down with no prop drilling; the Svelte store is `derived([store], ([$store]) => $store.data).subscribe`. | None. `readFragment` is a pure identity function; reactivity is the client's (e.g. urql/`@urql/vue` re-renders the whole query). | None (same). |
| **Build-time cost** | Compiler parses/validates/flattens/hashes every document and emits artifacts + types. Cost is O(documents) at build, ~0 at runtime; on main the compiler is a Go WASI binary the Vite plugin spawns. | Type-level parse per document per type-check, in the editor and in CI; mitigated only by the `turbo` type cache. Docs: "over time type checking will get slower and slower as your codebase grows" (`website/get-started/workflows.md:228-236`). | Codegen pass over all documents; emits one big `graphql.ts` (and `gql.ts`) which grows with the document count; type-checking the generated types is cheap. |
| **DX** | Best runtime behavior, most machinery; Svelte/React bindings; editor support via LSP; masking failures show up as missing data at runtime (plus generated types). | Excellent editor DX inside `.ts`/`.tsx`: completions, hovers, diagnostics, rename, "extract fragment", usage checks; `@_unmask` lets you migrate incrementally. `.vue` editor support: none. | Familiar to Apollo/urql users; masking is a convention you must not defeat with casts; `getFragmentData` rename for non-React; no fragment-level type-checking of imports beyond the generated types. |

---

## E. RECOMMENDATIONS for our Vue client

Our constraints: compiler-first with artifact files at build time (Houdini model, `packages/core` emits IR +
artifacts; `packages/vite` extracts documents from `.vue`/`.ts`), excellent TS inference, **true runtime
masking**. That combination rules out copying gql.tada's central trick and makes the Houdini model the base.

**1. Adopt Houdini's artifact + cache-read masking as the core, and make the mask a real runtime value.**
Emit per-document artifacts containing `name`, `kind`, `hash`, `raw`, `rootType`, and a normalized `selection`
tree (fields by alias with type refs, plus a `fragments` map with per-fragment arguments), and generate the
TypeScript types from schema + selection at build time. A fragment spread then yields, in the parent's result
type, a ref object rather than the child's fields, and `useFragment(ref)` reads through our cache with the
fragment's own selection. This is the only one of the three designs that satisfies "true runtime masking", and
it also gives per-fragment reactivity for free.

**2. Adopt gql.tada's hard brand, not codegen's optional-property brand, for the ref type on the prop boundary.**
Use a required brand keyed by a non-exported symbol (`declare const fragmentRef: unique symbol;
type FragmentRef<Name, Data> = { readonly [fragmentRef]: { name: Name; data: Data } }` or the Houdini-style
`' $fragments'` string key if we need SSR serializability — see risk 6.2). Reason: codegen's
`{ ' $fragmentRefs'?: ... }` is satisfied by `{}`, so nothing stops a caller from passing raw query data and
unmasking it; a required key makes "this prop must come from a spread of this fragment" a compile error. Type
the read with the same conditional/overload tricks gql.tada uses so nullability and arrays pass through:

```ts
function useFragment<D, T extends FragmentRef<any, D> | null | undefined>(frag: FragmentDoc<D>, ref: T): Unwrap<T>;
```

**3. Support fragment arguments at build time, Houdini-style, not at runtime.**
Clone `<Name>_<hash(args)>` per argument scope and record the values on the spread (`fragments.<Name>.arguments`),
because the cache key and the artifact hash must both reflect the arguments. gql.tada cannot do fragment
arguments at all (parser has no slot) and codegen has no notion of them; since we already run a compiler, this
is nearly free and it is what makes `@paginate`/`@refetchable` on fragments coherent.

**4. Steal three cheap gql.tada ideas.**
(a) A single generated schema typing file with declaration merging for schema + scalars
(`graphql-env.d.ts` + `declare module`), so user code has one stable import and scalars are configurable at one
place. (b) The colocated-fragment import diagnostic (`52003`): warn when a file imports a component but not the
fragment it spreads. That is the single highest-value DX check for a fragment-first library and it is a small
AST walk. (c) `@_unmask`-style incremental migration: provide an explicit escape hatch so adopters are not
forced to adopt masking everywhere on day one, but scope it to spreads (`@mask_disable` on the spread, as
Houdini does) rather than to fragment definitions, because spread-level opt-out reads better in review and does
not silently unmask every use site.

**5. Steal the Volar virtual-file trampoline for `.vue` type checking, and the `graphql()` tag erasure from
Houdini's Vite transform.** For editor/CLI checking of `.vue` files: build a Volar plugin over
`@vue/language-core` that returns the `script_*` virtual code with mappings (the trick in
`gql-tada/packages/vue-support/src/index.ts:107-134`) and reuse `@volar/source-map` to map diagnostics back to
the SFC. Budget for the API churn: gql.tada needs three-way fallbacks for renamed exports, and it *still* only
gets CLI checking, not editor support. In parallel, do what Houdini does at build time: rewrite the `graphql()`
call into an artifact/store import (`new <Name>Store()`), so no document text and no `graphql()` implementation
ship to the browser. The compiler must also scan `<template>` for fragment usage, which neither tool does.

**6. Avoid:**
* **Type-level document parsing as the primary mechanism** (gql.tada's `parseDocument`). We already pay for a
  compiler; re-deriving every document's type in the checker duplicates that work, makes editor latency
  proportional to document count, and cannot produce a runtime selection tree, which is exactly what runtime
  masking and cache writes need. Reuse the *shape* of their type API (`ResultOf`, `VariablesOf`, `FragmentOf`)
  but not the implementation.
* **Masking as a type-only convention** (both gql.tada and codegen). Our differentiator is Houdini-style runtime
  masking; if `useFragment` is identity we are strictly worse than the alternatives because we would also carry
  a compiler.
* **Per-document typegen files** (codegen's `graphql.ts` mega-file, or one `.d.ts` per document). One artifact
  per document with `raw` + `selection` + types co-located (Houdini main's `.ts` artifact) tree-shakes better and
  keeps HMR scoped to the document that changed.
* **A `maskingType`/`autoUnmask` option surface.** Neither exists in codegen; do not invent it. Masking is
  either on or globally off, with per-spread opt-out.

**7. Pagination and reactivity, decisively.** Generate a companion `<Name>_Pagination_Query` artifact for
`@paginate`d fragment fields and store `{path, method, pageSize}` on the fragment artifact, exactly as Houdini
does — with a cache-backed store this is a small amount of runtime, and it is impossible for a type-only design
to offer. Make `useFragment(ref)` return a Vue `ComputedRef`-like readonly that subscribes to the cache
subscription for the fragment's record IDs, so a mutation that writes a record re-renders every component that
reads it, with no prop drilling.

---

## F. Risks / unknowns

1. **Editor support in `.vue` is the hardest unsolved part, and gql.tada is the cautionary tale.** Its TS plugin
   explicitly does not run in SFCs; only the CLI `check`/`turbo`/`scan` commands do, via
   `@gql.tada/vue-support`, and the CLI labels that support experimental. We should plan for: (a) our own TS
   language-service plugin that consumes virtual `*.vue.ts` code produced by Vue language tools takeover, and
   (b) a CLI `check` command as the guaranteed fallback. **[UNVERIFIED]** whether Vue's VSCode extension supplies
   `*.vue.ts` virtual files to arbitrary tsserver plugins in a way we can rely on; no source in either repo
   settles this.
2. **`@vue/language-core` API instability.** gql.tada's shims (`VueGeneratedCode`, `getBasePlugins`,
   `getDefaultVueLanguagePlugins`, `getDefaultCompilerOptions`) prove the churn is real. Pin a supported range
   and fail loudly (their `check()` pattern) rather than silently returning no virtual code.
3. **Runtime mask representation vs SSR serialization.** A `unique symbol` brand (gql.tada) is the strongest
   compile-time guarantee but is not serializable; a string key (`' $fragments'`, Houdini) survives
   `JSON.stringify`. If we dehydrate the cache/refs for SSR we need the string form, which weakens the brand
   slightly (a hand-written object literal could forge it). Decide deliberately; do not ship a symbol-keyed ref
   that breaks hydration.
4. **Reading through the cache means the mask only exists once the cache is populated.** Houdini guards this
   (`if (loading || (initialValue && parent && isBrowser))`), and warns when a parent record lacks the fragment.
   We need the same guard plus a defined behavior for SSR/`loading` states, otherwise `useFragment` returns
   `undefined` in exactly the cases users hit first (nested fragment during a deferred/partial load).
5. **Fragment argument cloning can explode names and hashes.** Houdini mints `Name_<murmurHash>` per distinct
   argument scope; persisted documents and `raw` text change per scope. We need a stable hash (and to keep the
   original fragment name for diagnostics) or persisted-document registration churns.
6. **The compiler must find fragments used only in `<template>`.** gql.tada's Vue transform returns only the
   `script_*` block; Houdini's tag erasure works on scripts. If a `.vue` file spreads a fragment from the
   template (or via a scoped slot), a script-only scan silently under-fetches. Untested anywhere in the source
   we read.
7. **Build-vs-editor consistency.** Houdini moved its compiler from TS to Go/WASI; we are writing TS. Artifact
   emission must be identical between the Vite plugin (dev/HMR) and the CLI (CI/persisted manifests), and the
   `graphql-env`-style file must be written atomically — gql.tada writes a `.tmp` sibling then renames and
   touches mtime because multiple plugin instances can target the same file
   (`graphqlsp/.../graphql/getSchema.ts:55-85`).
8. **Deleted/unused fragments.** Colocation creates dead fragments when components die. gql.tada has both an
   unused-colocated-fragment diagnostic and an "extract fragment" refactor; we should ship the diagnostic at
   minimum, and mark it as planned rather than assume it is cheap.
9. **`@defer`/`@stream`.** codegen has real support (`__meta__.deferredFields` + `isFragmentReady` +
   `Incremental<T>`), Houdini has `@loading` and partial data. If our artifacts support `@defer` later, the mask
   ref must be allowed to exist while the fragment's fields are not yet in the cache, which changes the
   `useFragment` return type. Decide now whether `useFragment` can return a partial/loading state, or the type
   API will need a breaking change.

---

## Appendix: primary files read

gql.tada: `src/api.ts`, `src/namespace.ts`, `src/selection.ts`, `src/parser.ts`, `src/tokenizer.ts`,
`src/variables.ts`, `src/introspection.ts`, `src/utils.ts`, `src/testing.ts`, `src/ts-plugin/index.ts`;
`packages/internal/src/introspection/{output,preprocess}.ts`;
`packages/cli-utils/src/ts/{transformers,factory,mapping}.ts`, `packages/cli-utils/src/commands/{check,turbo}/*`;
`packages/vue-support/src/{index,types}.ts`; `examples/example-pokemon-vue/**`;
`website/get-started/{installation,workflows}.md`, `website/guides/{fragment-colocation,persisted-documents,typed-documents}.md`,
`website/reference/config-format.md`.

graphqlsp: `packages/graphqlsp/src/index.ts`, `graphql/getSchema.ts`, `diagnostics.ts`, `checkImports.ts`,
`persisted.ts`, `ast/{templates,resolve}.ts`.

graphql-code-generator: `packages/presets/client/src/{index,fragment-masking-plugin}.ts`,
`packages/plugins/other/visitor-plugin-common/src/{client-side-base-visitor,selection-set-to-object}.ts`,
`packages/plugins/typescript/typed-document-node/src/visitor.ts`,
`packages/presets/client/tests/{client-preset,client-preset.fragment-masking}.spec.ts`,
`website/content/plugins/presets/preset-client.mdx`.

Houdini: `packages/houdini/src/runtime/types.ts`, `runtime/cache/index.ts`,
`packages/houdini-svelte/runtime/stores/fragment.ts`, `houdini-svelte/runtime/fragments.ts`,
`houdini-svelte/package/vite/transform/tags.ts`, `packages/houdini-core/plugin/documents/artifacts/**`,
`packages/houdini-core/plugin/fragmentArguments/transform.go`.
