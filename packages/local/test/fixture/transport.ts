/**
 * The fixture API's transport: a recording, switchable transport with a real server-side state.
 *
 * It is a transport and not a mock of the client: `createClient({ fetch })` gets this function, so
 * every request the demo makes goes through the same pipeline the Pokédex uses. `online` is the
 * connectivity switch; a request made while it is `false` rejects the way a real fetch does when the
 * network is gone, which is what the local-first layer classifies as retryable.
 */
import { HttpError } from '@flamme/runtime';
import type { TransportFn, TransportRequest, TransportResponse } from '@flamme/runtime';

/** One recorded request, in the order the client made it. */
export interface DemoCall {
  readonly operationName: string;
  readonly variables: Readonly<Record<string, unknown>>;
  /** `true` when the request was the APQ retry that carries the document. */
  readonly sentDocument: boolean;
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
  failNextWith: 'graphql' | 'http400' | 'transport' | null;
  /** Makes the next `ToggleFavorite` answer with a payload *and* errors (a partial success). */
  partialNext: boolean;
  /**
   * Replaces the answer for the next call when set. The request is still recorded, so a test can
   * script a response and keep asserting what was sent; `null` restores the demo's own answers.
   */
  script: ((request: TransportRequest, call: number) => TransportResponse | Promise<TransportResponse>) | null;
}

/** Builds the transport. `server` is mutated by a successful `ToggleFavorite`. */
export function createDemoTransport(
  server: DemoServer = { name: 'Bulbasaur', pokedexNumber: 1, favorite: false },
): DemoTransport {
  const calls: DemoCall[] = [];
  const transport: DemoTransport = {
    calls,
    server,
    online: true,
    failNextWith: null,
    partialNext: false,
    script: null,
    fetch: async (request: TransportRequest): Promise<TransportResponse> => {
      calls.push({
        operationName: request.operationName,
        variables: request.variables,
        sentDocument: request.persistedQuery === undefined || request.persistedQuery.sendDocument,
      });
      if (transport.script !== null) {
        return transport.script(request, calls.length - 1);
      }
      if (!transport.online) {
        throw new Error('the network is unreachable');
      }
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
              species: { __typename: 'Species', id: Number(request.variables['id'] ?? 1), name: server.name },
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
          throw new HttpError('the fixture API rejected the mutation', 400, '{"error":"bad request"}');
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
    },
  };
  return transport;
}
