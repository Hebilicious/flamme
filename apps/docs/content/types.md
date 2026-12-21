---
title: "Types"
group: "Core concepts"
order: 3
slug: "types"
---

# Types

Flamme types GraphQL documents directly inside TypeScript 7.1 through `@flamme-graphql/content-mapper` (backed by the native Rust compiler) or through materialized TypeScript modules under `.flamme/`. Every `.gql`/`.graphql` file exports its typed artifact handle, `$result`, `$input`, `$unmasked`, `$optimistic` (mutations), `$data`, `$key` (fragments), and `@defer`/`@stream` readiness helpers directly, with zero manual codegen before normal development.

## TypeScript 7.1 Content Mapper

Register `@flamme-graphql/content-mapper` alongside `@vue/content-mapper` in `tsconfig.json` and run `tsc --runExternalCode --noEmit`:

```json:tsconfig.json
{
  "contentMappers": [
    {
      "package": "@vue/content-mapper",
      "extensions": [".vue"],
      "options": {
        "plugins": [
          {
            "name": "@flamme-graphql/content-mapper/vue-plugin",
            "schema": "./schema.graphql"
          }
        ]
      }
    },
    { "package": "@flamme-graphql/content-mapper", "extensions": [".gql", ".graphql"] }
  ],
  "include": ["schema.graphql", "src/**/*.gql", "src/**/*.ts", "src/**/*.vue"]
}
```

- Direct `.gql` imports (`import SpriteInfo, { type SpriteInfo$key } from './SpriteInfo.gql'`) and schema enum/input imports (`import type { ElementType } from './schema.graphql'`) resolve in memory with full UTF-16 span maps for Go-to-Definition, Find References, and Rename.
- `<fragment lang="graphql">` (or `lang="gql"`) blocks inside `.vue` files are typed natively by `@flamme-graphql/content-mapper/vue-plugin`: a pure `@vue/content-mapper` codegen plugin that projects fragment selections directly against `__FlammeSchema` from `schema.graphql` with zero filesystem reads, declares `<Name>`, `<Name>$data`, and `<Name>$key` in component scope, and registers the fragment in `FlammeFragmentRegistry` so parent `.gql` spreads stay strictly checked.
- For Vue `defineProps`, use `fragmentProp(SpriteInfo)` or `fragmentProp(SpriteInfo, { nullable: true })` from `@flamme-graphql/vue` so `@vue/compiler-sfc` preserves runtime `Object` validation without reading external `.d.gql.ts` files.
- For tooling that cannot run TS 7.1 content mappers yet, run `flamme generate --declarations` to emit `*.d.gql.ts` / `*.d.graphql.ts` (`allowArbitraryExtensions`) sidecars from the same Rust emitter, or `flamme generate` to materialize `.flamme/`.

## Generated type files

Everything lives in `.flamme/` (gitignored and regenerated on every build):

| Generated file                    | Types and exports                                                                                                                                                                       |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `artifacts/<Name>.ts` (operation) | `<Name>` handle, `<Name>$result`, `<Name>$input`, `<Name>$unmasked`, `<Name>$optimistic` (mutations), `<Name>$artifact`, plus `is<Label>Ready` and `has<Label>` for `@defer`/`@stream`. |
| `artifacts/<Name>.ts` (fragment)  | `<Name>` handle, `<Name>$data`, `<Name>$key`, `<Name>$artifact`.                                                                                                                        |
| `graphql/enums.ts`                | `<Enum>$options` string-literal union for every GraphQL enum.                                                                                                                           |
| `graphql/inputs.ts`               | Readonly TypeScript interface for every GraphQL input object (`?` on nullable fields).                                                                                                  |
| `index.ts`                        | Optional `$flamme` barrel when materialized via `flamme generate`: re-exports document values, `$result`, `$input`, `$unmasked`, `$data`, `$key`, `$artifact`, and `DocumentMap`.       |
| `ambient.d.ts`                    | `declare module` entries for configured document extensions (`.gql` and `.graphql` by default) when using materialized mode instead of content mappers.                                 |
| `props.ts`                        | `<Name>Prop` and `is<Name>Key` runtime prop helpers (in content-mapper mode, prefer `fragmentProp(Doc)` from `@flamme-graphql/vue`).                                                    |
| `runtime/index.ts`                | Re-exports `@flamme-graphql/runtime` alongside your generated `cacheKeys`, `defaultKeys`, and `scalars` (virtualized as `virtual:flamme/runtime` in Vite).                              |
| `tsconfig.json`                   | Optional path aliases and `include` paths when materializing `.flamme/`.                                                                                                                |

Because each document gets its own file instead of one giant `graphql.ts`, editing a query only invalidates the TypeScript module for that document.

## Operation types

Here is an excerpt of a compiled query artifact (`.flamme/artifacts/Info.ts`):

```ts:.flamme/artifacts/Info.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
// source: src/pages/[[id]]/+page.gql
import type { Artifact, FragmentRef, LoadingType, Incremental, QueryResult } from '@flamme-graphql/runtime';
import type { Type$options } from '../graphql/enums';

const artifact = {
  name: 'Info',
  kind: 'query',
  hash: '97a269a62aa1c2118c59ed0009e56e1dcd686a89efe354e93194349d09842de2',
  raw: `query Info($id: Int! = 1, $first: Int = 1, $after: String, $last: Int, $before: String) { ... }`,
  // ...selection, input, refetch, policy
} as const;

export type Info$artifact = typeof artifact;
export type Info = Artifact<'query', Info$result, Info$input, never>;

export type Info$result =
  | {
      readonly species: {
        readonly id: number;
        readonly pokedexNumber: number;
        readonly name: string;
        readonly flavor_text: string;
        readonly favorite: boolean;
        // ...evolution_chain, moves, " $fragments" marker
        readonly ' $loadingFrame'?: undefined;
      } | null;
    }
  | {
      // Loading frame branch when @loading is used: leaves are LoadingType, " $loadingFrame": true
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
    readonly __typename: 'Species';
    readonly id: number;
    readonly pokedexNumber: number;
    // ...every spread inlined, including SpriteInfo's fields
  } | null;
};
```

| Type / helper            | What it represents                                                                                                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<Name>`                 | Typed artifact handle (`Artifact<'query', $result, $input, never>`). Phantom properties drive composable type inference with zero runtime overhead.                     |
| `<Name>$result`          | Masked query/mutation/subscription result: only visible fields plus ` $fragments` markers. Includes a loading-frame union branch when `@loading` is active.             |
| `<Name>$unmasked`        | Full flattened result with all spread fragments inlined and literal `__typename` fields. Useful for tests, fixtures, or code that intentionally inspects unmasked data. |
| `<Name>$input`           | Operation variables. Non-null variables without defaults are required; everything else is optional, with nullable variables typed `T \| null`.                          |
| `<Name>$optimistic`      | Mutations only: recursive partial shape of `$result` for optimistic payloads.                                                                                           |
| `<Name>$artifact`        | `typeof artifact`, preserving literal `name` and `hash` types.                                                                                                          |
| `is<Label>Ready(result)` | Returns `true` once the `@defer`/`@stream` payload for `Label` has merged into the cache.                                                                               |
| `has<Label>(value)`      | Type guard narrowing an `Incremental<T>` value to prove deferred fields are present.                                                                                    |

## Fragment types

Each fragment generates a `<Name>$key` (the masked prop type parents pass down) and a `<Name>$data` (the fields the child component reads):

```ts:.flamme/artifacts/SpriteInfo.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
export type SpriteInfo$key = {
  readonly ' $fragments': {
    readonly SpriteInfo: FragmentRef;
  };
};

export type SpriteInfo$data = {
  readonly id: LoadingType | number;
  readonly name: LoadingType | string;
  readonly sprites: {
    readonly front: LoadingType | string;
  };
  readonly ' $loadingFrame'?: undefined;
};

export type SpriteInfo = Artifact<'fragment', SpriteInfo$data, never, SpriteInfo$key>;
```

- **`<Name>$key`** is deliberately emitted as a plain object shape rather than a conditional or mapped type so Vue's `defineProps<{ readonly species: SpriteInfo$key }>()` resolves it cleanly without falling back to `Object` errors. Because `' $fragments'` is required, `{}` and plain lookalike objects fail type checking.
- **`<Name>$data`** lists only the fields the fragment selected (plus `LoadingType` unions when `@loading` is enabled).
- **`fragmentProp(SpriteInfo)`** (from `@flamme-graphql/vue`) builds a Vue runtime prop descriptor with `type: Object` and a `validator` backed by `hasFragment`, and works identically in `<script setup vapor>` with `@vue/compiler-sfc` and TS 7.1 content mappers. Pass `{ nullable: true }` when the parent field is nullable.
- **`ArtifactData<A>`, `ArtifactInput<A>`, and `ArtifactKey<A>`** extract those types generically from any artifact type `A`.

## Quick import cheat sheet

| What you need                        | Import                                                                | From                     |
| ------------------------------------ | --------------------------------------------------------------------- | ------------------------ |
| Operation artifact or types          | `Info`, `Info$result`, `Info$input`, `Info$unmasked`, `Info$artifact` | `./+page.gql`            |
| Fragment artifact, data, or prop key | `SpriteInfo`, `SpriteInfo$data`, `SpriteInfo$key`                     | `./SpriteInfo.gql`       |
| Schema enum or input object          | `Type$options`, `MoveFilter`                                          | `./schema.graphql`       |
| `@defer` / `@stream` type guards     | `is<Label>Ready`, `has<Label>`                                        | `./MyQuery.gql`          |
| Runtime Vue prop descriptor          | `fragmentProp(SpriteInfo)`                                            | `@flamme-graphql/vue`    |
| Runtime cache keys and scalar codecs | `cacheKeys`, `defaultKeys`, `scalars`                                 | `virtual:flamme/runtime` |

## Nullability and directive modifiers

Generated properties follow your GraphQL schema nullability unless a directive changes when a field can be absent:

| GraphQL field                       | Generated TypeScript property                   | Reason                                                                          |
| ----------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------- |
| `tag: String`                       | `readonly tag: string \| null`                  | Nullable in schema.                                                             |
| `tag: String!`                      | `readonly tag: string`                          | Non-null in schema.                                                             |
| `tag @include(if: $withTag)`        | `readonly tag?: string \| null`                 | May be omitted from the selection and response.                                 |
| `tag @skip(if: $skipTag)`           | `readonly tag?: string \| null`                 | May be omitted from the selection and response.                                 |
| `tag @required` (on nullable field) | `readonly tag: string` (parent gains `\| null`) | Runtime nulls bubble up to the parent instead of hiding behind a non-null leaf. |

## How schema types map to TypeScript

| GraphQL construct    | Generated TypeScript                                                                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enum                 | `<Enum>$options` string-literal union in `.flamme/graphql/enums.ts`.                                                                                                                   |
| Input object         | Readonly interface in `.flamme/graphql/inputs.ts` (`?` for nullable fields).                                                                                                           |
| Union or interface   | Discriminated union on `__typename` with an explicit `'%other'` catch-all branch so `switch (value.__typename)` stays exhaustive and handles future schema types safely.               |
| Custom scalar        | Uses `scalars` in `flamme.config.ts` (`type`, optional `module`/`default`, and optional runtime `marshal`/`unmarshal` hooks). Unconfigured custom scalars emit `unknown`, never `any`. |
| Field alias          | Uses the alias as the property name with the underlying field's type.                                                                                                                  |
| `@defer` / `@stream` | Optional incremental fields wrapped in `Incremental<T>`, narrowed with `is<Label>Ready` and `has<Label>`.                                                                              |

Deprecated schema fields, arguments, and enum values emit compiler warning `FLM1031` (via `NoDeprecatedCustomRule`) without failing the build, so deprecations appear in `flamme check --json` while keeping exit code `0`.

## Custom scalar marshalling

Configure `marshal` and `unmarshal` per custom scalar in `flamme.config.ts` so runtime values match their generated TypeScript types automatically without manual conversion:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';

export default defineConfig({
  schemaPath: './schema.graphql',
  scalars: {
    DateTime: {
      type: 'Date',
      marshal: (value: Date) => value.toISOString(),
      unmarshal: (value: string) => new Date(value),
    },
    BigInt: {
      type: 'bigint',
      marshal: (value: bigint) => value.toString(),
      unmarshal: (value: string) => BigInt(value),
    },
  },
});
```

- **Wired into generated artifacts:** The compiler emits `export const scalars` in `.flamme/runtime/index.ts` and attaches those codecs to every generated artifact that reads or accepts a configured scalar.
- **Outbound variables (`marshal`):** `marshalInputs` converts caller-provided runtime values back into wire format across top-level variables, nested input objects, lists, and nullable fields while leaving GraphQL AST defaults intact.
- **Inbound cache reads and SSR hydration (`unmarshal`):** Cache storage keeps JSON-safe wire values so `client.serialize()`, SSR hydration snapshots, and local-first storage round-trip non-JSON types such as `Date` and `bigint` cleanly. Reads and subscriptions unmarshal values on demand and preserve object identity when the wire value has not changed.
- **Optimistic payloads:** Passing runtime values (such as a `Date` or `bigint`) in `optimistic` mutation payloads marshals them into the optimistic layer and unmarshals them back on read.
- **Runtime overrides:** Pass `scalars` to `createFlamme({ scalars })` or `createClient({ scalars })` to register or override codecs at runtime.

## How TypeScript 7.1 wires `.vue` and `.gql` together

With `@vue/content-mapper` and `@flamme-graphql/content-mapper` listed in `tsconfig.json`'s `contentMappers`, TypeScript 7.1 (`tsc --runExternalCode`) projects both `.vue` SFCs and `.gql`/`.graphql` documents into virtual TypeScript in memory:

- **Direct `.gql` imports** resolve straight through `@flamme-graphql/content-mapper` with full UTF-16 span maps for Go-to-Definition, Find References, and Rename.
- **Cross-file fragment spreads** link through global `FlammeFragmentRegistry` augmentations emitted by each fragment `.gql` file, including transitive `$fragments` propagation for nested component trees.
- **Schema types** resolve directly from `schema.graphql` (`import type { ElementType } from './schema.graphql'`).
- **External tools** that cannot yet invoke TS 7.1 content mappers can consume `flamme generate --declarations` (`*.d.gql.ts` sidecars) or `flamme generate` (`.flamme/`).

::: note Shared runtime types
Core generic types (`Artifact`, `ArtifactData`, `ArtifactInput`, `ArtifactKey`, `FragmentRef`, `Incremental`, `LoadingType`, `QueryResult`) live in `@flamme-graphql/runtime`. Mapped modules import them directly instead of duplicating them.
:::

## Masked reads fail the build

Reading a field that a fragment did not select fails `tsc --runExternalCode` before your code ever ships. To access a field, add it to the component's `.gql` fragment rather than casting around the mask ([Fragments](/fragments)).

```proof
id: vue-tsc-rejects-masked-field
claim: Reading a field outside a fragment's selection is a compile-time type error.
check: masked-read-is-compile-error
expected: The compiled selections expose only the fragment's own fields, and reading a parent-only field fails type checking under TypeScript.
```

## Next steps

- [Fragments](/fragments) for masking, `fragmentProp()`, component subfolders, and fragment arguments.
- [Core concepts](/concepts) for how artifacts and compiled selections work.
- [Errors](/errors) for every `FLMxxxx` diagnostic code and runtime error class.
- [For agents and CI](/agents-and-ci) for running `flamme check` and `tsc --runExternalCode` headlessly.
