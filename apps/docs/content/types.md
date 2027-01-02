---
title: "Types"
group: "Core concepts"
order: 3
slug: "types"
---

# Types

Flamme types GraphQL documents directly inside TypeScript through `@flamme-graphql/content-mapper` and `@flamme-graphql/content-mapper/vue-plugin`. Every `.gql` file and `<fragment lang="graphql">` SFC block exports its typed artifact handle alongside `$result`, `$input`, `$unmasked`, `$optimistic`, `$data`, `$key`, and `@defer`/`@stream` guards with zero codegen step before development.

## Native TypeScript content mappers

Register `@vue/content-mapper` (with Flamme's Vue plugin) and `@flamme-graphql/content-mapper` in `tsconfig.json`, then run `tsc --runExternalCode --noEmit`:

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

How the two mappers work together in memory:

- **Direct `.gql` and schema imports:** `import SpriteInfo, { type SpriteInfo$key } from './SpriteInfo.gql'` and `import type { ElementType } from './schema.graphql'` resolve in memory with full UTF-16 span maps for Go-to-Definition, Find References, and Rename.
- **Inline `<fragment lang="graphql">` blocks:** `@flamme-graphql/content-mapper/vue-plugin` projects fragment selections against `schema.graphql` inside `@vue/content-mapper`, declares `<Name>`, `<Name>$data`, and `<Name>$key` in component scope, and registers the fragment in `FlammeFragmentRegistry`.
- **Cross-file spreads:** Each fragment augments `FlammeFragmentRegistry` so parent `.gql` spreads stay strictly typed across files, including transitive nested fragments.
- **Runtime Vue props:** Use `fragmentProp(SpriteInfo)` (or `{ nullable: true }`) from `@flamme-graphql/vue` so `@vue/compiler-sfc` keeps runtime `Object` validation without external declaration sidecars.

For tools that cannot invoke content mappers yet, run `flamme generate --declarations` to emit `*.d.gql.ts` sidecars from the same Rust emitter, or `flamme generate` to materialize `.flamme/` on disk.

## Vue 3.5 and TypeScript 5.x / 6.x (`vue-tsc` / Volar)

If your project uses `vue-tsc` (v2 or v3) on TypeScript 5.x or 6.x, `@flamme-graphql/vue/volar` types `<fragment>`, `<fragment lang="graphql">`, and `<fragment lang="gql">` SFC blocks (single or multi-fragment) without TypeScript 7.1:

```json:tsconfig.json
{
  "extends": ["./.flamme/tsconfig.json"],
  "vueCompilerOptions": {
    "plugins": ["@flamme-graphql/vue/volar"]
  }
}
```

Run `flamme init` on a TS < 7.1 Vue project to configure both fields automatically, run `flamme generate` to emit `$flamme/artifacts/<Name>`, and run `vue-tsc --noEmit` to enforce fragment masking and `$key` prop checks. See [Compatibility](/compatibility) for supported Vue and TypeScript combinations.

## Quick import cheat sheet

| What you need                        | Import                                                                | From                     |
| ------------------------------------ | --------------------------------------------------------------------- | ------------------------ |
| Operation artifact or types          | `Info`, `Info$result`, `Info$input`, `Info$unmasked`, `Info$artifact` | `./+page.gql`            |
| Fragment artifact, data, or prop key | `SpriteInfo`, `SpriteInfo$data`, `SpriteInfo$key`                     | `./SpriteInfo.gql`       |
| Schema enum or input object          | `Type$options`, `MoveFilter`                                          | `./schema.graphql`       |
| `@defer` / `@stream` type guards     | `is<Label>Ready`, `has<Label>`                                        | `./MyQuery.gql`          |
| Runtime Vue prop descriptor          | `fragmentProp(SpriteInfo)`                                            | `@flamme-graphql/vue`    |
| Runtime cache keys and scalar codecs | `cacheKeys`, `defaultKeys`, `scalars`                                 | `virtual:flamme/runtime` |

::: note Shared runtime types
Generic helpers (`Artifact`, `ArtifactData`, `ArtifactInput`, `ArtifactKey`, `FragmentRef`, `Incremental`, `LoadingType`, `QueryResult`) live in `@flamme-graphql/runtime`. Mapped modules import them rather than duplicating definitions.
:::

## Operation types

Every query, mutation, or subscription exports these shapes:

```ts:Mapped types for Info (+page.gql)
export type Info = Artifact<'query', Info$result, Info$input, never>;

export type Info$result = {
  readonly species: {
    readonly id: number;
    readonly pokedexNumber: number;
    readonly name: string;
    readonly ' $fragments': { readonly SpriteInfo: FragmentRef };
  } | null;
};

export type Info$input = {
  readonly id?: number;
  readonly first?: number | null;
  readonly after?: string | null;
};

export type Info$unmasked = {
  readonly species: {
    readonly __typename: 'Species';
    readonly id: number;
    readonly pokedexNumber: number;
    readonly name: string;
    readonly sprites: { readonly front: string };
  } | null;
};
```

| Export                          | Role                                                                 |
| ------------------------------- | -------------------------------------------------------------------- |
| `<Name>`                        | Typed `Artifact` handle driving composable type inference            |
| `<Name>$result`                 | Masked result (visible fields + `$fragments`, plus `@loading` union) |
| `<Name>$unmasked`               | Flattened result with all spreads inlined and literal `__typename`   |
| `<Name>$input`                  | Operation variables (non-null without default required)              |
| `<Name>$optimistic`             | Mutations only: deep partial `$result` for optimistic payloads       |
| `<Name>$artifact`               | Literal artifact type preserving `name` and `hash`                   |
| `is<Label>Ready` / `has<Label>` | Type guards narrowing `@defer` and `@stream` incremental payloads    |

## Fragment types

Each fragment exposes `<Name>$key` (what parents pass down) and `<Name>$data` (what the child reads):

```ts:Mapped types for SpriteInfo
export type SpriteInfo$key = {
  readonly ' $fragments': {
    readonly SpriteInfo: FragmentRef;
  };
};

export type SpriteInfo$data = {
  readonly name: string;
  readonly sprites: {
    readonly front: string;
  };
};

export type SpriteInfo = Artifact<'fragment', SpriteInfo$data, never, SpriteInfo$key>;
```

`<Name>$key` is emitted as a plain object type so `{}` and plain lookalike objects fail type checking. Extract any artifact's inner types generically with `ArtifactData<A>`, `ArtifactInput<A>`, and `ArtifactKey<A>`.

## Nullability and directive modifiers

| GraphQL field                | TypeScript property                             | Rule                                      |
| ---------------------------- | ----------------------------------------------- | ----------------------------------------- |
| `tag: String`                | `readonly tag: string \| null`                  | Nullable in schema                        |
| `tag: String!`               | `readonly tag: string`                          | Non-null in schema                        |
| `tag @include(if: $withTag)` | `readonly tag?: string \| null`                 | Optional; omitted when condition is false |
| `tag @skip(if: $skipTag)`    | `readonly tag?: string \| null`                 | Optional; omitted when condition is true  |
| `tag @required`              | `readonly tag: string` (parent gains `\| null`) | Runtime nulls bubble to the parent object |

## Schema type mapping

| GraphQL construct    | TypeScript representation                                                     |
| -------------------- | ----------------------------------------------------------------------------- |
| Enum                 | String-literal union `<Enum>$options`                                         |
| Input object         | Readonly interface (`?` on nullable fields)                                   |
| Union or interface   | Discriminated `__typename` union with `'%other'` catch-all for exhaustiveness |
| Custom scalar        | Configured `scalars` type (`unknown` if unconfigured, never `any`)            |
| Field alias          | Alias name with the underlying field's type                                   |
| `@defer` / `@stream` | Optional `Incremental<T>` narrowed with `is<Label>Ready` and `has<Label>`     |

Deprecated schema fields, arguments, and enum values emit warning `FLM1031` without failing `flamme check`.

## Custom scalar marshalling

Configure `marshal` and `unmarshal` per scalar in `flamme.config.ts` so runtime values match their TypeScript types automatically:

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

Outbound variables run `marshal` across top-level variables, nested input objects, and lists. Cache storage keeps JSON-safe wire values so `client.serialize()`, SSR hydration, and local-first snapshots round-trip `Date` and `bigint` cleanly, unmarshaling on read while preserving object identity when wire values are unchanged. Optimistic mutation payloads marshal and unmarshal through the same codecs, and `createFlamme({ scalars })` can override codecs at runtime.

## Materialized `.flamme/` output (optional)

When you run `flamme generate` (or `flamme({ virtual: false })`), Flamme writes one file per document under `.flamme/` (gitignored): `artifacts/<Name>.ts`, `graphql/enums.ts`, `graphql/inputs.ts`, `runtime/index.ts`, `routes.ts`, and `manifest.json`. Each document gets its own module so editing one query invalidates only that file.

## Masked reads fail the build

Reading a field outside a fragment's selection fails `tsc --runExternalCode` before code ships. Add the field to the component's fragment instead of casting around the mask ([Fragments](/fragments)).

```proof
id: masked-read-is-compile-error
claim: Reading a field outside a fragment's selection is a compile-time type error.
check: masked-read-is-compile-error
expected: The compiled selections expose only the fragment's own fields, and reading a parent-only field fails type checking under TypeScript.
```

## Next steps

- [Fragments](/fragments) for masking, `fragmentProp()`, and fragment arguments.
- [Core concepts](/concepts) for artifacts and compiled selections.
- [Errors](/errors) for every `FLMxxxx` diagnostic code.
- [For agents and CI](/agents-and-ci) for headless `flamme check` and `tsc --runExternalCode`.
