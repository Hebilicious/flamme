/**
 * The app's client module (`spec/spec.md` §8.1).
 *
 * The transport is the only I/O the app owns: a POST of `{ query, variables, operationName }` to the
 * bundled fixture at `/graphql`. `createAppClient()` builds the per-app container (one client per
 * page load, per request on the server) with the cache-key map the compiler generated, so the
 * `flamme.config.ts` key configuration is never duplicated at runtime.
 *
 * Local-first is a **mode of that container**, not a second one: `createFlamme({ local })` builds the
 * durable store, places its pipeline plugin in the client's plugin list (which is why the factory
 * builds the client rather than taking one), and installs it with `flamme.plugin`. `flamme.ready` is
 * the restore, and `main.ts` awaits it before the router exists.
 */
import {
  browserAdapter,
  type LocalAdapter,
  type LocalFirst,
  type LocalQueryMaxAge,
  type OnlineSource,
} from '@flamme-graphql/local';
import {
  HttpError,
  INCREMENTAL_ACCEPT,
  isMultipart,
  readMultipartResponse,
  type SerializedCache,
  type TransportFn,
  type TransportResponse,
} from '@flamme-graphql/runtime';
import { createFlamme, type FlammeApp } from '@flamme-graphql/vue';
import { cacheKeys, defaultKeys } from '$flamme';
import { withDeviceTeams } from './device-teams.js';
import Teams from './documents/Teams.gql';
import { createTelemetryPlugin, instrumentTransport, recordSyncEvent } from './telemetry.js';

/** The fixture endpoint `vite.config.ts` mounts from `server/handler.ts`. */
export const ENDPOINT = '/graphql';

/**
 * The adapter key of the app's durable snapshot (`@flamme-graphql/local`'s own default is
 * `'flamme.local.v1'`). Named here so a test can read exactly what the app wrote.
 */
export const LOCAL_SNAPSHOT_KEY = 'pokedex.local.v1';

/** Default persistence lifetime for Pokédex cached queries: 24 hours from fetch. */
export const DEFAULT_POKEDEX_MAX_AGE = 24 * 60 * 60 * 1000;

/** Persistence lifetime for Pokédex detail pages (`Info` / composed `[[id]]` route): 1 hour. */
export const DETAIL_POKEDEX_MAX_AGE = 60 * 60 * 1000;

/**
 * Per-route persistence lifetimes for Pokédex documents (milliseconds from fetch).
 *
 * Detail documents (`Info` and its composed route artifact `Route__id__*`) expire after 1 hour;
 * dex list documents (`SpeciesList`, `Routedex_*`) and other queries inherit the 24-hour default.
 */
export const POKEDEX_QUERY_MAX_AGE: LocalQueryMaxAge = (artifact) =>
  artifact.name === 'Info' || artifact.name.startsWith('Route__id__')
    ? DETAIL_POKEDEX_MAX_AGE
    : undefined;

/** A JSON body is a transport response when it is an object (all of its fields are optional). */
function isTransportResponse(value: unknown): value is TransportResponse {
  return typeof value === 'object' && value !== null;
}

/** Options for {@link createTransport}. */
export interface TransportOptions {
  /**
   * Fall back to the lazy in-browser GraphQL engine when the browser is offline or `/graphql` is
   * unreachable over the network. Enabled for the browser app's default {@link transport}.
   */
  readonly offlineFallback?: boolean;
}

/** Preloads the code-split offline GraphQL engine chunk so it is cached before going offline. */
export async function warmOfflineEngine(): Promise<void> {
  try {
    const engine = await import('./offline-graphql.js');
    engine.initOfflineEngine();
  } catch {
    return;
  }
}

async function runOfflineFallback(request: Parameters<TransportFn>[0]): Promise<TransportResponse> {
  const { executeOfflineGraphQL } = await import('./offline-graphql.js');
  return executeOfflineGraphQL(request);
}

/**
 * Builds the POST transport for one endpoint. The integration test reuses this exact function with
 * an absolute URL, so the code under test is the app's transport, not a test double.
 */
export function createTransport(endpoint: string, options: TransportOptions = {}): TransportFn {
  const offlineFallback = options.offlineFallback === true;
  return async (request, signal) => {
    const isMutation = request.artifact.kind === 'mutation';
    if (offlineFallback && !isMutation && typeof navigator !== 'undefined' && !navigator.onLine) {
      return runOfflineFallback(request);
    }
    const incremental =
      request.artifact.deferred !== undefined && request.artifact.deferred.length > 0;
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(incremental ? { accept: INCREMENTAL_ACCEPT } : {}),
        },
        body: JSON.stringify({
          query: request.query,
          variables: request.variables,
          operationName: request.operationName,
        }),
        signal,
      });
    } catch (error) {
      if (offlineFallback && !isMutation && !signal?.aborted) {
        return runOfflineFallback(request);
      }
      throw error;
    }
    if (!response.ok) {
      throw new HttpError(
        `the fixture API answered ${response.status} for ${request.operationName}`,
        response.status,
        await response.text(),
      );
    }
    if (isMultipart(response)) {
      return readMultipartResponse(response);
    }
    const body: unknown = await response.json();
    if (!isTransportResponse(body)) {
      throw new HttpError(
        `the fixture API answered a non-object body for ${request.operationName}`,
        response.status,
        JSON.stringify(body),
      );
    }
    return body;
  };
}

/** The app's transport: a POST to the fixture API at `/graphql` with automatic offline fallback. */
export const transport: TransportFn = createTransport(ENDPOINT, { offlineFallback: true });

/** Options for {@link createAppClient}: tests replace the transport and never touch the network. */
export interface AppClientOptions {
  /** Transport override; defaults to {@link transport}. */
  readonly fetch?: TransportFn;
  /** A cache payload to hydrate synchronously before the app mounts (§8.11). */
  readonly hydrate?: SerializedCache;
  /** Where the durable snapshot lives. Default IndexedDB, then `localStorage`, then memory. */
  readonly adapter?: LocalAdapter;
  /** Where the teams live. Default `localStorage`, apart from the snapshot, which expires. */
  readonly teams?: LocalAdapter;
  /** The adapter key of the snapshot. Default {@link LOCAL_SNAPSHOT_KEY}. */
  readonly key?: string;
  /**
   * Connectivity source. Default the platform's (`navigator.onLine`); a test or a host that knows
   * better passes its own, and the store also listens for the browser's `online`/`offline` events.
   */
  readonly online?: OnlineSource;
  /** Clock override for persistence expiry tests. */
  readonly now?: () => number;
}

/** The app's Flamme container, plus the local-first store that makes it durable and offline-capable. */
export interface AppClient extends FlammeApp {
  /** The durable cache, the queue of local writes and their replay. */
  readonly local: LocalFirst;
  /** Resolves once the snapshot is restored and the teams of this device are in the cache. */
  readonly ready: Promise<void>;
}

/** The operation an earlier version queued for a party the server no longer keeps. */
const RETIRED_MUTATION = 'SetParty';

/** Restores the snapshot, then puts the stored teams over whatever it remembered of them. */
async function start({ client, ready }: FlammeApp, local: LocalFirst): Promise<void> {
  await ready;
  for (const { id, artifact } of local.queue)
    if (artifact.name === RETIRED_MUTATION) void local.discard(id);
  await client.query(Teams, { policy: 'NetworkOnly' });
}

/**
 * Builds the app's Flamme container with the spec §8.1 entry point: `createFlamme` builds the
 * runtime's `createClient` inside its detached scope. Called once per page load (never at module
 * scope, §8.11) so the cache and its subscriptions cannot leak between requests or tests.
 *
 * The teams are the one part of the graph the device owns (`src/device-teams.ts`): an adapter in
 * front of the transport answers them from the browser's storage.
 *
 * The local-first store is part of the same call: `local` is a mode of `createFlamme`, which builds
 * the store, adds its plugin to the client it is building, and installs it with `flamme.plugin`.
 * The restore is deliberately **not** awaited here: `main.ts` (and a test) awaits `flamme.ready`
 * before the first render.
 */
export function createAppClient(options: AppClientOptions = {}): AppClient {
  const flamme = createFlamme({
    ...withDeviceTeams(instrumentTransport(options.fetch ?? transport), options.teams),
    plugins: [createTelemetryPlugin()],
    keys: cacheKeys,
    defaultKeys,
    local: {
      adapter: options.adapter ?? browserAdapter(),
      key: options.key ?? LOCAL_SNAPSHOT_KEY,
      maxAge: DEFAULT_POKEDEX_MAX_AGE,
      queryMaxAge: POKEDEX_QUERY_MAX_AGE,
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.online === undefined ? {} : { online: options.online }),
    },
    ...(options.hydrate === undefined ? {} : { hydrate: options.hydrate }),
  });
  const local = flamme.local;
  if (local === null) {
    throw new Error('createFlamme() built no local store although the app asked for one');
  }
  local.subscribe(recordSyncEvent);
  const ready = start(flamme, local);
  ready.catch(() => undefined);
  return { ...flamme, local, ready };
}
