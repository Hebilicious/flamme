---
title: "Persisted queries"
group: "Operating"
order: 4
slug: "persisted-queries"
---

# Persisted queries

A persisted query replaces the document text in a request with a `sha256` id the server has already
been given. The client sends the id; the server looks the document up in the manifest it was deployed
with. Flamme ships the compiler half (the manifest), the client half (the request shape and the retry)
and the CI gate. The server half is a contract you implement, described below.

## What it buys

| Benefit                         | Detail                                                                                                                                                                                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Smaller requests                | The document is replaced by a 64-character id. In this repository's Pokedex, `Info`'s printed body is 1634 bytes; the id-only request carries none of it.                                                                                           |
| A server-side allowlist         | The set of documents the server will execute is the set in the manifest, fixed when the server is deployed rather than when a client asks.                                                                                                          |
| No arbitrary documents accepted | A request that carries an unknown id, or a document body whose `sha256` is not in the manifest, is refused. That is the difference between APQ and an allowlist, and it is a server-side decision: see [the server contract](#the-server-contract). |
| One id, everywhere              | The manifest id is the artifact's own `hash`, so the dedupe key, the HMR key, the request's hash and the advertised id are one value.                                                                                                               |

## The manifest

`flamme generate --persisted` writes `.flamme/persisted.json`. For the Pokedex documents, all six
operations, with the real ids and the real body sizes:

```json:.flamme/persisted.json
{
  "format": "flamme-persisted-query-manifest",
  "version": 1,
  "idRule": "sha256(raw)",
  "compiler": "0.0.0",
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

- **One entry per operation, never per fragment.** A fragment has no request of its own, so it has no
  id. The Pokedex compiles ten documents (six operations and four fragments) into ten artifacts, and
  the manifest has six operations; each operation's `body` carries the fragments it spreads, printed
  in name order.
- **A composed route document is an operation.** Each route record that composes gets one entry under
  its generated name (`Route<record>_<hash>`, see [routing.md](/routing)), so the Pokedex's two route
  records each get one entry. A project with `routing.compose: 'document'` keeps one operation per
  document and no composed entry.

- **The member layout is Apollo's** (`format`, `version`, `operations[].{id, name, type, body}`), so
  an Apollo-shaped manifest loader can read the file. `idRule` states which bytes were hashed, because
  the ids themselves are not Apollo's.
- **The id is verifiable.** For every entry in the Pokedex manifest, `sha256` over the `body` bytes
  exactly as stored equals the `id`. Nothing else in the file takes part.
- **`flamme generate --persisted` registers the manifest** in `.flamme/manifest.json` as
  `{ "file": "persisted.json", "idRule": "sha256(raw)", "operations": { "<Name>": "<id>" } }`, so a
  script can map a document name to its id without opening the second file. Those ids equal each
  document's `hash` in the same manifest. The member is written only by
  `flamme generate --persisted`: a later dev or build pass rewrites `manifest.json` without it and
  leaves `persisted.json` untouched, and the CI gate reads `persisted.json`, not that member.

### The id rule, and why it is not Apollo's

**The id is `sha256(raw)`**, where `raw` is the printed document the artifact already carries and
sends. Apollo's `generate-persisted-query-manifest` instead hashes
`print(sortTopLevelDefinitions(document))`. Flamme keeps its own rule for three reasons.

- **One id, not two.** `artifact.hash` is already the dedupe key, the HMR key and the request's hash. A
  second id for the same document would mean the value the runtime sends as `sha256Hash` is not the
  value a server computes from the retry body.
- **The retry stays coherent.** `raw` **is** the retry body, so a server that registers an operation by
  hashing the bytes it received computes the advertised id. Under Apollo's rule the retry body would
  hash to a different value and a standard APQ server would answer "provided sha does not match query".
- **Formatting-neutral and semantics-sensitive.** `raw` is printed from the AST, so whitespace,
  indentation, line breaks and comments never reach it, and the fragment definitions it carries are in
  name order. A formatting-only edit cannot change the id. A semantic edit (a field, an argument, a
  directive, a variable) does change the printed text and the id. Reordering selections changes the id,
  exactly as Apollo's rule does; only top-level definitions are order-insensitive.

The practical consequence: Apollo's tooling cannot verify Flamme ids. Use
`flamme check --persisted` or the `persistedIdMap` helper from `@flamme-graphql/core`.

## Generate it, and gate it in CI

```bash
flamme generate --persisted     # writes .flamme/persisted.json
flamme check --persisted        # fails when the committed manifest is missing or stale
```

`check --persisted` compares by operation id rather than by bytes, so a hand-reformatted but
equivalent manifest passes. It reports `FLM1025` (error, exit `1`) in two cases:

```text
.flamme/persisted.json:1:1  FLM1025  The persisted-query manifest ".flamme/persisted.json" is missing.
                                    hint: run `flamme generate --persisted` and commit the result

.flamme/persisted.json:1:1  FLM1025  The persisted-query manifest ".flamme/persisted.json" is stale: operation(s) "Favorites" changed id.
                                    hint: run `flamme generate --persisted` and commit the result
```

Because the gate compares a committed file, `persisted.json` is the one generated file that belongs in
version control. `flamme init` adds `.flamme/` to `.gitignore`; add a negation for this one path:

```text:.gitignore
.flamme/
!.flamme/persisted.json
```

[For agents and CI](/agents-and-ci) has the flag list, the exit codes and the JSON form.

## Switch the client on

```ts
import { createClient } from "@flamme-graphql/runtime";

const client = createClient({
  fetch: createFetchTransport({ url: "/graphql" }),
  persistedQueries: true,
});
```

`persistedQueries: true` is `{ mode: 'apq', retryOnNotFound: true }`, and `mode: 'apq'` is the only
mode. To send the id and let a miss surface as an error instead of retrying:

```ts
createClient({ fetch, persistedQueries: { retryOnNotFound: false } });
```

Absent or `false` keeps every request byte-identical to a request without persisted queries. The option
is on the runtime client, and the Vue plugin forwards a fixed set of client options that does not
include it, so a Vue app passes a client it built or a factory:

```ts
import { createClient } from "@flamme-graphql/runtime";
import { createFlamme } from "@flamme-graphql/vue";

// The factory receives the config createFlamme would have used, plus the one field it does not forward.
const flamme = createFlamme({
  fetch: createFetchTransport({ url: "/graphql" }),
  createClient: (config) => createClient({ ...config, persistedQueries: true }),
});
```

## What goes on the wire

The client sends Apollo's APQ shape: `extensions.persistedQuery = { version: 1, sha256Hash }` with the
`query` member omitted. The id and the document below are `SpeciesTypes` from the manifest above.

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

A server that does not know the id answers with an `errors`-only body:

```json
{ "errors": [{ "message": "PersistedQueryNotFound" }] }
```

The client then retries **exactly once**, with the document and the same extension:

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

Missing is recognised by the message `PersistedQueryNotFound` or `PersistedQueryNotSupported`, or by an
error `extensions.code` of `PERSISTED_QUERY_NOT_FOUND` or `PERSISTED_QUERY_NOT_SUPPORTED`. A retry is
attempted only while the document has not been sent, and the retry marks it sent, so a second miss is
reported instead of looping.

```proof
id: persisted-query-sends-the-id-first
claim: A persisted read sends the id alone first, and retries once with the document when the server does not know it.
check: persisted-query-sends-id-first
expected: The transport sees exactly two attempts, the first with the artifact's own sha256 id and no document, the second with the document; the read answers with the page's title.
```

Both attempts use the same `AbortSignal`, so an aborted navigation or a disposed client cancels either.
Deduplication is unchanged (the key is still the operation's hash and variables, so two identical reads
are one request), and the error taxonomy is untouched: a 500 is still `HttpError` (`FLM3002`), and a
GraphQL error payload still rejects with the error list.

A **custom transport** reads `request.persistedQuery` and builds the body itself: when
`sendDocument` is `false`, omit `query` and send the extension; when it is `true`, send both. The
runtime's plugin performs the retry for a custom transport whose response is a miss, so the transport
only has to honour the marker. The default HTTP transport does both, which is why
`createFetchTransport` needs no configuration.

## The server contract

Nothing in this repository registers ids with a GraphQL server or serves the manifest. The server must
do all of the following.

1. **Load the manifest.** Read `persisted.json` at deploy time and build a map of
   `id → { name, type, body }`. The id is `sha256` of the `body` bytes exactly as stored.
2. **Execute an id-only request from the allowlist.** When a request carries
   `extensions.persistedQuery.sha256Hash` and no `query`, look the id up. If it is in the manifest,
   execute the registered document with the request's variables and `operationName`.
3. **Answer a miss with the handshake, not with a 500.** An unknown id gets a 200 with
   `{"errors":[{"message":"PersistedQueryNotFound"}]}` (Apollo Server's answer) or the extension code
   above. The client retries once with the document in the body.
4. **Refuse anything that is not in the manifest.** This is the step that turns APQ into an allowlist.
   A retry body is a registration request in a plain APQ server: it accepts the document and remembers
   the hash, which means any client can introduce any document. To get the allowlist, compare the
   retry's `sha256(query)` against the manifest and execute the document only when it is already there.
   A document whose hash is unknown is rejected, and a body whose `sha256` does not equal the
   `sha256Hash` it was sent with is an error rather than a silent registration.
5. **Keep the two attempts independent of each other otherwise.** They are two ordinary POSTs to the
   same endpoint with the same variables, so nothing else in the request pipeline changes.

Without step 4 the deployment has APQ and not an allowlist, which is a legitimate choice, but not the
same guarantee.

## Related pages

- [For agents and CI](/agents-and-ci) for `flamme generate --persisted` and `flamme check --persisted` in a pipeline.
- [Cache](/cache) for the client options around `persistedQueries`.
- [Limitations](/limitations) for the current state of the server half.
