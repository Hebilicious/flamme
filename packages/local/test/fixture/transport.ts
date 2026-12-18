/**
 * The fixture API's transport: a recording, switchable transport with a real server-side state.
 *
 * It is a transport and not a mock of the client: `createClient({ fetch })` gets this function, so
 * every request the demo makes goes through the same pipeline the Pokédex uses. `online` is the
 * connectivity switch; a request made while it is `false` rejects the way a real fetch does when the
 * network is gone, which is what the local-first layer classifies as retryable.
 *
 * The mutations keep idempotency receipts the way `apps/docs/content/offline.md` asks a server to:
 * a request carrying `extensions.idempotencyKey` that already committed answers the stored result
 * without running again, and a `replayOnly` request with no receipt answers 404 without running.
 */
import { HttpError } from '@flamme-graphql/runtime';
import type { TransportFn, TransportRequest, TransportResponse } from '@flamme-graphql/runtime';

/** One recorded request, in the order the client made it. */
export interface DemoCall {
  readonly operationName: string;
  readonly variables: Readonly<Record<string, unknown>>;
  /** `true` when the request was the APQ retry that carries the document. */
  readonly sentDocument: boolean;
  /** The request's `extensions` (the idempotency key and the replay-only flag), or `{}`. */
  readonly extensions: Readonly<Record<string, unknown>>;
}

/** The fixture's server-side state. */
export interface DemoServer {
  name: string;
  readonly pokedexNumber: number;
  favorite: boolean;
}

/** The recorded transport and its switches. */
export interface DemoTransport {
  /** The `TransportFn` to hand `createClient`; a harness may replace it to script answers. */
  fetch: TransportFn;
  /** Every request, oldest first. */
  readonly calls: DemoCall[];
  /** The server's own state; the response payloads are built from it. */
  readonly server: DemoServer;
  /** `false` makes every request reject as if the network were gone. */
  online: boolean;
  /** Makes the next `ToggleFavorite` answer with a GraphQL error instead of a payload. */
  failNextWith: 'graphql' | 'http400' | 'http401' | 'http403' | 'transport' | null;
  /** The committed mutations' results, by idempotency key. */
  readonly receipts: Map<string, TransportResponse>;
  /** How many times a mutation resolver actually ran (a receipt answer does not count). */
  executions: number;
  /** Makes the next mutation commit and then lose its answer, the way a dropped connection does. */
  dropNextResponse: boolean;
  /**
   * The user the requests are authenticated as, the receipts' scope. An entry queued for another
   * user is refused with 409 `QUEUED_FOR_ANOTHER_USER`, as `@flamme-graphql/local/server` refuses it.
   */
  authenticatedAs: string;
  /** Makes the next `ToggleFavorite` answer with a payload *and* errors (a partial success). */
  partialNext: boolean;
  /**
   * Replaces the answer for the next call when set. The request is still recorded, so a test can
   * script a response and keep asserting what was sent; `null` restores the demo's own answers.
   */
  script:
    | ((request: TransportRequest, call: number) => TransportResponse | Promise<TransportResponse>)
    | null;
}

/** Builds the transport. `server` is mutated by a successful `ToggleFavorite`. */
export function createDemoTransport(
  server: DemoServer = { name: 'Bulbasaur', pokedexNumber: 1, favorite: false },
): DemoTransport {
  const calls: DemoCall[] = [];
  const locks = new Map<string, Promise<void>>();
  const transport: DemoTransport = {
    calls,
    server,
    online: true,
    failNextWith: null,
    partialNext: false,
    script: null,
    receipts: new Map(),
    executions: 0,
    dropNextResponse: false,
    authenticatedAs: 'anonymous',
    fetch: async (request: TransportRequest): Promise<TransportResponse> => {
      calls.push({
        operationName: request.operationName,
        variables: request.variables,
        sentDocument: request.persistedQuery === undefined || request.persistedQuery.sendDocument,
        extensions: request.extensions ?? {},
      });
      if (transport.script !== null) {
        return transport.script(request, calls.length - 1);
      }
      if (!transport.online) {
        throw new Error('the network is unreachable');
      }
      if (request.artifact.kind !== 'mutation') {
        return answer(request);
      }
      const key = request.extensions?.['idempotencyKey'];
      if (typeof key !== 'string') {
        return execute(request, null);
      }
      const previous = locks.get(key) ?? Promise.resolve();
      const attempt = previous.then(() => execute(request, key));
      locks.set(
        key,
        attempt.then(
          () => undefined,
          () => undefined,
        ),
      );
      return attempt;
    },
  };

  /**
   * One mutation attempt, holding its key's lock: the receipt when there is one, a 404 for a
   * replay-only request without one, and otherwise the mutation and its receipt.
   */
  async function execute(
    request: TransportRequest,
    key: string | null,
  ): Promise<TransportResponse> {
    const queuedFor = request.extensions?.['queuedFor'];
    if (typeof queuedFor === 'string' && queuedFor !== transport.authenticatedAs) {
      throw new HttpError(
        'the mutation was queued for another user',
        409,
        JSON.stringify({
          errors: [
            { message: 'queued for another user', extensions: { code: 'QUEUED_FOR_ANOTHER_USER' } },
          ],
        }),
      );
    }
    const receipt =
      key === null ? undefined : transport.receipts.get(`${transport.authenticatedAs}/${key}`);
    if (receipt !== undefined) {
      return receipt;
    }
    if (request.extensions?.['replayOnly'] === true) {
      throw new HttpError('no receipt for this key', 404, '{"error":"not found"}');
    }
    const response = await answer(request);
    transport.executions += 1;
    if (key !== null && response.data !== undefined && response.data !== null) {
      transport.receipts.set(`${transport.authenticatedAs}/${key}`, response);
    }
    if (transport.dropNextResponse) {
      transport.dropNextResponse = false;
      throw new Error('the connection dropped before the answer arrived');
    }
    return response;
  }

  /** The demo server's own answer to one request. */
  async function answer(request: TransportRequest): Promise<TransportResponse> {
    if (request.operationName === 'Info') {
      return {
        data: {
          species: {
            __typename: 'Species',
            id: Number(request.variables['id'] ?? 1),
            pokedexNumber: server.pokedexNumber,
            name: server.name,
            favorite: server.favorite,
          },
        },
      };
    }
    if (request.operationName === 'Favorites') {
      return {
        data: {
          favorites: server.favorite
            ? [
                {
                  __typename: 'Species',
                  id: 1,
                  name: server.name,
                  favorite: server.favorite,
                },
              ]
            : [],
        },
      };
    }
    if (request.operationName === 'SetName') {
      const requested = request.variables['name'];
      server.name = typeof requested === 'string' ? requested : server.name;
      return {
        data: {
          setName: {
            __typename: 'SetNameOutput',
            species: {
              __typename: 'Species',
              id: Number(request.variables['id'] ?? 1),
              name: server.name,
            },
          },
        },
      };
    }
    if (request.operationName === 'ToggleFavorite') {
      const failure = transport.failNextWith;
      transport.failNextWith = null;
      if (failure === 'transport') {
        throw new Error('the connection was reset');
      }
      if (failure === 'http400') {
        throw new HttpError(
          'the fixture API rejected the mutation',
          400,
          '{"error":"bad request"}',
        );
      }
      if (failure === 'http401' || failure === 'http403') {
        const status = failure === 'http401' ? 401 : 403;
        throw new HttpError('the session expired', status, '{"error":"unauthenticated"}');
      }
      if (failure === 'graphql') {
        return { errors: [{ message: 'the species does not exist' }] };
      }
      server.favorite = !server.favorite;
      const data = {
        toggleFavorite: {
          __typename: 'ToggleFavoriteOutput',
          species: {
            __typename: 'Species',
            id: Number(request.variables['id'] ?? 1),
            favorite: server.favorite,
          },
        },
      };
      if (transport.partialNext) {
        transport.partialNext = false;
        return { data, errors: [{ message: 'the favourite list is stale' }] };
      }
      return { data };
    }
    throw new Error(`the demo transport does not know "${request.operationName}"`);
  }
  return transport;
}
