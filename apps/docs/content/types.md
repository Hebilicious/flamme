---
title: "Types"
group: "Core concepts"
order: 3
slug: "types"
---

# Types

A compiled document is also a TypeScript module. The compiler parses the document once, flattens its selection against the schema, and writes the result as ordinary type declarations beside the runtime artifact. Nothing re-parses the document inside the checker: the type a component sees is the bytes the compiler wrote, in the file the component imports.

## Where each type comes from

Everything below is written into `.flamme/`, which is gitignored and rebuilt on every codegen run.

| File                             | What it declares                                                                                                                                                                                                                                                                                                  |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `artifacts/<Name>.ts`            | One operation: `<Name>$result`, `<Name>$input`, `<Name>$unmasked`, `<Name>$optimistic` (mutations), `<Name>$artifact`, the `<Name>` handle, and the `is<Label>Ready` and `has<Label>` predicates when the document defers.                                                                                        |
| `artifacts/<Name>.ts` (fragment) | `<Name>$data`, `<Name>$key`, `<Name>$artifact` and the `<Name>` handle.                                                                                                                                                                                                                                           |
| `graphql/enums.ts`               | `<Enum>$options`, the union of an enum's values.                                                                                                                                                                                                                                                                  |
| `graphql/inputs.ts`              | One interface per input object, `readonly` fields, `?` where the schema is nullable.                                                                                                                                                                                                                              |
| `index.ts`                       | The `$flamme` barrel. Per document it re-exports the `<Name>` handle as a value and, as types, `<Name>$result`, `<Name>$input` and `<Name>$unmasked` for an operation (or `<Name>$data` and `<Name>$key` for a fragment), plus `<Name>$artifact` for both. It also carries `DocumentMap` for the `graphql()` tag. |
| `ambient.d.ts`                   | One `declare module '*/<Name>.gql'` per document, so importing a document file is typed.                                                                                                                                                                                                                          |
| `props.ts`                       | `<Name>Prop` and `is<Name>Key` per fragment, for `defineProps()`.                                                                                                                                                                                                                                                 |
| `runtime/index.ts`               | A re-export of `@flamme-graphql/runtime` plus the project's `cacheKeys` and `defaultKeys`.                                                                                                                                                                                                                        |
| `tsconfig.json`                  | The `$flamme` paths, the strict flags, and the include list that puts the tree in the program.                                                                                                                                                                                                                    |

Types are per document and per fragment. The tree holds one module per document rather than a shared `graphql.ts`, so a type change stays scoped to the file that caused it. The barrel re-exports only the names above, so `<Name>$optimistic`, `is<Label>Ready` and `has<Label>` are reached through `$flamme/artifacts/<Name>`.

## A compiled operation

`Info` is the Pokedex page query. Its artifact module declares the types below. A component gets `Info$result`, `Info$input`, `Info$unmasked`, `Info$artifact` and the `Info` handle through `$flamme`, and imports `isEvolutionChainReady` and `hasEvolutionChain` from `$flamme/artifacts/Info`:

```ts:.flamme/artifacts/Info.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
// source: src/pages/[[id]]/+page.gql
import type { Artifact, FragmentRef, LoadingType, Incremental, QueryResult } from '@flamme-graphql/runtime'
import type { Type$options } from '../graphql/enums'

const artifact = {
    "name": "Info",
    "kind": "query",
    "hash": "97a269a62aa1c2118c59ed0009e56e1dcd686a89efe354e93194349d09842de2",
    "raw": `query Info($id: Int! = 1, $first: Int = 1, $after: String, $last: Int, $before: String) { … }`,
    // …selection, input, refetch, policy
} as const

export type Info$artifact = typeof artifact

/** Runtime handle for `Info`. This is what a `.gql` import or the generated barrel yields. */
export type Info = Artifact<'query', Info$result, Info$input, never>

export type Info$result = {
	readonly species: {
		readonly id: number;
		readonly pokedexNumber: number;
		readonly name: string;
		readonly flavor_text: string;
		readonly favorite: boolean;
		// …evolution_chain, moves, the " $fragments" marker
		readonly " $loadingFrame"?: undefined;
	} | null;
} | {
	// …the loading frame: every leaf is `LoadingType`, `" $loadingFrame": true`
};

export type Info$input = {
	readonly after?: string | null;
	readonly before?: string | null;
	readonly first?: number | null;
	readonly id?: number;
	readonly last?: number | null;
};

export type Info$unmasked = {
	readonly species: {
		readonly __typename: "Species";
		readonly id: number;
		readonly pokedexNumber: number;
		// …every spread inlined: `SpriteInfo`'s own fields, and `sprites`
	} | null;
};
```

| Name                     | What it is                                                                                                                                                                                | Which selection it flattens                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `<Name>`                 | The handle a hook takes: `Artifact<'query', $result, $input, never>`. The default export is the same object cast to it, so the phantom members exist for inference only.                  | none: the handle carries phantom members, not fields |
| `<Name>$result`          | The masked read: the document's own visible fields, one ` $fragments` marker entry per spread, and no spread fields. Under `@loading` it is the union of the loaded object and its frame. | the masked flatten                                   |
| `<Name>$unmasked`        | The same selection with every spread inlined and `__typename` present with a literal type. This is what a component reads when it must see through masking.                               | the unmasked flatten                                 |
| `<Name>$input`           | The variables object. A non-null variable with no default is required; everything else is optional, and a nullable variable is `T \| null`.                                               | the variable definitions                             |
| `<Name>$optimistic`      | Mutations only: the same result with every leaf optional, recursively.                                                                                                                    | the masked flatten                                   |
| `<Name>$artifact`        | `typeof artifact`, so `name` and `hash` are literal types the runtime can match on.                                                                                                       | the artifact literal                                 |
| `is<Label>Ready(result)` | `true` once the incremental data for a `@defer`/`@stream` label has been merged.                                                                                                          | the artifact's `deferred` list                       |
| `has<Label>(value)`      | The value predicate: proves the deferred keys are present and narrows `Incremental<T>` to the loaded shape.                                                                               | the deferred target's keys                           |

## Nullability, `@required`, `@include` and `@skip`

A field's generated property follows the schema unless the document overrides it:

| Written in the document             | Generated property                                     | Why                                                                   |
| ----------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------- |
| `tag: String`                       | `readonly tag: string \| null`                         | the schema type is nullable                                           |
| `tag: String!`                      | `readonly tag: string`                                 | the schema type is non-null                                           |
| `tag @include(if: $withTag)`        | `readonly tag?: string \| null`                        | the directive can remove the field from the selection                 |
| `tag @skip(if: $skipTag)`           | `readonly tag?: string \| null`                        | the same rule, from the other directive                               |
| `tag @required` on a nullable field | `readonly tag: string`, and the parent gains `\| null` | the null the field may still produce at runtime bubbles to its parent |

`@required` covers a nullable field the server always fills. The runtime can still return null for it, and that null moves up to the parent instead of hiding behind a non-null type at the leaf.

## A fragment

A fragment declares two names and a handle. The types are the contract between the component that declares the fragment and the one that spreads it:

```ts:.flamme/artifacts/SpriteInfo.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
export type SpriteInfo$key = {
	readonly " $fragments": {
		readonly SpriteInfo: FragmentRef;
	};
};

/** The fragment's own view: what the component that declares it may read. */
export type SpriteInfo$data = {
	readonly id: LoadingType | number;
	readonly name: LoadingType | string;
	readonly sprites: {
		readonly front: LoadingType | string;
	};
	readonly " $loadingFrame"?: undefined;
};

export type SpriteInfo = Artifact<'fragment', SpriteInfo$data, never, SpriteInfo$key>
```

| Name                        | What it is                                                                                                                                                                                                                                                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<Name>$data`               | The fragment's own masked selection: what the declaring component may read. A leaf under `@loading` is `LoadingType \| T`.                                                                                                                                                                                             |
| `<Name>$key`                | The marker a parent must carry to hand this fragment to a child: a plain object shape with one entry per fragment in the closure, not a conditional or mapped type. `defineProps<{ species: SpriteInfo$key }>()` resolves it through a fixed node set, which is why the shape is spelled out.                          |
| `<Name>Prop`, `is<Name>Key` | `props.ts`: the same `$key` through Vue's `PropType`, plus a real `validator` that accepts a `{ parent, variables }` reference and rejects `null`, a plain object and a marker for another fragment. For the example fragment those are `SpriteInfoProp` and `isSpriteInfoKey`, used as `defineProps(SpriteInfoProp)`. |
| `ArtifactKey<A>`            | The generic form of `$key`, for code generic over an artifact. `ArtifactData<A>` and `ArtifactInput<A>` do the same for `$result`/`$data` and `$input`.                                                                                                                                                                |

The marker is structural: a cached read writes `{ parent, variables }` under the fragment's name, so a `$key` value resolves at runtime and `{}` does not typecheck. A hand-built object with the right field names is rejected, because it carries no reference for the child to read.

## Which name to import

| You are writing                                | Import                         | From                       |
| ---------------------------------------------- | ------------------------------ | -------------------------- |
| a component that reads a page document         | `<Name>$result`                | `$flamme`                  |
| a component that must see through every spread | `<Name>$unmasked`              | `$flamme`                  |
| variables for `client.query`                   | `<Name>$input`                 | `$flamme`                  |
| an optimistic payload for a mutation           | `<Name>$optimistic`            | `$flamme/artifacts/<Name>` |
| a fragment prop                                | `<Name>$key`                   | `$flamme`                  |
| the fragment's own fields                      | `<Name>$data`                  | `$flamme`                  |
| `defineProps(SpriteInfoProp)`                  | `<Name>Prop`, `is<Name>Key`    | `$flamme/props`            |
| the deferred predicates                        | `is<Label>Ready`, `has<Label>` | `$flamme/artifacts/<Name>` |
| `name` and `hash` as literal types             | `<Name>$artifact`              | `$flamme`                  |

## How the checker sees the tree

`.flamme/tsconfig.json` declares `$flamme` as a path alias and lists the generated tree in `include`, and the application's `tsconfig.json` extends it. That is the whole wiring: no editor plugin, and no `types` entry.

| Surface                                      | How it is typed                                                                                                                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `graphql(\`query Info…\`)`                   | The generated `DocumentMap` in `.flamme/index.ts`, keyed by the exact source string. A string that is not a key resolves to an overload that returns `never`, so there is no `any` escape. |
| `import Info from './Info.gql'`              | The per-basename `declare module '*/Info.gql'` in `.flamme/ambient.d.ts`.                                                                                                                  |
| `import { Info } from '$flamme'`             | The barrel re-exports each document as a value and the types listed above.                                                                                                                 |
| `defineProps<{ species: SpriteInfo$key }>()` | The plain `$key` object shape, which the SFC compiler can resolve. `vue-tsc` checks the type; `props.ts` carries the runtime validator.                                                    |

The generated types are ordinary TypeScript, which makes `vue-tsc` the type authority for a Flamme project: it checks the generated tree and every read site, and a masked read or a wrong prop fails there instead of surfacing at runtime.

::: note
`@flamme-graphql/runtime` owns the types every artifact refers to (`Artifact`, `ArtifactData`, `ArtifactInput`, `ArtifactKey`, `FragmentRef`, `Incremental`, `LoadingType`, `QueryResult`). A generated module imports them from the real specifier and never re-declares them.
:::

## A masked read is a build error

A component that reads a field its fragment does not name does not compile. Lifting the mask is a fragment change, not a cast: add the field to the fragment that owns it, or read it through the component that declares it ([Fragments](/fragments)). The proof reports the compiled selections (which fields the child may read, and which it may not) and points at the `@ts-expect-error` line in `test/types.test-d.ts` that `vue-tsc` checks. An unused `@ts-expect-error` is itself an error, so the claim fails the build the moment the masked read stops being one.

```proof
id: vue-tsc-rejects-masked-field
claim: Reading a field the fragment does not name is a type error, and the build stops.
check: masked-read-is-compile-error
expected: The compiled selections show which fields the child may not read, and the masked read is a checked type error rather than a runtime surprise.
```

## How a schema shape becomes a TypeScript shape

| Written in the schema or document | Generated                                                                                                                                                                                                                   |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An enum                           | `<Enum>$options` in `graphql/enums.ts`, a union of string literals.                                                                                                                                                         |
| An input object                   | One interface in `graphql/inputs.ts`, `readonly` fields, `?` where the schema is nullable.                                                                                                                                  |
| A union or an interface           | A total discriminated union over `__typename` with an explicit `"%other"` branch, so `switch (value.__typename)` is exhaustive with no `default` and a new schema type lands in `%other` instead of breaking the component. |
| A custom scalar                   | The `scalars` table in `flamme.config.ts`, applied once when the type is emitted. An unconfigured custom scalar is `unknown`, never `any`.                                                                                  |
| An alias                          | The response key is the property, and an alias never changes which schema field is selected.                                                                                                                                |
| `@defer` or `@stream`             | Optional fields plus `is<Label>Ready(result)` and `has<Label>(value)` over `Incremental<T>` from `@flamme-graphql/runtime`.                                                                                                 |

One diagnostic sits beside the types rather than in them: `FLM1031` is the deprecation warning. The compiler runs `NoDeprecatedCustomRule` over the same document it validates, reports the rule's own message at the field, argument or enum value, and never fails the run for it. A schema that declares deprecated members is still buildable, so the warning lands in the `--json` record and the exit code stays `0`.

## Where to read next

- [Core concepts](/concepts) for the document, the artifact and the compiled selection.
- [Fragments](/fragments) for the masking model the `$key`/`$data` split enforces.
- [Errors](/errors) for every `FLMxxxx` code and the runtime error classes.
- [For agents and CI](/agents-and-ci) for the two-command loop with no editor open.
