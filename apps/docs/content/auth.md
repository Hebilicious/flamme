---
title: "Authentication"
group: "Guides"
order: 7
slug: "auth"
---

# Authentication

Flamme keeps authentication at the transport boundary so queries, fragments, mutations, and cache subscriptions stay free of credential plumbing. Both `createFetchTransport` and `createWebSocketTransport` accept per-request or per-connection credential callbacks, and `createFlamme` coordinates auth holds and account switches automatically in local-first mode.

## Dynamic Bearer tokens

Pass a sync or async `headers` callback (`FetchHeaders`) to `createFetchTransport` or `flammeLayer({ url, headers })`; Flamme invokes it on every HTTP round trip (POST, GET, multipart uploads, and APQ retries):

```ts:src/flamme.ts
import { createFetchTransport } from '@flamme-graphql/runtime';
import { createFlamme } from '@flamme-graphql/vue';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';

export const flamme = createFlamme({
  keys: cacheKeys,
  defaultKeys,
  fetch: createFetchTransport({
    url: '/graphql',
    headers: async (_request, signal): Promise<Record<string, string>> => {
      const token = await getAccessToken(signal);
      return token ? { authorization: `Bearer ${token}` } : {};
    },
  }),
});
```

## JWT refresh on 401 and retry

Wrap `createFetchTransport` in a `TransportFn` that collapses concurrent `401` or GraphQL `UNAUTHENTICATED` execution responses (`{ data: null, errors: [...] }`) into a single token refresh and replays each failed request at most once:

```ts:src/auth-transport.ts
import {
  HttpError,
  createFetchTransport,
  type TransportFn,
  type TransportResponse,
} from '@flamme-graphql/runtime';

interface AuthSession {
  getAccessToken(): string | null;
  refreshAccessToken(): Promise<string | null>;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

function awaitWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(abortReason(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(abortReason(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function hasUnauthenticatedError(response: TransportResponse): boolean {
  return (
    response.errors?.some(
      (error) => error.extensions?.['code'] === 'UNAUTHENTICATED',
    ) ?? false
  );
}

export function createAuthTransport(
  url: string,
  session: AuthSession,
): TransportFn {
  const base = createFetchTransport({
    url,
    headers: (): Record<string, string> => {
      const token = session.getAccessToken();
      return token ? { authorization: `Bearer ${token}` } : {};
    },
  });

  let refreshInFlight: Promise<string | null> | null = null;

  function refreshOnce(signal: AbortSignal): Promise<string | null> {
    if (signal.aborted) {
      return Promise.reject(abortReason(signal));
    }
    if (refreshInFlight === null) {
      const pending = session.refreshAccessToken().finally(() => {
        if (refreshInFlight === pending) {
          refreshInFlight = null;
        }
      });
      refreshInFlight = pending;
    }
    return awaitWithSignal(refreshInFlight, signal);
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

Concurrent `401` responses share one detached `refreshAccessToken()` call so aborting one caller never cancels the refresh for sibling requests, each caller still honors its own `AbortSignal` while waiting and retrying, failed retries surface without looping, and APQ, `@defer`/`@stream`, and multipart uploads continue working transparently (pass `preferGetForQueries` to the inner `createFetchTransport` if you also want GET queries).

## WebSocket authentication (`connectionInit`)

Pass a `connectionInit` callback to `createWebSocketTransport` so both initial handshakes and automatic reconnects read the latest token:

```ts:src/flamme.ts
import {
  createFetchTransport,
  createWebSocketTransport,
} from '@flamme-graphql/runtime';
import { createFlamme } from '@flamme-graphql/vue';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';

const subscribe = createWebSocketTransport({
  url: 'wss://api.example.com/graphql',
  connectionInit: () => {
    const token = session.getAccessToken();
    return token ? { authorization: `Bearer ${token}` } : {};
  },
});

export const flamme = createFlamme({
  keys: cacheKeys,
  defaultKeys,
  fetch: createFetchTransport({
    url: 'https://api.example.com/graphql',
    headers: (): Record<string, string> => {
      const token = session.getAccessToken();
      return token ? { authorization: `Bearer ${token}` } : {};
    },
  }),
  subscribe,
});
```

## Cookie sessions and SSR

For cookie sessions, pass `credentials: 'include'` to `createFetchTransport`. During SSR, create one `createFlamme` instance per request and forward incoming `cookie` and `authorization` headers:

```ts:src/entry-server.ts
import { createFetchTransport } from '@flamme-graphql/runtime';
import { createFlamme } from '@flamme-graphql/vue';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';

export function createRequestFlamme(incomingHeaders: Headers) {
  const cookie = incomingHeaders.get('cookie');
  const authorization = incomingHeaders.get('authorization');

  return createFlamme({
    keys: cacheKeys,
    defaultKeys,
    fetch: createFetchTransport({
      url: 'https://api.example.com/graphql',
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(authorization ? { authorization } : {}),
      },
    }),
  });
}
```

Never share a client or token closure across SSR requests ([Server rendering](/ssr)).

## Signing out and switching accounts

- **With `local: true`:** Pass `local: { user: session.userId }` and call `await flamme.local.setUser(null)` on sign-out or `await flamme.local.setUser(nextUserId)` on sign-in. Flamme saves the outgoing user's queue, clears in-memory records, restarts subscriptions, and restores the next user's namespace. Call `flamme.local.resume()` if a queue paused on `401` ([Local-first: Users](/local-first#users)).
- **Without `local`:** Call `flamme.client.cache.clearData()` to abort in-flight operations, clear cached records, and refetch mounted queries under the new session.

## Related pages

- [Local-first](/local-first) for `awaitingCredentials`, `resume()`, and per-user queues.
- [Server rendering](/ssr) for per-request isolation.
- [Persisted queries](/persisted-queries) for combining APQ with authenticated transports.
- [GraphQL over REST](/graphql-over-rest) for executing compiled operations locally against REST resolvers behind `TransportFn`.
