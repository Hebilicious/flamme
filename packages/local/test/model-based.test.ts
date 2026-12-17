/**
 * Model-based tests for `@flamme/local`: offline mutation queue, optimistic layers,
 * persistence/rehydration, server-wins conflict resolution, idempotency receipts, and
 * parking/retry/resume/discard lifecycles.
 *
 * Uses XState v6 (`createMachine` + `types`) with `@xstate/test` (`testPaths`, `checkUnhandled`,
 * `assertTestCoverage`, and `propertyTest` with shrinking) against the real `createHarness()`.
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createMachine, types, type EventFromLogic, type SnapshotFrom } from 'xstate';
import { assertTestCoverage, propertyTest, testPaths, type TestSut } from '@xstate/test';

import { DEFAULT_KEY } from '../src/index.js';
import { infoArtifact, setNameArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import {
  createHarness,
  flushQueue,
  namePayload,
  setNameData,
  togglePayload,
  type Harness,
} from './fixture/harness.js';
import { createDemoTransport } from './fixture/transport.js';
import { decodedSnapshot, recordingAdapter } from './helpers.js';

interface QueuedOp {
  readonly kind: 'setName' | 'toggleFavorite';
  readonly name?: string;
  readonly optimisticFavorite?: boolean;
  readonly committedOnServer?: boolean;
}

interface LocalModelContext {
  readonly serverName: string;
  readonly serverFavorite: boolean;
  readonly baseName: string;
  readonly baseFavorite: boolean;
  readonly queue: readonly QueuedOp[];
  readonly executions: number;
  readonly errorKind: 'transport' | 'graphql' | 'auth' | null;
  readonly awaitingCredentials: boolean;
}

interface LocalObservation {
  readonly online: boolean;
  readonly pending: number;
  readonly visibleName: string | null;
  readonly visibleFavorite: boolean | null;
  readonly favoritesIds: readonly number[];
  readonly baseName: unknown;
  readonly baseFavorite: unknown;
  readonly storedBaseName: unknown;
  readonly storedBaseFavorite: unknown;
  readonly storedQueueLength: number;
  readonly errorKind: string | null;
  readonly awaitingCredentials: boolean;
  readonly executions: number;
}

const MAX_QUEUED = 3;

const INITIAL_CONTEXT: LocalModelContext = {
  serverName: 'Bulbasaur',
  serverFavorite: false,
  baseName: 'Bulbasaur',
  baseFavorite: false,
  queue: [],
  executions: 0,
  errorKind: null,
  awaitingCredentials: false,
};

/** Builds a queued `SetName` operation for the model queue. */
function queuedName(name: string): QueuedOp {
  return { kind: 'setName', name };
}

/** Builds a queued `ToggleFavorite` operation for the model queue. */
function queuedToggle(optimisticFavorite: boolean, committedOnServer = false): QueuedOp {
  return committedOnServer
    ? { kind: 'toggleFavorite', optimisticFavorite, committedOnServer: true }
    : { kind: 'toggleFavorite', optimisticFavorite };
}

/** Computes the species name visible through the base cache plus queued optimistic layers. */
function visibleNameOf(context: LocalModelContext): string {
  let name = context.baseName;
  for (const op of context.queue) {
    if (op.kind === 'setName' && op.name !== undefined) {
      name = op.name;
    }
  }
  return name;
}

/** Computes the favorite flag visible through the base cache plus queued optimistic layers. */
function visibleFavoriteOf(context: LocalModelContext): boolean {
  let favorite = context.baseFavorite;
  for (const op of context.queue) {
    if (op.kind === 'toggleFavorite' && op.optimisticFavorite !== undefined) {
      favorite = op.optimisticFavorite;
    }
  }
  return favorite;
}

/** Applies a FIFO drain of the queued operations against the model's server and base cache. */
function drainQueue(context: LocalModelContext, conflictName?: string): LocalModelContext {
  let { serverName, serverFavorite, baseName, baseFavorite, executions } = context;
  for (const op of context.queue) {
    if (op.kind === 'setName' && op.name !== undefined) {
      serverName = conflictName ?? op.name;
      baseName = serverName;
      executions += 1;
    } else if (op.kind === 'toggleFavorite') {
      if (op.committedOnServer !== true) {
        serverFavorite = !serverFavorite;
        executions += 1;
      }
      baseFavorite = serverFavorite;
    }
  }
  return {
    serverName,
    serverFavorite,
    baseName,
    baseFavorite,
    queue: [],
    executions,
    errorKind: null,
    awaitingCredentials: false,
  };
}

const localFirstMachine = createMachine({
  id: 'localFirst',
  schemas: {
    context: types<LocalModelContext>(),
    events: {
      GO_OFFLINE: types<void>(),
      GO_ONLINE_AND_FLUSH: types<void>(),
      GO_ONLINE_CONFLICT: types<{ serverName: string }>(),
      MUTATE_NAME: types<{ name: string }>(),
      MUTATE_TOGGLE: types<void>(),
      MUTATE_TOGGLE_FAIL_TRANSPORT: types<void>(),
      MUTATE_TOGGLE_DROP_RESPONSE: types<void>(),
      MUTATE_TOGGLE_FAIL_GRAPHQL: types<void>(),
      MUTATE_TOGGLE_FAIL_AUTH: types<void>(),
      FIRE_RETRY: types<void>(),
      RETRY: types<void>(),
      RESUME: types<void>(),
      DISCARD_HEAD: types<void>(),
      RELOAD: types<void>(),
      FLUSH: types<void>(),
    },
  },
  initial: 'synced',
  context: INITIAL_CONTEXT,
  states: {
    synced: {
      on: {
        GO_OFFLINE: { target: 'offlineIdle' },
        MUTATE_NAME: {
          context: ({ context, event }) => ({
            serverName: event.name,
            baseName: event.name,
            executions: context.executions + 1,
          }),
        },
        MUTATE_TOGGLE: {
          context: ({ context }) => {
            const next = !context.serverFavorite;
            return {
              serverFavorite: next,
              baseFavorite: next,
              executions: context.executions + 1,
            };
          },
        },
        MUTATE_TOGGLE_FAIL_TRANSPORT: {
          target: 'retrying',
          context: ({ context }) => ({
            queue: [queuedToggle(!visibleFavoriteOf(context))],
            errorKind: 'transport' as const,
          }),
        },
        MUTATE_TOGGLE_DROP_RESPONSE: {
          target: 'retrying',
          context: ({ context }) => ({
            serverFavorite: !context.serverFavorite,
            executions: context.executions + 1,
            queue: [queuedToggle(!visibleFavoriteOf(context), true)],
            errorKind: 'transport' as const,
          }),
        },
        MUTATE_TOGGLE_FAIL_GRAPHQL: {
          target: 'parked',
          context: ({ context }) => ({
            executions: context.executions + 1,
            queue: [queuedToggle(!visibleFavoriteOf(context))],
            errorKind: 'graphql' as const,
          }),
        },
        MUTATE_TOGGLE_FAIL_AUTH: {
          target: 'awaitingCredentials',
          context: ({ context }) => ({
            queue: [queuedToggle(!visibleFavoriteOf(context))],
            errorKind: 'auth' as const,
            awaitingCredentials: true,
          }),
        },
        RELOAD: {
          target: 'synced',
        },
      },
    },
    offlineIdle: {
      on: {
        GO_ONLINE_AND_FLUSH: { target: 'synced' },
        MUTATE_NAME: {
          target: 'offlineQueued',
          context: ({ context, event }) => ({
            queue: [...context.queue, queuedName(event.name)],
          }),
        },
        MUTATE_TOGGLE: {
          target: 'offlineQueued',
          context: ({ context }) => ({
            queue: [...context.queue, queuedToggle(!visibleFavoriteOf(context))],
          }),
        },
        RELOAD: {
          target: 'offlineIdle',
        },
      },
    },
    offlineQueued: {
      on: {
        MUTATE_NAME: ({ context, event }) => {
          if (context.queue.length >= MAX_QUEUED) {
            return undefined;
          }
          return {
            context: {
              queue: [...context.queue, queuedName(event.name)],
            },
          };
        },
        MUTATE_TOGGLE: ({ context }) => {
          if (context.queue.length >= MAX_QUEUED) {
            return undefined;
          }
          return {
            context: {
              queue: [...context.queue, queuedToggle(!visibleFavoriteOf(context))],
            },
          };
        },
        DISCARD_HEAD: ({ context }) => {
          if (context.queue.length <= 1) {
            return { target: 'offlineIdle', context: { queue: [] } };
          }
          return { context: { queue: context.queue.slice(1) } };
        },
        GO_ONLINE_AND_FLUSH: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        GO_ONLINE_CONFLICT: ({ context, event }) => {
          if (!context.queue.some((op) => op.kind === 'setName')) {
            return undefined;
          }
          return {
            target: 'synced',
            context: drainQueue(context, event.serverName),
          };
        },
        RELOAD: {
          target: 'offlineQueued',
        },
      },
    },
    retrying: {
      on: {
        FIRE_RETRY: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        FLUSH: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        RESUME: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        RETRY: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        DISCARD_HEAD: {
          target: 'synced',
          context: ({ context }) => drainQueue({ ...context, queue: context.queue.slice(1) }),
        },
        RELOAD: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
      },
    },
    parked: {
      on: {
        MUTATE_NAME: ({ context, event }) => {
          if (context.queue.length >= MAX_QUEUED) {
            return undefined;
          }
          return {
            context: {
              queue: [...context.queue, queuedName(event.name)],
            },
          };
        },
        RETRY: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        DISCARD_HEAD: {
          target: 'synced',
          context: ({ context }) => drainQueue({ ...context, queue: context.queue.slice(1) }),
        },
        RELOAD: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
      },
    },
    awaitingCredentials: {
      on: {
        MUTATE_NAME: ({ context, event }) => {
          if (context.queue.length >= MAX_QUEUED) {
            return undefined;
          }
          return {
            context: {
              queue: [...context.queue, queuedName(event.name)],
            },
          };
        },
        RESUME: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        RETRY: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        DISCARD_HEAD: ({ context }) => {
          if (context.queue.length <= 1) {
            return undefined;
          }
          return {
            context: {
              queue: context.queue.slice(1),
              errorKind: null,
            },
          };
        },
        RELOAD: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
      },
    },
  },
});

type LocalSnapshot = SnapshotFrom<typeof localFirstMachine>;
type LocalModelEvent = EventFromLogic<typeof localFirstMachine>;

/** Computes whether Species:1 is in `FavoriteSpecies` after replaying every queued toggle op. */
function favoritesMembershipOf(context: LocalModelContext): boolean {
  let inList = context.baseFavorite;
  for (const op of context.queue) {
    if (op.kind === 'toggleFavorite') {
      inList = !inList;
    }
  }
  return inList;
}

/** Projects the model snapshot onto the exact observable fields read from the real harness. */
function projectModel(snapshot: LocalSnapshot): LocalObservation {
  const { context } = snapshot;
  const online = !snapshot.matches('offlineIdle') && !snapshot.matches('offlineQueued');
  const visibleFavorite = visibleFavoriteOf(context);
  return {
    online,
    pending: context.queue.length,
    visibleName: visibleNameOf(context),
    visibleFavorite,
    favoritesIds: favoritesMembershipOf(context) ? [1] : [],
    baseName: context.baseName,
    baseFavorite: context.baseFavorite,
    storedBaseName: context.baseName,
    storedBaseFavorite: context.baseFavorite,
    storedQueueLength: context.queue.length,
    errorKind: context.errorKind,
    awaitingCredentials: context.awaitingCredentials,
    executions: context.executions,
  };
}

/** Connects the model to a fresh `createHarness()` with durable adapter and controllable transport. */
const localFirstSut: TestSut<LocalSnapshot, LocalModelEvent> = {
  async create() {
    const adapter = recordingAdapter();
    let harness: Harness = createHarness({
      adapter,
      withPlugin: true,
      retry: { initialDelayMs: 50, maxDelayMs: 1000, factor: 2 },
    });
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    await flushQueue();

    const toggleCurrent = async (): Promise<void> => {
      const current = harness.readSpecies()?.favorite ?? false;
      await harness.local.mutate(toggleFavoriteArtifact(), {
        variables: { id: 1 },
        optimistic: togglePayload(!current),
      });
      await flushQueue();
    };

    const reload = async (): Promise<void> => {
      const wasOnline = harness.transport.online;
      const serverSnapshot = { ...harness.transport.server };
      const receiptsSnapshot = new Map(harness.transport.receipts);
      const executionsBefore = harness.transport.executions;
      harness.dispose();

      const nextTransport = createDemoTransport(serverSnapshot);
      nextTransport.online = wasOnline;
      nextTransport.executions = executionsBefore;
      for (const [key, receipt] of receiptsSnapshot) {
        nextTransport.receipts.set(key, receipt);
      }

      harness = createHarness({
        adapter,
        transport: nextTransport,
        withPlugin: true,
        retry: { initialDelayMs: 50, maxDelayMs: 1000, factor: 2 },
      });
      await harness.local.restore();
      await flushQueue();
    };

    return {
      async send(event: LocalModelEvent): Promise<void> {
        switch (event.type) {
          case 'GO_OFFLINE':
            harness.transport.online = false;
            return;
          case 'GO_ONLINE_AND_FLUSH':
            harness.transport.online = true;
            await harness.local.flush();
            await flushQueue();
            return;
          case 'GO_ONLINE_CONFLICT': {
            harness.transport.online = true;
            const originalFetch = harness.transport.fetch;
            const scriptHandler = async (
              request: Parameters<typeof originalFetch>[0],
            ): ReturnType<typeof originalFetch> => {
              if (request.operationName === 'SetName') {
                harness.transport.server.name = event.serverName;
                harness.transport.executions += 1;
                return { data: setNameData(event.serverName) };
              }
              harness.transport.script = null;
              try {
                return await originalFetch(request, new AbortController().signal);
              } finally {
                harness.transport.script = scriptHandler;
              }
            };
            harness.transport.script = scriptHandler;
            try {
              await harness.local.flush();
              await flushQueue();
            } finally {
              harness.transport.script = null;
            }
            return;
          }
          case 'MUTATE_NAME':
            await harness.local.mutate(setNameArtifact(), {
              variables: { id: 1, name: event.name },
              optimistic: namePayload(event.name),
            });
            await flushQueue();
            return;
          case 'MUTATE_TOGGLE':
            await toggleCurrent();
            return;
          case 'MUTATE_TOGGLE_FAIL_TRANSPORT':
            harness.transport.failNextWith = 'transport';
            await toggleCurrent();
            return;
          case 'MUTATE_TOGGLE_DROP_RESPONSE':
            harness.transport.dropNextResponse = true;
            await toggleCurrent();
            return;
          case 'MUTATE_TOGGLE_FAIL_GRAPHQL':
            harness.transport.failNextWith = 'graphql';
            await toggleCurrent();
            return;
          case 'MUTATE_TOGGLE_FAIL_AUTH':
            harness.transport.failNextWith = 'http401';
            await toggleCurrent();
            return;
          case 'FIRE_RETRY':
            await harness.fireRetry();
            return;
          case 'RETRY':
            await harness.local.retry();
            await flushQueue();
            return;
          case 'RESUME':
            await harness.local.resume();
            await flushQueue();
            return;
          case 'DISCARD_HEAD': {
            const head = harness.local.queue[0];
            if (head === undefined) {
              throw new Error('DISCARD_HEAD sent with an empty queue');
            }
            await harness.local.discard(head.id);
            await flushQueue();
            return;
          }
          case 'RELOAD':
            await reload();
            return;
          case 'FLUSH':
            await harness.local.flush();
            await flushQueue();
            return;
        }
      },
      read(): LocalObservation {
        const species = harness.readSpecies();
        const serialized = harness.client.serialize();
        const raw = adapter.read(DEFAULT_KEY);
        if (raw === null) {
          throw new Error('expected durable snapshot in adapter');
        }
        const stored = decodedSnapshot(raw);
        return {
          online: harness.transport.online,
          pending: harness.local.status.pending,
          visibleName: species?.name ?? null,
          visibleFavorite: species?.favorite ?? null,
          favoritesIds: harness.readFavorites().map((entry) => entry.id),
          baseName: serialized.records['Species:1']?.['name'],
          baseFavorite: serialized.records['Species:1']?.['favorite'],
          storedBaseName: stored.cache.records['Species:1']?.['name'],
          storedBaseFavorite: stored.cache.records['Species:1']?.['favorite'],
          storedQueueLength: stored.queue.length,
          errorKind: harness.local.status.error?.kind ?? null,
          awaitingCredentials: harness.local.status.awaitingCredentials,
          executions: harness.transport.executions,
        };
      },
      check(): void {
        expect(harness.local.queue).toHaveLength(harness.local.status.pending);
        expect(harness.client.cache.storage.layers).toHaveLength(1 + harness.local.queue.length);
        expect(harness.local.status.syncing).toBe(false);
        expect(harness.local.status.durable).toBe(true);
        const queryRead = harness.client.readQuery(infoArtifact(), { id: 1 });
        expect(queryRead.stale).toBe(false);
        expect(queryRead.partial).toBe(false);
      },
      dispose(): void {
        harness.dispose();
      },
    };
  },
  projectModel,
};

/**
 * Collapses equivalent context values for finite graph traversal in `testPaths()` while keeping
 * queue shape, conflict eligibility, and error state distinct.
 */
function serializeLocalState(snapshot: LocalSnapshot): string {
  const { context } = snapshot;
  const shape = context.queue
    .map((op) => `${op.kind}:${op.committedOnServer === true ? 'sent' : 'new'}`)
    .join(',');
  return `${JSON.stringify(snapshot.value)}|q=${shape}|err=${context.errorKind ?? 'none'}|auth=${String(context.awaitingCredentials)}`;
}

describe('local-first model-based testing', () => {
  it('achieves 100% state and transition coverage across the local-first lifecycle', async () => {
    const { coverage, results } = await testPaths(localFirstMachine, {
      pathGenerator: 'edges',
      events: {
        MUTATE_NAME: { generate: fc.constant({ name: 'Ivysaur' }) },
        GO_ONLINE_CONFLICT: { generate: fc.constant({ serverName: 'ServerWins' }) },
      },
      samples: 1,
      serializeState: serializeLocalState,
      sut: localFirstSut,
    });

    assertTestCoverage(coverage, { stateNodes: 1, transitions: 1 });
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((entry) => entry.passed)).toBe(true);
  });

  it('covers offline reload, conflict, idempotency, backoff, parking, and auth-hold scenarios', async () => {
    const { results } = await testPaths(localFirstMachine, {
      events: {
        MUTATE_NAME: { generate: fc.constant({ name: 'Ivysaur' }) },
        GO_ONLINE_CONFLICT: { generate: fc.constant({ serverName: 'ServerWins' }) },
      },
      samples: 1,
      serializeState: serializeLocalState,
      cover: {
        requirements: {
          'offline write survives reload and drains online': [
            ({ event }) => event.type === 'GO_OFFLINE',
            ({ event }) => event.type === 'MUTATE_NAME',
            ({ event }) => event.type === 'RELOAD',
            ({ event }) => event.type === 'GO_ONLINE_AND_FLUSH',
          ],
          'server wins on conflict after offline edit': [
            ({ event }) => event.type === 'GO_OFFLINE',
            ({ event }) => event.type === 'MUTATE_NAME',
            ({ event }) => event.type === 'GO_ONLINE_CONFLICT',
          ],
          'dropped response recovers once via idempotency receipt on reload': [
            ({ event }) => event.type === 'MUTATE_TOGGLE_DROP_RESPONSE',
            ({ event }) => event.type === 'RELOAD',
          ],
          'transport failure retries via scheduled backoff': [
            ({ event }) => event.type === 'MUTATE_TOGGLE_FAIL_TRANSPORT',
            ({ event }) => event.type === 'FIRE_RETRY',
          ],
          'graphql error parks queue, accepts later writes, and drains on discard': [
            ({ event }) => event.type === 'MUTATE_TOGGLE_FAIL_GRAPHQL',
            ({ event }) => event.type === 'MUTATE_NAME',
            ({ event }) => event.type === 'DISCARD_HEAD',
          ],
          'auth hold resumes and drains queued mutations': [
            ({ event }) => event.type === 'MUTATE_TOGGLE_FAIL_AUTH',
            ({ event }) => event.type === 'MUTATE_NAME',
            ({ event }) => event.type === 'RESUME',
          ],
        },
      },
      sut: localFirstSut,
    });

    expect(results.length).toBeGreaterThan(0);
    expect(results.every((entry) => entry.passed)).toBe(true);
  });

  it('treats flush, resume, and retry as no-ops in states where the model rejects them', async () => {
    const { results } = await testPaths(localFirstMachine, {
      events: {
        MUTATE_NAME: { generate: fc.constant({ name: 'Ivysaur' }) },
        GO_ONLINE_CONFLICT: { generate: fc.constant({ serverName: 'ServerWins' }) },
      },
      samples: 1,
      serializeState: serializeLocalState,
      checkUnhandled: {
        FLUSH: true,
        RESUME: true,
        RETRY: true,
      },
      sut: localFirstSut,
    });

    expect(results.length).toBeGreaterThan(0);
    expect(results.every((entry) => entry.passed)).toBe(true);
  });

  it('preserves cache, queue, snapshot, and idempotency invariants across random sequences', async () => {
    await propertyTest(localFirstMachine, {
      seed: 20261217,
      numRuns: 35,
      maxCommands: 16,
      events: {
        GO_OFFLINE: { generate: fc.constant({}), offModel: 'unsendable' },
        GO_ONLINE_AND_FLUSH: { generate: fc.constant({}), offModel: 'unsendable' },
        GO_ONLINE_CONFLICT: {
          generate: fc.record({
            serverName: fc.constantFrom('Venusaur', 'Charizard', 'ServerOverride'),
          }),
          offModel: 'unsendable',
        },
        MUTATE_NAME: {
          generate: fc.record({
            name: fc.constantFrom('Ivysaur', 'Venusaur', 'Squirtle', 'Pikachu'),
          }),
          offModel: 'unsendable',
        },
        MUTATE_TOGGLE: { generate: fc.constant({}), offModel: 'unsendable' },
        MUTATE_TOGGLE_FAIL_TRANSPORT: { generate: fc.constant({}), offModel: 'unsendable' },
        MUTATE_TOGGLE_DROP_RESPONSE: { generate: fc.constant({}), offModel: 'unsendable' },
        MUTATE_TOGGLE_FAIL_GRAPHQL: { generate: fc.constant({}), offModel: 'unsendable' },
        MUTATE_TOGGLE_FAIL_AUTH: { generate: fc.constant({}), offModel: 'unsendable' },
        FIRE_RETRY: { generate: fc.constant({}), offModel: 'unsendable' },
        RETRY: fc.constant({}),
        RESUME: fc.constant({}),
        DISCARD_HEAD: { generate: fc.constant({}), offModel: 'unsendable' },
        RELOAD: { generate: fc.constant({}), offModel: 'unsendable' },
        FLUSH: fc.constant({}),
      },
      sut: localFirstSut,
      invariant: ({ snapshot }) => {
        expect(snapshot.context.queue.length).toBeLessThanOrEqual(MAX_QUEUED);
        const idle = snapshot.matches('synced') || snapshot.matches('offlineIdle');
        expect(
          !idle || (snapshot.context.queue.length === 0 && snapshot.context.errorKind === null),
        ).toBe(true);
      },
    });
  });
});
