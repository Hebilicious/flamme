import { describe, expect, it } from 'vitest';

import { requestLog } from '@flamme-graphql/runtime/testing';

import { infoArtifact, setNameArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { createHarness, flushQueue, namePayload, togglePayload } from './fixture/harness.js';

describe('offline-replay causal tracing', () => {
  it('emits DEV-only offline-replay traces with entry detail and outcome on outbox delivery', async () => {
    const harness = createHarness();
    const log = requestLog(harness.client);

    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Ivysaur' },
      optimistic: namePayload('Ivysaur'),
    });
    await flushQueue();
    const entryId = harness.local.queue[0]?.id;
    expect(entryId).toBeDefined();

    harness.transport.online = true;
    await harness.local.flush();
    await flushQueue();

    const replay = log.entries.find((entry) => entry.cause.reason === 'offline-replay');
    expect(replay).toBeDefined();
    expect(replay?.operationName).toBe('SetName');
    expect(replay?.cause.detail).toBe(entryId);
    expect(replay?.outcome).toBe('network');
    expect(replay?.correlationId).toBeGreaterThan(log.entries[0]?.correlationId ?? 0);

    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    harness.transport.online = true;
    harness.transport.failNextWith = 'transport';
    await harness.local.flush();

    const failedReplay = log.entries.at(-1);
    expect(failedReplay?.cause.reason).toBe('offline-replay');
    expect(failedReplay?.outcome).toBe('failed');
    expect(failedReplay?.errors.length).toBeGreaterThan(0);

    log.stop();
    harness.dispose();
  });
});
