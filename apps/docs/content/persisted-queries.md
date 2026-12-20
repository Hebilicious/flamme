---
title: "Persisted queries"
group: "Operating"
order: 4
slug: "persisted-queries"
---

# Persisted queries

Persisted queries let the client send a 64-character SHA-256 hash instead of a full GraphQL query string. Your server looks up the operation by hash from a manifest generated at build time.

Flamme ships three pieces out of the box: manifest generation (`flamme generate --persisted`), the CI drift check (`flamme check --persisted`), and the client protocol with automatic retry on cache miss. You implement the server lookup using the contract below.

## Why use persisted queries

| Benefit                  | How it works                                                                                                           |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Smaller request payloads | Sends a 64-byte hash instead of the full query document (saving over 1.6 KB per request on medium queries).            |
| Strict server allowlist  | Deploy `.flamme/persisted.json` with your backend and reject any operation id or document not present in the manifest. |
| Unified identity         | The persisted id is the exact `artifact.hash` Flamme already uses for request deduplication and HMR.                   |

## Generating the manifest

Run `flamme generate --persisted` to emit `.flamme/persisted.json` (`compiler` reflects your installed `@flamme-graphql/core` version, shown here for `0.1.0`):

```json:.flamme/persisted.json
{
  "format": "flamme-persisted-query-manifest",
  "version": 1,
  "idRule": "sha256(raw)",
  "compiler": "0.1.0",
  "operations": [
    {
      "id": "f82cf68488ff4d1e838081cd6418923f32df976b896e755b59c35321c6c14fef",
      "name": "Favorites",
      "type": "query",
      "body": "query Favorites {\n    favorites {\n        __typename\n        id\n        ...FavoritePreview\n    }\n}\n\nfragment FavoritePreview on Species {\n    __typename\n    id\n    name\n    pokedexNumber\n    sprites {\n        __typename\n        front\n    }\n}\n"
    },
    { "id": "97a269a62aa1c2118c59ed0009e56e1dcd686a89efe354e93194349d09842de2", "name": "Info", "type": "query", "body": "… 1634 bytes …" },
    { "id": "aef44d37e4e3675ea9ee38ac7f4ebf4a16f5ddbe0c9701a0fa2b8fc942a67e78", "name": "Route__id___5k7ygg", "type": "query", "body": "… 1648 bytes …" },
    { "id": "2fc31599cb535a0b056689d0d6af6fe15a6f5e4816addcc132a477b1a358e3da", "name": "Route__id____types__ewmnso", "type": "query", "body": "… 1670 bytes …" },
    { "id": "459136188a16390cc3cf6417526e761220b39bdb4bc57c6de8c71bcef0ade9f6", "name": "SpeciesTypes", "type": "query", "body": "… 123 bytes …" },
    { "id": "d11777e5f740f2c1a4566ca389b544b86d22d32e3be5d332d5cd30662bbf1272", "name": "ToggleFavorite", "type": "mutation", "body": "… 181 bytes …" }
  ]
}
```

Key details about the manifest format:

- **Operations only.** Fragments are inlined into each operation's `body` (sorted by name) and never appear as standalone entries.
- **Composed route queries included.** When `routing.compose` is `'route'` (the default), each composed route query gets its own manifest entry (`Route<record>_<hash>`). Under `routing.compose: 'document'`, only individual page and layout operations appear.
- **Apollo-compatible JSON layout.** Tools expecting `{ format, version, operations: [{ id, name, type, body }] }` can read `.flamme/persisted.json` directly.
- **Direct hash verification.** For every entry, `sha256(entry.body)` equals `entry.id`.
- **Manifest summary.** Running `flamme generate --persisted` also writes a `persisted` block into `.flamme/manifest.json` mapping operation names to hashes. Standard `flamme generate` runs rewrite `manifest.json` without that field while leaving `persisted.json` intact.

### Why Flamme hashes `raw` instead of using Apollo's hash rule

Flamme computes `sha256(raw)` directly on the AST-printed query string carried by each artifact, rather than Apollo's `print(sortTopLevelDefinitions(document))`:

1. **Single source of truth.** `artifact.hash` is already the request hash, deduplication key, and HMR key. Using the same digest avoids hash mismatches between client and server.
2. **Reliable APQ retries.** When a client retries after a miss, it sends `artifact.raw`. Any standard APQ server that hashes the incoming `query` bytes computes the exact `sha256Hash` the client advertised.
3. **Formatting-insensitive.** Because `raw` is printed from the AST with fragments sorted by name, whitespace, comments, and line-break edits never change an operation's id. Only semantic changes (fields, arguments, directives, variables, or selection order) alter the hash.

Use `flamme check --persisted` or `persistedIdMap` from `@flamme-graphql/core` to verify ids rather than Apollo's manifest verifier.

## Checking the manifest in CI

Commit `.flamme/persisted.json` so your deployment pipeline can ship it to the GraphQL server. Because Git does not re-include files inside a directory ignored with a trailing slash (`.flamme/`), ignore the directory contents with `.flamme/*` and negate the manifest file:

```text:.gitignore
.flamme/*
!.flamme/persisted.json
```

Run `flamme generate --persisted` locally whenever queries change and commit the updated `.flamme/persisted.json`. In CI, run `flamme check --persisted` by itself (never run `flamme generate --persisted` right before it in CI, or CI will overwrite drift and hide stale manifests):

```bash
flamme check --persisted
```

`flamme check --persisted` compares operation ids rather than raw JSON formatting. If the file is missing or any operation id changed, it exits `1` with error `FLM1025`:

```text
.flamme/persisted.json:1:1  FLM1025  The persisted-query manifest ".flamme/persisted.json" is stale: operation(s) "Favorites" changed id.
                                    hint: run `flamme generate --persisted` and commit the result
```

## Enabling persisted queries in the client

Enable `persistedQueries` on `createClient`:

```ts
import { createClient, createFetchTransport } from "@flamme-graphql/runtime";

const client = createClient({
  fetch: createFetchTransport({ url: "/graphql" }),
  persistedQueries: true,
});
```

Passing `true` is equivalent to `{ mode: 'apq', retryOnNotFound: true }`. If your server enforces a strict allowlist and you want cache misses to fail immediately without retrying the document text, disable retry:

```ts
createClient({
  fetch: createFetchTransport({ url: "/graphql" }),
  persistedQueries: { retryOnNotFound: false },
});
```

In a Vue app, pass `persistedQueries` directly on `createFlamme`:

```ts
import { createFetchTransport } from "@flamme-graphql/runtime";
import { createFlamme } from "@flamme-graphql/vue";

export const flamme = createFlamme({
  fetch: createFetchTransport({ url: "/graphql" }),
  persistedQueries: true,
});
```

## Wire protocol

On the first attempt, the client omits `query` and sends Apollo's APQ extension:

```json
{
  "variables": { "id": 1 },
  "operationName": "SpeciesTypes",
  "extensions": {
    "persistedQuery": {
      "version": 1,
      "sha256Hash": "459136188a16390cc3cf6417526e761220b39bdb4bc57c6de8c71bcef0ade9f6"
    }
  }
}
```

If the server does not recognize the hash, it responds with an errors-only payload:

```json
{ "errors": [{ "message": "PersistedQueryNotFound" }] }
```

The client recognizes a miss from message `PersistedQueryNotFound` or `PersistedQueryNotSupported`, or from `extensions.code` set to `PERSISTED_QUERY_NOT_FOUND` or `PERSISTED_QUERY_NOT_SUPPORTED`. When `retryOnNotFound` is enabled, it retries **exactly once** with the full query text included:

```json
{
  "query": "query SpeciesTypes($id: Int! = 1) {\n    species(id: $id, delay: 500) {\n        __typename\n        id\n        types\n    }\n}\n",
  "variables": { "id": 1 },
  "operationName": "SpeciesTypes",
  "extensions": {
    "persistedQuery": {
      "version": 1,
      "sha256Hash": "459136188a16390cc3cf6417526e761220b39bdb4bc57c6de8c71bcef0ade9f6"
    }
  }
}
```

If that retry also misses, the error surfaces immediately instead of looping. Both attempts share the same `AbortSignal`, request deduplication stays keyed on operation hash and variables, and HTTP or GraphQL errors keep their standard error types.

```proof
id: persisted-query-sends-the-id-first
claim: A persisted query sends only its SHA-256 id first and retries once with the document text if the server reports a miss.
check: persisted-query-sends-id-first
expected: Attempt 1 sends only the artifact's SHA-256 hash, attempt 2 retries with the document text, and the query resolves with the page title.
```

If you write a custom transport, inspect `request.persistedQuery`: omit `query` when `sendDocument` is `false`, and include both `query` and the `persistedQuery` extension when `sendDocument` is `true`. The runtime handles the retry loop automatically. `createFetchTransport` already implements this.

## The server contract

Flamme does not ship a GraphQL server adapter for persisted queries. To support them on your backend:

1. **Load the manifest at startup.** Read `.flamme/persisted.json` and index `id -> { name, type, body }`.
2. **Resolve id-only requests.** When `extensions.persistedQuery.sha256Hash` is present and `query` is omitted, look up the hash and execute the registered document with the request's `variables` and `operationName`.
3. **Return the standard miss payload.** For an unknown id, reply with HTTP 200 and `{"errors":[{"message":"PersistedQueryNotFound"}]}` (never HTTP 500).
4. **Enforce an allowlist (optional but recommended).** Plain APQ servers accept and cache any document sent on a retry, which allows arbitrary queries. To lock your API down to an allowlist, hash any incoming `query` text with SHA-256 and execute it only if that hash already exists in your deployed manifest and matches `sha256Hash`.
5. **Keep both attempts standard POST requests.** No special session state is required between attempt 1 and attempt 2.

## Related pages

- [For agents and CI](/agents-and-ci) for `flamme generate --persisted` and `flamme check --persisted`.
- [Cache](/cache) for client configuration options.
- [Limitations](/limitations) for current compiler and runtime boundaries.
