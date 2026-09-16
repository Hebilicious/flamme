/**
 * The unit-test harness: a real client, a real local-first store, an injectable adapter, a live
 * connectivity switch and a fake retry scheduler, over the demo's documents.
 *
 * The batch tests do not go through the app shell (that is `demo.test.ts`'s job); they drive
 * `local.mutate()` and `local.flush()` directly against the same artifacts and the same cache, so a
 * failure here is a failure of the store's rules rather than of a component.
 */
import { createClient } from '@flamme/runtime';
import type { Client, TransportFn, TransportRequest, TransportResponse } from '@flamme/runtime';
import { createLocalFirst } from '@flamme/local';
import type { LocalFirst, LocalRetryOptions, LocalScheduler } from '@flamme/local';

import { recordingAdapter, type RecordingAdapter } from '../helpers.js';
import {
  FAVORITES_LIST,
  favoritesArtifact,
  infoArtifact,
  setNameArtifact,
  toggleFavoriteArtifact,
  type FavoritesData,
  type SpeciesData,
} from './documents.js';
import { createDemoTransport, type DemoTransport } from './transport.js';

/** One scheduled retry the fake scheduler is holding. */
export interface ScheduledRetry {
  readonly delayMs: number;
  readonly run: () => void;
  cancelled: boolean;
}

/**
 * Every persist window a fake scheduler is holding, across the whole test file.
 *
 * Module-level on purpose: {@link flushQueue} is a free function, and every existing test awaits it
 * to mean "the store has written everything it owed". The window is the only thing left open when it
 * returns, so it closes the windows the schedulers recorded.
 */
const openWindows: ScheduledRetry[] = [];

/** Records a persist window instead of running it, so a test closes it explicitly. */
const recordWindow: LocalScheduler = (run, delayMs) => {
  const entry: ScheduledRetry = { delayMs, run, cancelled: false };
  openWindows.push(entry);
  return () => {
    entry.cancelled = true;
  };
};

/** The delays the store asked for, for the assertions about the default window. */
export const persistDelays: number[] = [];

/**
 * Runs every open persist window (as its timer would) and lets the writes settle.
 *
 * Recursive rather than a loop: a persist may itself write to the cache and open another window, and
 * a bounded number of turns is what keeps that from running away. The awaits sit outside the loop so
 * the windows of one turn fire together.
 */
export async function closePersistWindows(turn = 0): Promise<void> {
  const pending = openWindows.filter((entry) => !entry.cancelled);
  if (pending.length === 0 || turn >= 4) {
    return;
  }
  for (const entry of pending) {
    entry.cancelled = true;
    entry.run();
  }
  await Promise.all(Array.from({ length: 8 }, async () => undefined));
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  return closePersistWindows(turn + 1);
}

/** The harness's seams and handles. */
export interface Harness {
  readonly client: Client;
  readonly local: LocalFirst;
  readonly adapter: RecordingAdapter;
  readonly transport: DemoTransport;
  /** Every retry the store scheduled, oldest first. */
  readonly scheduled: readonly ScheduledRetry[];
  /** Runs the first pending retry (as the timer would) and lets its flush settle. */
  fireRetry(): Promise<void>;
  /** The species record as the cache reads it, or `null`. */
  readSpecies(id?: number): SpeciesData['species'];
  /** The favourites list as the cache reads it. */
  readFavorites(): FavoritesData['favorites'];
  /** The operations the transport was asked for, in order. */
  operations(): string[];
  /** The local-first options a test overrode, for the assertions about defaults. */
  dispose(): void;
}

/** Options of {@link createHarness}. */
export interface HarnessOptions {
  readonly adapter?: RecordingAdapter;
  readonly online?: () => boolean;
  readonly retry?: LocalRetryOptions;
  readonly maxAttempts?: number;
  readonly transport?: DemoTransport;
  readonly key?: string;
  /** The clock the store reads, for the tests that drive the persist window's ceiling. */
  readonly now?: () => number;
  /** Registers `local.plugin` on the client, the way `createFlamme({ plugins })` does. */
  readonly withPlugin?: boolean;
  /** Client configuration overrides (persisted queries, a different key map). */
  readonly client?: { readonly persistedQueries?: boolean };
}

/** Builds the harness. Nothing is hydrated: a test calls `local.restore()` when it means to. */
export function createHarness(options: HarnessOptions = {}): Harness {
  const adapter = options.adapter ?? recordingAdapter();
  // the demo transport object *is* the harness transport: its `online`/`failNext`/`script` switches
  // are read by the closure that builds its answers, so a test mutates the same object the fetch uses
  const transport = options.transport ?? createDemoTransport();
  const scheduled: ScheduledRetry[] = [];
  const schedule: LocalScheduler = (run, delayMs) => {
    const entry: ScheduledRetry = { delayMs, run, cancelled: false };
    scheduled.push(entry);
    return () => {
      entry.cancelled = true;
    };
  };
  const online = options.online ?? ((): boolean => transport.online);
  const local = createLocalFirst({
    adapter,
    online,
    schedule,
    // the persist window is recorded rather than left to a real timer, so a test closes it when it
    // means "the write landed"; `closePersistWindows` (inside `flushQueue`) is that close
    persist: {
      schedule: (run, delayMs) => {
        persistDelays.push(delayMs);
        return recordWindow(run, delayMs);
      },
    },
    ...(options.retry === undefined ? {} : { retry: options.retry }),
    ...(options.maxAttempts === undefined ? {} : { maxAttempts: options.maxAttempts }),
    ...(options.key === undefined ? {} : { key: options.key }),
    ...(options.now === undefined ? {} : { now: options.now }),
    events: null,
  });
  const client = createClient({
    fetch: transport.fetch,
    keys: { Species: ['id'] },
    defaultKeys: ['id'],
    ...(options.withPlugin === true ? { plugins: [local.plugin] } : {}),
    ...(options.client?.persistedQueries === true ? { persistedQueries: true } : {}),
  });
  local.connect(client);
  // the favourites bar's query has already run in these tests, so the list is registered; without
  // that, `applyOperations` reports FLM4003 for the mutation's toggle (the demo app covers the
  // registration path itself, by loading `Favorites` first)
  client.cache.lists.register(FAVORITES_LIST.name, FAVORITES_LIST);

  const info = infoArtifact();
  const favorites = favoritesArtifact();
  return {
    client,
    local,
    adapter,
    transport,
    scheduled,
    async fireRetry(): Promise<void> {
      const entry = scheduled.find((candidate) => !candidate.cancelled);
      if (entry === undefined) {
        throw new Error('no retry was scheduled');
      }
      // the timer fired: the canceller is spent, and the run may schedule the next one
      entry.cancelled = true;
      entry.run();
      await flushQueue();
    },
    readSpecies(id = 1): SpeciesData['species'] {
      return client.readQuery(info, { id }).data?.species ?? null;
    },
    readFavorites(): FavoritesData['favorites'] {
      return client.readQuery(favorites, {}).data?.favorites ?? [];
    },
    operations(): string[] {
      return transport.calls.map((call) => call.operationName);
    },
    dispose(): void {
      local.dispose();
      client.dispose();
    },
  };
}

/** The demo `ToggleFavorite` and `SetName` artifacts, re-exported so a test names them once. */
export const toggleFavorite = toggleFavoriteArtifact;
/** The demo `SetName` artifact factory. */
export const setName = setNameArtifact;

/** Lets the queue's promises (delivery, persistence, notification) settle. */
export async function flushQueue(): Promise<void> {
  // several microtask turns for the promise chain, then one macrotask for anything scheduled
  await Promise.all(Array.from({ length: 8 }, async () => undefined));
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  // the persist window is trailing: the write lands when it closes, which is what this means
  await closePersistWindows();
  await Promise.resolve();
}

/** The optimistic payload a toggle writes, for the given target value. */
export function togglePayload(favorite: boolean): Record<string, unknown> {
  return { toggleFavorite: { species: { id: 1, favorite } } };
}

/** The optimistic payload a rename writes. */
export function namePayload(name: string): Record<string, unknown> {
  return { setName: { species: { id: 1, name } } };
}

/** The `SetName` result a scripted transport answers with (the payload, `__typename` included). */
export function setNameData(name: string): Record<string, unknown> {
  return { setName: { species: { __typename: 'Species', id: 1, name } } };
}

/** The `ToggleFavorite` result a scripted transport answers with. */
export function toggleData(favorite: boolean): Record<string, unknown> {
  return { toggleFavorite: { species: { __typename: 'Species', id: 1, favorite } } };
}

/** The `Info` result a scripted transport answers with. */
export function speciesData(
  overrides: Partial<{ name: string; favorite: boolean }> = {},
): Record<string, unknown> {
  return {
    species: {
      __typename: 'Species',
      id: 1,
      pokedexNumber: 1,
      name: overrides.name ?? 'Bulbasaur',
      favorite: overrides.favorite ?? false,
    },
  };
}

/** A transport handler that answers the demo's three operations out of a mutable species state. */
export function serverState(state: { name: string; favorite: boolean }): TransportFn {
  return async (request: TransportRequest): Promise<TransportResponse> => {
    if (request.operationName === 'Info') {
      return { data: speciesData(state) };
    }
    if (request.operationName === 'Favorites') {
      return { data: { favorites: [] } };
    }
    if (request.operationName === 'ToggleFavorite') {
      state.favorite = !state.favorite;
      return { data: toggleData(state.favorite) };
    }
    if (request.operationName === 'SetName') {
      const requested = request.variables['name'];
      state.name = typeof requested === 'string' ? requested : state.name;
      return { data: setNameData(state.name) };
    }
    throw new Error(`unexpected operation ${request.operationName}`);
  };
}
