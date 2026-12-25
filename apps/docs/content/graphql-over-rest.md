---
title: "GraphQL over REST"
description: "Execute compiled Flamme operations locally in your application against a schema.graphql and REST resolvers behind a custom TransportFn, without adding GraphQL execution to Flamme's runtime."
group: "Guides"
order: 9
slug: "graphql-over-rest"
---

# GraphQL over REST

Teams without a GraphQL server can still use Flamme's compiler, fragment masking, normalized cache, route loaders, and persisted cache snapshots by executing compiled operations locally against REST endpoints behind a custom `TransportFn`.

::: note Why execution stays in application code
Flamme keeps GraphQL parsing and execution out of `@flamme-graphql/runtime` and `@flamme-graphql/local`. Apps backed by a GraphQL endpoint pay zero bytes for a browser GraphQL parser, while apps talking to REST endpoints opt in through their own lazy-loaded `TransportFn` chunk.
:::

## 1. Install `graphql` and define your schema

Add `graphql` to your application dependencies so your local transport can build an executable schema and run compiled operations:

```bash
pnpm add graphql
```

Describe your REST resources in `schema.graphql` and point `flamme.config.ts` at it:

```graphql:schema.graphql
type Query {
  posts: [Post!]!
  post(id: ID!): Post
}

type Mutation {
  renamePost(id: ID!, title: String!): Post!
}

type Post {
  id: ID!
  title: String!
  author: User
}

type User {
  id: ID!
  name: String!
}
```

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';

export default defineConfig({
  schemaPath: './schema.graphql',
});
```

Flamme compiles every `.gql` file and `<fragment lang="graphql">` block against `schema.graphql` at build time. The local executor imports the same SDL file with Vite's `?raw` suffix so the schema never drifts.

## 2. Lazy-load the executor behind `TransportFn`

Keep `graphql` and your REST resolvers in a dynamically imported module so they stay out of your main entry chunk until the first uncached operation runs:

```ts:src/rest-transport.ts
import type { TransportFn } from '@flamme-graphql/runtime';

type ExecutorModule = typeof import('./rest-executor.js');

let executorPromise: Promise<ExecutorModule> | null = null;

function loadExecutor(): Promise<ExecutorModule> {
  if (executorPromise === null) {
    executorPromise = import('./rest-executor.js').catch((error) => {
      executorPromise = null;
      throw error;
    });
  }
  return executorPromise;
}

export function warmRestExecutor(): Promise<void> {
  return loadExecutor()
    .then((mod) => mod.initRestExecutor())
    .catch(() => undefined);
}

export function createRestTransport(apiBase = '/api'): TransportFn {
  return async (request, signal) => {
    signal.throwIfAborted();
    const { executeRestGraphQL } = await loadExecutor();
    signal.throwIfAborted();
    return executeRestGraphQL(request, signal, apiBase);
  };
}
```

Pass `createRestTransport()` straight to `createFlamme` in `src/flamme.ts`:

```ts:src/flamme.ts
import { createFlamme } from '@flamme-graphql/vue';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';
import { createRestTransport } from './rest-transport.js';

export const flamme = createFlamme({
  fetch: createRestTransport('/api'),
  keys: cacheKeys,
  defaultKeys,
});
```

Every query, fragment, route loader, and optimistic mutation now runs through `createRestTransport()` without changes to component code. If you also enable `@flamme-graphql/local`, read the [queued offline mutations note](#bundle-size-and-trade-offs) before queueing REST mutations offline.

## 3. Execute operations against REST resolvers

`src/rest-executor.ts` builds the executable schema once, caches each parsed `DocumentNode` by Flamme's precomputed `request.hash`, creates a fresh per-operation `GET` deduplication map, forwards `signal` to every REST request, and maps REST failures into Flamme's error taxonomy:

```ts:src/rest-executor.ts
import {
  buildSchema,
  execute,
  isObjectType,
  parse,
  type DocumentNode,
  type ExecutionResult,
  type GraphQLError,
  type GraphQLFieldResolver,
  type GraphQLSchema,
} from 'graphql';
import {
  HttpError,
  type GraphQLResponseError,
  type TransportRequest,
  type TransportResponse,
} from '@flamme-graphql/runtime';
import schemaSdl from '../schema.graphql?raw';

interface RestPost {
  readonly id: string;
  readonly title: string;
  readonly authorId: string;
}

interface RestUser {
  readonly id: string;
  readonly name: string;
}

interface RestContext {
  readonly signal: AbortSignal;
  getJson<T>(path: string): Promise<T>;
  mutateJson<T>(path: string, method: 'POST' | 'PATCH' | 'DELETE', body: unknown): Promise<T>;
}

let cachedSchema: GraphQLSchema | null = null;
const parsedDocuments = new Map<string, DocumentNode>();

function attach<TSource, TArgs>(
  schema: GraphQLSchema,
  typeName: string,
  fieldName: string,
  resolver: GraphQLFieldResolver<TSource, RestContext, TArgs>,
): void {
  const type = schema.getType(typeName);
  if (!isObjectType(type)) {
    throw new Error(`Schema is missing object type ${typeName}`);
  }
  const field = type.getFields()[fieldName];
  if (field === undefined) {
    throw new Error(`Schema is missing field ${typeName}.${fieldName}`);
  }
  field.resolve = resolver;
}

function getSchema(): GraphQLSchema {
  if (cachedSchema !== null) {
    return cachedSchema;
  }
  const schema = buildSchema(schemaSdl);

  attach<unknown, Record<string, never>>(schema, 'Query', 'posts', (_root, _args, ctx) =>
    ctx.getJson<RestPost[]>('/posts'),
  );
  attach<unknown, { readonly id: string }>(schema, 'Query', 'post', (_root, args, ctx) =>
    ctx.getJson<RestPost>(`/posts/${encodeURIComponent(args.id)}`),
  );
  attach<RestPost, Record<string, never>>(schema, 'Post', 'author', (post, _args, ctx) =>
    ctx.getJson<RestUser>(`/users/${encodeURIComponent(post.authorId)}`),
  );
  attach<unknown, { readonly id: string; readonly title: string }>(
    schema,
    'Mutation',
    'renamePost',
    (_root, args, ctx) =>
      ctx.mutateJson<RestPost>(`/posts/${encodeURIComponent(args.id)}`, 'PATCH', {
        title: args.title,
      }),
  );

  cachedSchema = schema;
  return schema;
}

export function initRestExecutor(): void {
  getSchema();
}

function createRestContext(
  signal: AbortSignal,
  apiBase: string,
  idempotencyKey?: string,
): RestContext {
  const inflightGets = new Map<string, Promise<unknown>>();

  async function requestJson<T>(path: string, init: RequestInit): Promise<T> {
    const response = await fetch(`${apiBase}${path}`, { ...init, signal });
    if (!response.ok) {
      const body = (await response.text().catch(() => '')).slice(0, 2048);
      throw new HttpError(
        `REST request ${path} answered ${response.status} ${response.statusText}.`,
        response.status,
        body,
      );
    }
    return (await response.json()) as T;
  }

  return {
    signal,
    getJson<T>(path: string): Promise<T> {
      const existing = inflightGets.get(path);
      if (existing !== undefined) {
        return existing as Promise<T>;
      }
      const pending = requestJson<T>(path, { method: 'GET' });
      inflightGets.set(path, pending);
      return pending;
    },
    mutateJson<T>(path: string, method: 'POST' | 'PATCH' | 'DELETE', body: unknown): Promise<T> {
      return requestJson<T>(path, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey }),
        },
        body: JSON.stringify(body),
      });
    },
  };
}

function getDocument(request: TransportRequest): DocumentNode {
  let document = parsedDocuments.get(request.hash);
  if (document === undefined) {
    document = parse(request.query);
    parsedDocuments.set(request.hash, document);
  }
  return document;
}

function httpErrorCode(status: number): string | undefined {
  if (status === 401) return 'UNAUTHENTICATED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  return undefined;
}

function isTransientFailure(original: unknown): boolean {
  if (original instanceof HttpError) {
    return original.status >= 500;
  }
  return original instanceof TypeError;
}

function formatError(error: GraphQLError): GraphQLResponseError {
  const original = error.originalError;
  const httpExtensions =
    original instanceof HttpError
      ? {
          httpStatus: original.status,
          ...(httpErrorCode(original.status) === undefined
            ? {}
            : { code: httpErrorCode(original.status) }),
        }
      : undefined;
  const extensions =
    httpExtensions === undefined && error.extensions === undefined
      ? undefined
      : { ...error.extensions, ...httpExtensions };

  return {
    message: error.message,
    ...(error.path === undefined ? {} : { path: error.path }),
    ...(error.locations === undefined ? {} : { locations: error.locations }),
    ...(extensions === undefined ? {} : { extensions }),
  };
}

function hasResolvedData(data: ExecutionResult['data']): boolean {
  return data != null && Object.values(data).some((value) => value !== null);
}

function formatResult(result: ExecutionResult, isMutation: boolean): TransportResponse {
  if (result.errors !== undefined && result.errors.length > 0) {
    const transient = result.errors.find((error) => isTransientFailure(error.originalError));
    if (transient?.originalError !== undefined && (isMutation || !hasResolvedData(result.data))) {
      throw transient.originalError;
    }
  }

  const response: {
    data?: Readonly<Record<string, unknown>> | null;
    errors?: readonly GraphQLResponseError[];
  } = {};
  if (result.data !== undefined) {
    response.data = result.data;
  }
  if (result.errors !== undefined && result.errors.length > 0) {
    response.errors = result.errors.map(formatError);
  }
  return response;
}

export async function executeRestGraphQL(
  request: TransportRequest,
  signal: AbortSignal,
  apiBase = '/api',
): Promise<TransportResponse> {
  signal.throwIfAborted();
  if (request.extensions?.['replayOnly'] === true) {
    throw new HttpError('Receipt replay probes require a receipt-backed REST endpoint.', 422, '');
  }
  const idempotencyKey =
    typeof request.extensions?.['idempotencyKey'] === 'string'
      ? request.extensions['idempotencyKey']
      : undefined;
  const result = await execute({
    schema: getSchema(),
    document: getDocument(request),
    variableValues: request.variables,
    operationName: request.operationName,
    contextValue: createRestContext(signal, apiBase, idempotencyKey),
  });
  signal.throwIfAborted();
  return formatResult(result, request.artifact.kind === 'mutation');
}
```

## How the four safeguards work

### Lazy resolver loading

`createRestTransport()` imports `src/rest-executor.ts` through a dynamic `import()` and caches the loading promise so concurrent initial requests compile the schema once. If the dynamic import fails (for example during a brief offline blip before precaching), the catch handler clears `executorPromise` so the next attempt retries.

Call `warmRestExecutor()` during idle time if you want the chunk fetched and the schema built before the first navigation or offline fallback.

### `AbortSignal` propagation

Flamme passes an `AbortSignal` into every `TransportFn` call for route cancellation, `@dedupe(cancelFirst: true)`, and `client.dispose()`.

`graphql`'s `execute()` catches exceptions thrown inside resolvers, including `AbortError`, and turns them into `result.errors`. Passing `signal` into every REST `fetch()` cancels in-flight HTTP calls, and calling `signal.throwIfAborted()` both before and after `execute()` ensures the `TransportFn` rejects on abort so Flamme classifies the request as cancelled rather than an application error.

### Per-operation request deduplication

Deduplication happens at two layers:

- **Across components:** Flamme's `Client` already shares one in-flight `TransportFn` call per `(artifact.hash, variables)` pair.
- **Within one operation:** `createRestContext()` allocates a fresh `inflightGets` map for every `executeRestGraphQL()` call. When a `posts` query resolves `Post.author` across 20 posts written by 3 users, `ctx.getJson('/users/...')` sends 3 HTTP requests instead of 20. Because the map lives only for that single operation, stale REST payloads never bypass Flamme's normalized cache on later refetches.

Caching parsed `DocumentNode` objects in `parsedDocuments` keyed by `request.hash` (Flamme's build-time SHA-256 of `artifact.raw`) also avoids re-parsing the operation text on every refetch.

### Error mapping

| REST outcome                                                                       | What `TransportFn` does                                            | How Flamme handles it                                                                                              |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `signal.aborted` / `AbortError`                                                    | Rejects via `signal.throwIfAborted()`                              | Treated as cancelled, never written to `errors`                                                                    |
| Field-level `404` or `422` (`HttpError`)                                           | Returns `{ data, errors }` with `path` and `extensions.httpStatus` | Normalizes resolved sibling fields and exposes field errors                                                        |
| `401` or `403` (`HttpError`)                                                       | Maps `extensions.code` to `UNAUTHENTICATED` or `FORBIDDEN`         | Triggers auth hold (`401`) or parks forbidden writes (`403`) in local-first mode                                   |
| `5xx` `HttpError` or network `TypeError` (on mutations or with no resolved `data`) | Rethrows `originalError`                                           | Preserves `HttpError` (`FLM3002`) or wraps in `NetworkError` (`FLM3001`); retries with backoff in local-first mode |
| `extensions.replayOnly === true` receipt probe                                     | Throws `HttpError` (`422`) before running `execute()`              | Parks the queued write during a receipt probe instead of executing the mutation                                    |

If you also wrap `createRestTransport()` with a token-refresh transport like the one in [Authentication](/auth#jwt-refresh-on-401-and-retry), `extensions.code === 'UNAUTHENTICATED'` triggers the same single-flight refresh and retry loop.

## Bundle size and trade-offs

| Trade-off                         | Impact                                                                                                                                                                                                                                                                                                                                                    | Mitigation                                                                                                                                                                                                                                           |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Bundle size**                   | Shipping `graphql` (`buildSchema`, `parse`, `execute`) adds GraphQL's parser, schema builder, and execution engine to the lazy executor chunk, whereas Flamme's zero-parser runtime stays at its measured size in [Client benchmark results](/client-benchmarks#client-bundle-size)                                                                       | Keep `graphql` behind dynamic `import()` so initial paint and non-REST routes stay unaffected                                                                                                                                                        |
| **Client-side fan-out**           | Nested resolvers (`Query.posts` then `Post.author`) run sequential REST round trips from the browser instead of inside a datacentre                                                                                                                                                                                                                       | Prefer REST endpoints that accept batched IDs (`/users?ids=...`) or return embedded summaries for list screens                                                                                                                                       |
| **Browser-visible REST boundary** | Every REST URL and header runs in the browser                                                                                                                                                                                                                                                                                                             | Keep privileged API keys, internal services, and cross-service permission checks on a server                                                                                                                                                         |
| **Queued offline mutations**      | `@flamme-graphql/local` sends `extensions.idempotencyKey`, `extensions.replayOnly`, and `extensions.queuedFor` for queued writes. This recipe forwards `idempotency-key` and rejects `replayOnly: true` receipt probes with HTTP `422` so probes never run a mutation, but same-session retries can still repeat a `PATCH` and `queuedFor` is not checked | Keep `useMutation(Doc, { local: false })` on REST mutations until both your transport (handling `replayOnly` receipt lookups and forwarding `queuedFor`) and your REST backend implement the [server receipt contract](/offline#the-server-contract) |
| **Transport-specific features**   | Single-response `execute()` does not stream `@defer`/`@stream`, and `persistedQueries` attaches APQ metadata that a local executor ignores                                                                                                                                                                                                                | Leave `persistedQueries` at its default (`false`), use `defer: 'client'` if you need deferred fragments, and wire real-time updates through `subscribe` (`SubscribeFn`)                                                                              |

### Migrating to a GraphQL server later

Because every `.gql` file, `<fragment>`, cache key rule, and composable targets `schema.graphql`, moving the same schema and resolvers onto a Node or edge GraphQL server requires changing only one line in `src/flamme.ts`: replace `createRestTransport('/api')` with `createFetchTransport({ url: '/graphql' })` and remove the lazy executor module.

## Related pages

- [Architecture](/architecture) for Flamme's zero-parser runtime boundary and package layout.
- [Authentication](/auth) for Bearer headers, single-flight `401` refresh, and SSR header forwarding.
- [Local-first](/local-first) for persisted caches, offline queues, and auth holds.
- [Pokedex guide](/tutorial-pokedex) for a working app that combines `createFetchTransport` with a lazy local GraphQL fallback.
- [Client benchmark results](/client-benchmarks#client-bundle-size) for measured client bundle sizes.
