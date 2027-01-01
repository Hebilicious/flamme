# @flamme-graphql/runtime

Flamme stores GraphQL results by entity type and key. Use one client per browser app or server request. Pass the generated `cacheKeys`, `cacheMerge` (as `mergeTypes`), and `defaultKeys` to `createClient` alongside the transport.

## One-shot requests

For a request-scoped client without stores or plugins, import `createClient` from
`@flamme-graphql/runtime/core`. It uses the same generated artifacts, normalized records,
scalar codecs, masking and fragment subscriptions as the full client.

```ts
import { createClient } from "@flamme-graphql/runtime/core";

const client = createClient({ fetch, keys: cacheKeys, defaultKeys });
const { data, errors } = await client.query(AuthorDetail, { variables: { id } });
const author = client.readFragment(AuthorName, data?.author?.[" $fragments"].AuthorName);
```

Use a Flamme transport for `fetch`. Inspect `errors` for GraphQL and transport failures.
`subscribeFragment` reports subsequent cache changes and returns an unsubscribe function.
Use `createSSRClient(config, snapshotText?)` from the same entry to add `serialize()` and
`serializeJSON()`. Both plain and compact JSON restore before the first read.

Each request runs independently. Records live as long as the client. Use the full runtime
for garbage collection, request deduplication, live stores, plugins, GraphQL subscriptions,
named lists, pagination, loading frames, generated optimistic keys or incremental delivery.

## Editing a feature

Start with the source fragment and its callers. Pass the current entity key as a query variable.
Spread the same fragment on the entity returned by a mutation so the cache receives every
field the view reads. A key alone identifies the record but leaves the other fields unchanged.
Regenerate once after editing the documents, then check the consuming code. The generated
files show the resulting types if a check fails.

## Reading a masked fragment

`client.query` takes a generated operation and its variables. `NetworkOnly` skips the cache lookup and writes the network result to the cache; under `CacheAndNetwork`, one-shot `client.query` awaits network settlement and returns the settled network result or errors. `client.readQuery` reads synchronously without transport. Use the same variables for the same root field.

A fragment spread gives the parent a masked key. Read or subscribe to the selected fields directly through `client.readFragment(Fragment, maskedKey)` and `client.subscribeFragment(Fragment, maskedKey, listener)` (both accept either a masked `$key`, a raw `FragmentReference`, or `null`/`undefined`), or build a typed key for a cached record with `createFragmentRef(Fragment, key)`:

```ts
const { data } = client.readQuery(AuthorDetail, { id });
const author = client.readFragment(AuthorName, data?.author);
const byKey = createFragmentRef(AuthorName, id);
```

Check for missing data before using it. The fragment owns its field selection.

## Reading a hydrated cache

For a synchronous lookup, `readDocument` from `@flamme-graphql/runtime` applies the generated selection and masking rules. Pass the resolved variables used to populate the cache. For a fragment, pass its normalized parent ID in the fourth argument, for example `{ parent: 'Author:' + id }` when the only key is `id`.

```ts
const hit = readDocument(client.cache, AuthorDetail, { id });
if (hit.hasData && !hit.partial && !hit.stale) return hit.data;
return (await client.query(AuthorDetail, { variables: { id } })).data;
```

A direct read skips request plugins. Use `client.query` when plugins must run on cache hits. Standard GraphQL object selection snapshots are frozen; opaque custom scalar objects and arrays without a codec are returned as unfrozen defensive clones that preserve prototypes without exposing cache internals.

## Updating existing records

`client.mutate` writes the response into the same normalized cache and always defaults to `NetworkOnly` regardless of `ClientConfig.cachePolicy`. Variable types are inferred from the artifact (`ArtifactInput<A>`), and zero-variable or all-optional mutations can omit options and `variables`. The runtime does not infer server values from mutation inputs.

For direct cache updates and invalidation without a mutation payload, use `client.writeFragment(Fragment, reference, data)` (accepting a masked `$key`, raw `FragmentReference`, or `RecordId`), `client.cache.modify(recordId, fields)`, or `client.cache.evictField(recordId, fieldName, predicate?)`. Pass `{ refetch: true }` to `client.cache.refresh(recordId, { refetch: true })` or `client.cache.markTypeStale(type, { refetch: true })` to trigger active enabled subscribed queries to refetch from the network; disabled query stores (`enabled: false`) clear retained data on `cache.clearData()` and stay subscribed to subsequent cache writes without issuing automatic network requests.

An optimistic response is temporary. A successful response supplies the confirmed values. A failed mutation rolls back its layer. For list membership changes, see the [list directives](../../apps/docs/content/directives.md).

## Cache retention and garbage collection

Configure `gc: { maxRecords, onEvict }` and `staleTime` on `createClient` or `new Cache` to bound memory in long-running sessions. `cache.gc` (`GarbageCollector`) evicts least-recently-touched unpinned records while keeping `_ROOT_`, active subscriptions, lists, page snapshots, and explicit `cache.gc.pin()` entries intact. See [Cache](../../apps/docs/content/cache.md).

## HTTP transport, custom streams, and window refresh

`createFetchTransport` accepts a static `url` or a per-request `(request) => string` resolver, an `onResponse(response, request)` hook (called on every HTTP response including non-2xx and APQ retries before classification), `preferGetForQueries: true | 'apq'` for CDN-cacheable HTTP GET queries and APQ hash-only reads, and automatically encodes `File`/`Blob` variables using the GraphQL multipart request specification. Pass per-operation `context` or `headers` via `client.query`, `client.mutate`, `client.subscribe`, or `store.send` to forward metadata into `ClientPlugin` hooks and `TransportRequest` (with per-operation `headers` merged case-insensitively over transport headers). Enable `refetchOnFocus` and `refetchOnReconnect` on `createClient` or `client.observe()` to refresh active subscribed queries when returning to the tab or reconnecting.

For non-GraphQL WebSocket or SSE feeds, pass a custom `SubscribeFn` (or combine named feeds and a fallback `createWebSocketTransport` / `createSseTransport` with `createSubscriptionRouter`) to `ClientConfig.subscribe`. Incoming frames normalize through `subscriptionPlugin` into keyed records and `@list` operations, restart across `cache.clearData()`, and close on `client.dispose()`.

## Targeted `@defer` retry

For keyed deferred fragment spreads (`Node` or `resolveQuery`), `client.canRetryFragmentDeferred` / `client.retryFragmentDeferred` and `client.canRetryQueryDeferred` / `client.retryQueryDeferred` retry a single failed occurrence through its refetch companion without refetching the parent query, clearing `MissingFieldBatcher` loop-prevention state for that occurrence and preserving sibling errors.

## Streaming SSR `@defer` and `@stream`

Use `client.createSsrStream({ signal, onAbort })` during SSR to capture the initial shell snapshot (`captureInitial()`, including `@stream` `initialCount` items) and iterate over normalized `SerializedStreamPatch` deltas (including incremental `streamItems` list-item append patches) as `@defer` targets settle and `@stream` chunks arrive. On the browser, pass each received patch to `client.applyStreamPatch(patch)` after mount to merge cache deltas and list items without overwriting committed browser mutations or issuing duplicate GraphQL requests.

## Smaller SSR payloads

Use `cache.serializeJSON()` on the server and `cache.hydrateJSON(text)` on the client.
Uniform scalar records share a field header. Heterogeneous data falls back to the ordinary
JSON snapshot. Both paths include only committed data. Escape `<` as `\\u003c` before
embedding JSON in an HTML script element. Keep using `serialize()` for a snapshot object.

## Modular capabilities and build pruning

Optional runtime subsystems live behind modular capability hooks: SSR snapshot and streaming
serialization (`snapshotCapability`, plus standalone `serializeCache`, `serializeCacheJSON`,
`hydrateCache`, `hydrateCacheJSON`, `hydrateCacheMissing`, `serializeCacheChanges`,
`hasSerializedCacheChanges`), `@loading` frames (`loadingCapability`), `@defer`/`@stream`
(`deferReadCapability`, `clientDeferCapability`), `@required` bubbling (`requiredReadCapability`),
`@list` (`listsCapability`), `@paginate` (`pagesCapability`, `clientPagesCapability`),
`@optimisticKey` (`optimisticCapability`), custom scalar codecs (`scalarsCapability`), embedded
value merging (`embeddedMergeCapability`), fragment refetch (`clientRefetchCapability`), GraphQL
subscriptions (`clientSubscriptionsCapability`), and window focus/reconnect refresh
(`windowRefetchCapability`).

Direct `new Cache()`, `new Client()`, and `createClient()` calls keep every capability enabled
by default for backward compatibility. To compose only the features an app needs, use
`createModularCache({ capabilities })` or `createModularClient({ fetch, capabilities })`, or pass
the compiler-generated `capabilities` object exported by `virtual:flamme/runtime`. During a
browser production build with `@flamme-graphql/vite`, Flamme reads the compiler's
`runtimeCapabilities` manifest automatically and drops unused subsystems from `Client` and
`Cache` with no manual configuration (override or disable with `flamme({ capabilities })`).

## Testing without a server

Import `createMockClient`, `mockFragment`, and `requestLog` from `@flamme-graphql/runtime/testing` to test queries, `@defer` incremental payloads, async-generator subscriptions, strict fragment seeding, and causal request traces without a network server. This subpath sets `sideEffects: false` and contributes 0 bytes to production bundles. See [Testing](../../apps/docs/content/testing.md).

## Building the runtime

Run `pnpm exec moon run runtime:build` from the repository root. The build checks and
bundles the public TypeScript declarations into `dist/public.d.ts` so consumers can load
the API in one file. The JavaScript entry remains `dist/index.js`. The individual
declarations and their source maps remain available in `dist` for workspace builds.
