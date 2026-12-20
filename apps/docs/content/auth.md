---
title: "Authentication"
group: "Guides"
order: 7
slug: "auth"
---

# Authentication

Flamme keeps authentication at the transport boundary so queries, fragments, mutations, and cache subscriptions stay free of credential plumbing. Both built-in transports (`createFetchTransport` for HTTP and `createWebSocketTransport` for subscriptions) accept per-request or per-connection credential callbacks, and `createFlamme` coordinates credential holds and account switches automatically when local-first mode is active.

## Dynamic Bearer tokens

Pass a synchronous or asynchronous `headers` function to `createFetchTransport`. Flamme invokes it on every HTTP round trip (including POST queries, GET queries, multipart uploads, and persisted-query retries) with `(request, signal)`:

```ts:src/flamme.ts
import { createFetchTransport } from "@flamme-graphql/runtime";
import { createFlamme } from "@flamme-graphql/vue";
import { cacheKeys, defaultKeys } from "$flamme";

export const flamme = createFlamme({
  keys: cacheKeys,
  defaultKeys,
  fetch: createFetchTransport({
    url: "/graphql",
    headers: async (_request, signal) => {
      const token = await getAccessToken(signal);
      return token ? { authorization: `Bearer ${token}` } : {};
    },
  }),
});
```

Because `headers` runs on every request, updating the token in memory immediately affects the next query or mutation without rebuilding the client.

## JWT refresh on 401 and retry

When an access token expires, the server answers either HTTP `401` (`HttpError`) or HTTP `200` with a GraphQL error carrying `extensions.code: 'UNAUTHENTICATED'`. Wrap `createFetchTransport` in a `TransportFn` that deduplicates concurrent refresh calls into a single in-flight promise and replays the failed request once with the refreshed token:

```ts:src/auth-transport.ts
import {
  HttpError,
  createFetchTransport,
  type TransportFn,
  type TransportResponse,
} from "@flamme-graphql/runtime";

interface AuthSession {
  getAccessToken(): string | null;
  refreshAccessToken(signal: AbortSignal): Promise<string | null>;
}

function hasUnauthenticatedError(response: TransportResponse): boolean {
  return (
    response.errors?.some(
      (error) => error.extensions?.["code"] === "UNAUTHENTICATED",
    ) ?? false
  );
}

export function createAuthTransport(
  url: string,
  session: AuthSession,
): TransportFn {
  const base = createFetchTransport({
    url,
    headers: () => {
      const token = session.getAccessToken();
      return token ? { authorization: `Bearer ${token}` } : {};
    },
  });

  let refreshInFlight: Promise<string | null> | null = null;

  function refreshOnce(signal: AbortSignal): Promise<string | null> {
    if (refreshInFlight === null) {
      refreshInFlight = session.refreshAccessToken(signal).finally(() => {
        refreshInFlight = null;
      });
    }
    return refreshInFlight;
  }

  return async (request, signal) => {
    let response: Awaited<ReturnType<typeof base>>;
    try {
      response = await base(request, signal);
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) {
        const nextToken = await refreshOnce(signal);
        if (nextToken) {
          return await base(request, signal);
        }
      }
      throw error;
    }

    if (!hasUnauthenticatedError(response)) {
      return response;
    }
    const nextToken = await refreshOnce(signal);
    if (!nextToken) {
      return response;
    }
    return await base(request, signal);
  };
}
```

Key properties of this wrapper:

- **Single-flight refresh:** Five concurrent queries failing with `401` share one `refreshAccessToken` call rather than racing five token rotations.
- **At most one retry:** If the refreshed token still fails with `401` or `UNAUTHENTICATED`, the error surfaces immediately without looping.
- **Preserves Flamme's transport behavior:** APQ retries, GET queries, `@defer`/`@stream` incremental responses, multipart file uploads, and `AbortSignal` cancellation all continue to work through the wrapped `createFetchTransport`.

## WebSocket authentication (`connectionParams` / `connectionInit`)

GraphQL-over-WebSocket (`graphql-transport-ws`) authenticates connections through the `connection_init` payload (often called `connectionParams` on GraphQL servers). Pass a function to `connectionInit` on `createWebSocketTransport` so every initial handshake and every automatic reconnect reads the latest token:

```ts:src/flamme.ts
import {
  createFetchTransport,
  createWebSocketTransport,
} from "@flamme-graphql/runtime";
import { createFlamme } from "@flamme-graphql/vue";
import { cacheKeys, defaultKeys } from "$flamme";

const subscribe = createWebSocketTransport({
  url: "wss://api.example.com/graphql",
  connectionInit: () => {
    const token = session.getAccessToken();
    return token ? { authorization: `Bearer ${token}` } : {};
  },
});

export const flamme = createFlamme({
  keys: cacheKeys,
  defaultKeys,
  fetch: createFetchTransport({
    url: "https://api.example.com/graphql",
    headers: () => {
      const token = session.getAccessToken();
      return token ? { authorization: `Bearer ${token}` } : {};
    },
  }),
  subscribe,
});
```

If the server rejects a stale token with a `connection_error` frame, `createWebSocketTransport` closes the socket, invokes `onError`, and reconnects with backoff, calling `connectionInit()` again on the new socket to pick up the refreshed token.

## Cookie sessions and SSR

For cookie-backed sessions, set `credentials: 'include'` on `createFetchTransport`:

```ts
const fetch = createFetchTransport({
  url: "https://api.example.com/graphql",
  credentials: "include",
});
```

During SSR, create one `createFlamme` instance per incoming request and forward the request's `cookie` or `authorization` header inside `headers`:

```ts:src/entry-server.ts
import { createFetchTransport } from "@flamme-graphql/runtime";
import { createFlamme } from "@flamme-graphql/vue";

export function createRequestFlamme(incomingHeaders: Headers) {
  const cookie = incomingHeaders.get("cookie");
  const authorization = incomingHeaders.get("authorization");

  return createFlamme({
    fetch: createFetchTransport({
      url: "https://api.example.com/graphql",
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(authorization ? { authorization } : {}),
      },
    }),
  });
}
```

Never share a client or a token closure across SSR requests. See [Server rendering](/ssr) for the per-request lifecycle contract.

## Signing out and switching accounts

When a user signs out or switches accounts, clear cached private records and isolate any offline queue:

- **With `local: true`:** Pass `local: { user: session.userId }` and call `await flamme.local.setUser(null)` on sign-out or `await flamme.local.setUser(nextUserId)` on sign-in. Flamme persists the outgoing user's queue under their namespace, aborts in-flight requests, clears in-memory records, restarts open subscriptions with current credentials, and restores the next user's namespace. If a queued mutation paused on `401` (`awaitingCredentials`), call `flamme.local.resume()` after re-authenticating. See [Local-first: Users](/local-first#users).
- **Without `local`:** Call `flamme.client.cache.clearData()` to abort in-flight operations, evict cached records, and trigger mounted queries to refetch under the new session.

## Related pages

- [Local-first](/local-first) for `awaitingCredentials`, `resume()`, and per-user offline queues.
- [Server rendering](/ssr) for per-request client creation and hydration.
- [Persisted queries](/persisted-queries) for combining APQ with authenticated transports.
