/**
 * Model-based tests for `@flamme-graphql/local`'s queue, persistence, conflict, idempotency, and recovery
 * lifecycle against the real `createHarness()`.
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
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
import {
  projectQueueLifecycle,
  queueLifecycleModel,
  serializeQueueLifecycleState,
  type QueueLifecycleEvent,
  type QueueLifecycleObservation,
  type QueueLifecycleSnapshot,
} from './queue-lifecycle.model.js';

/** Connects `queueLifecycleModel` to a fresh `createHarness()` with durable adapter and transport. */
const queueLifecycleSut: TestSut<QueueLifecycleSnapshot, QueueLifecycleEvent> = {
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
      async send(event: QueueLifecycleEvent): Promise<void> {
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
      read(): QueueLifecycleObservation {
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
  projectModel: projectQueueLifecycle,
};

describe('local-first queue lifecycle model', () => {
  it('achieves 100% state and transition coverage and rejects unhandled flush/resume/retry', async () => {
    const { coverage, results } = await testPaths(queueLifecycleModel, {
      events: {
        MUTATE_NAME: { generate: fc.constant({ name: 'Ivysaur' }) },
        GO_ONLINE_CONFLICT: { generate: fc.constant({ serverName: 'ServerWins' }) },
      },
      samples: 1,
      serializeState: serializeQueueLifecycleState,
      checkUnhandled: {
        FLUSH: true,
        RESUME: true,
        RETRY: true,
      },
      sut: queueLifecycleSut,
    });

    assertTestCoverage(coverage, { stateNodes: 1, transitions: 1 });
    expect(results.length).toBeGreaterThan(0);
  });

  it('preserves cache, queue, snapshot, and idempotency invariants across random sequences', async () => {
    const { coverage } = await propertyTest(queueLifecycleModel, {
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
      sut: queueLifecycleSut,
    });

    expect(coverage.states.covered.length).toBeGreaterThan(0);
  });
});
