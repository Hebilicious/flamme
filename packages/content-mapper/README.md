# `@flamme-graphql/content-mapper`

TypeScript 7.1 Content Mapper for Flamme GraphQL `.gql` and `.graphql` documents and schemas, plus the `@flamme-graphql/content-mapper/vue-plugin` codegen plugin for Vue SFC `<fragment lang="graphql">` blocks.

## Usage

Register `@flamme-graphql/content-mapper` (and `@flamme-graphql/content-mapper/vue-plugin` under `@vue/content-mapper` when using SFC `<fragment>` blocks) in `tsconfig.json`:

```json
{
  "contentMappers": [
    {
      "package": "@vue/content-mapper",
      "extensions": [".vue"],
      "options": {
        "plugins": [{ "name": "@flamme-graphql/content-mapper/vue-plugin" }]
      }
    },
    {
      "package": "@flamme-graphql/content-mapper",
      "extensions": [".gql", ".graphql"]
    }
  ]
}
```

`@flamme-graphql/content-mapper/vue-plugin` automatically resolves `schemaPath`, `defaultFragmentMasking`, and multi-client settings from `flamme.config.ts` when not explicitly overridden in plugin options.

Run TypeScript with external content mappers enabled:

```sh
tsc --runExternalCode --noEmit
```
