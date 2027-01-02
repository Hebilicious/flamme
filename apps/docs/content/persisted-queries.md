---
title: "Persisted queries"
group: "Operating"
order: 4
slug: "persisted-queries"
---

# Persisted queries

Persisted queries replace full GraphQL query strings on the wire with a 64-character SHA-256 hash (`artifact.hash`), shrinking request payloads and letting your server enforce a strict operation allowlist.

Flamme ships manifest generation (`flamme generate --persisted`), CI drift verification (`flamme check --persisted`), and the client APQ protocol with single retry on cache miss.

## Generating the manifest

Run `flamme generate --persisted` to write `.flamme/persisted.json` (Apollo-compatible `{ format, version, operations: [{ id, name, type, body }] }` layout, including composed `Route*` operations when `routing.compose: 'route'`):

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
    }
  ]
}
```

Flamme hashes the AST-printed `raw` bytes (`sha256(raw)`), so whitespace or comment edits never alter an operation ID, `artifact.hash` stays identical across dedupe/HMR/APQ retries, and any standard APQ server computing `sha256(query)` matches automatically. Verify IDs with `flamme check --persisted` or `persistedIdMap` from `@flamme-graphql/core`.

## Checking the manifest in CI

Ignore `.flamme/*` while keeping `.flamme/persisted.json` committed so deployments ship the manifest to your backend:

```text:.gitignore
.flamme/*
!.flamme/persisted.json
```

In CI, run `flamme check --persisted` by itself (never run `flamme generate --persisted` before it, or CI will mask drift). Missing or stale entries fail with `FLM1025` and exit `1`:

```bash
pnpm exec flamme check --persisted
```

Committed manifests also power schema governance and operation diffs:

- Pass one or more deployed manifests to `flamme impact <next-schema> --manifest ./deployed/persisted.json` to catch proposed schema changes that break live clients, even for operations already deleted from source (`deployedOnly: true`).
- Run `flamme diff --base origin/main` to compare current compiled operations against the base commit's `persisted.json` (or in-memory base compile when no manifest is committed) and flag static list-cardinality regressions.

## Enabling persisted queries in the client

```ts
import { createFetchTransport } from "@flamme-graphql/runtime";
import { createFlamme } from "@flamme-graphql/vue";

export const flamme = createFlamme({
  fetch: createFetchTransport({ url: "/graphql", preferGetForQueries: "apq" }),
  persistedQueries: true,
});
```

Passing `true` equals `{ mode: 'apq', retryOnNotFound: true }`. Pass `{ retryOnNotFound: false }` when your server enforces a strict allowlist and unknown hashes should fail immediately.

When `persistedQueries` is enabled, fragment missing-field recovery (`fetchMissing`) and client-mode `@defer` execute each fragment's compiled `<Fragment>_Refetch_Query` companion artifact with its manifest SHA-256 hash instead of synthesizing dynamic field subsets, keeping every request compatible with strict allowlists.

## Wire protocol and server contract

Attempt 1 omits `query` and sends `extensions.persistedQuery: { version: 1, sha256Hash }`. On `PersistedQueryNotFound` / `PersistedQueryNotSupported` (or `PERSISTED_QUERY_NOT_FOUND` / `PERSISTED_QUERY_NOT_SUPPORTED`), the client retries **once** with the full `query` text over the same `AbortSignal`.

```proof
id: persisted-query-sends-id-first
claim: A persisted query sends only its SHA-256 id first and retries once with the document text if the server reports a miss.
check: persisted-query-sends-id-first
expected: Attempt 1 sends only the artifact's SHA-256 hash, attempt 2 retries with the document text, and the query resolves with the page title.
```

To support persisted queries on your backend, import `@flamme-graphql/core/persisted` (zero extra dependencies; validates every entry's SHA-256 hash on load) and connect it to GraphQL Yoga, Envelop, or your own handler:

```ts:server/persisted.ts
import {
  createPersistedOperations,
  loadPersistedManifest,
  loadPersistedManifests,
} from '@flamme-graphql/core/persisted';

const store = loadPersistedManifest('./.flamme/persisted.json');
// For rolling deployments across multiple client versions:
// const store = loadPersistedManifests(['./deployed/prev.persisted.json', './.flamme/persisted.json']);

export const persisted = createPersistedOperations(store);
// Plug `persisted.getPersistedOperation` and `persisted.extractPersistedOperationId`
// directly into `@graphql-yoga/plugin-persisted-operations` or `@envelop/persisted-operations`,
// or call `persisted.verifyDocument(query)` to enforce a strict APQ allowlist.
```

If you implement the protocol manually:

1. Load `.flamme/persisted.json` at startup and index `id -> { name, type, body }`.
2. When `extensions.persistedQuery.sha256Hash` arrives without `query`, execute the registered document.
3. For unknown IDs, reply HTTP 200 with `{"errors":[{"message":"PersistedQueryNotFound"}]}`.
4. For strict allowlisting, hash any retried `query` text and reject hashes missing from your deployed manifest.

## Related pages

- [Pothos](/pothos#persisted-operations-with-graphql-yoga) for GraphQL Yoga + Pothos setup.
- [For agents and CI](/agents-and-ci) for `flamme check --persisted`.
- [Cache](/cache) for `preferGetForQueries` and client configuration.
- [Limitations](/limitations) for current compiler and runtime boundaries.
