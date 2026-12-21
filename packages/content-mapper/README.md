# `@flamme-graphql/content-mapper`

TypeScript 7.1 Content Mapper for Flamme GraphQL `.gql` and `.graphql` documents and schemas.

## Usage

Register `@flamme-graphql/content-mapper` in `tsconfig.json`:

```json
{
  "contentMappers": [
    {
      "package": "@flamme-graphql/content-mapper",
      "extensions": [".gql", ".graphql"]
    }
  ]
}
```

Run TypeScript with external content mappers enabled:

```sh
tsc --runExternalCode --noEmit
```
