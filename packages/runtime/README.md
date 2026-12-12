# @flamme/runtime

Flamme stores GraphQL results by entity type and key. Use one client per browser app or server request. Pass the generated `cacheKeys` and `defaultKeys` to `createClient` alongside the transport.

## Reading a masked fragment

`client.query` takes a generated operation and its variables. `NetworkOnly` skips the cache lookup and writes the network result to the cache. `client.readQuery` reads synchronously without transport. Use the same variables for the same root field.

A fragment spread gives the parent a reference. Read the selected fields through that reference.

```ts
const { data } = client.readQuery(AuthorDetail, { id })
const reference = data?.author?.[' $fragments'].AuthorName
const author = client.readFragment(AuthorName, reference)
```

Check for missing data before using it. The fragment owns its field selection. After editing a document, run `flamme generate` before typechecking. Generated artifacts and result types live in the configured output directory.

## Reading a hydrated cache

For a synchronous lookup, `readDocument` from `@flamme/runtime` applies the generated selection and masking rules. Pass the resolved variables used to populate the cache. For a fragment, pass its normalized parent ID in the fourth argument, for example `{ parent: 'Author:' + id }` when the only key is `id`.

```ts
const hit = readDocument(client.cache, AuthorDetail, { id })
if (hit.hasData && !hit.partial && !hit.stale) return hit.data
return (await client.query(AuthorDetail, { variables: { id } })).data
```

A direct read skips request plugins. Use `client.query` when plugins must run on cache hits.

## Updating existing records

`client.mutate` writes the response into the same normalized cache. Select the entity key and the fields the server changed. A fragment spread can share that selection with a query. A response containing only a key cannot update other fields. The runtime does not infer server values from mutation inputs.

An optimistic response is temporary. A successful response supplies the confirmed values. A failed mutation rolls back its layer. For list membership changes, see the [list directives](../../apps/docs/content/directives.md).

### Smaller SSR payloads

Use `cache.serializeJSON()` on the server and `cache.hydrateJSON(text)` on the client.
Uniform scalar records share a field header. Heterogeneous data falls back to the ordinary
JSON snapshot. Both paths include only committed data. Escape `<` as `\\u003c` before
embedding JSON in an HTML script element. Keep using `serialize()` for a snapshot object.
