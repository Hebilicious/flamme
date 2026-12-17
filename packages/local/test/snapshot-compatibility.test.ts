/**
 * Local-first snapshot compatibility (FLM-13): incompatible cache scope discards the cache half
 * and parks queued mutations for inspection instead of dropping the user's work.
 */
import { describe, expect, it } from 'vitest';

import { createClient } from '@flamme/runtime';
import { createLocalFirst, memoryAdapter, type LocalEvent } from '../src/index.js';
import { infoArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { togglePayload } from './fixture/harness.js';

describe('local-first restore on incompatible snapshot scope (FLM-13)', () => {
  it('discards the old cache half and parks queued mutations instead of dropping them', async () => {
    const adapter = memoryAdapter();
    let sent = 0;

    const oldClient = createClient({
      fetch: async () => ({
        data: {
          species: { __typename: 'Species', id: 1, name: 'OldBuildBulbasaur', favorite: false },
        },
      }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const oldLocal = createLocalFirst({
      client: oldClient,
      adapter,
      online: () => false,
      events: null,
      locks: null,
      channel: null,
    });
    await oldClient.query(infoArtifact(), { variables: { id: 1 } });
    await oldLocal.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await oldLocal.persist();
    expect(oldLocal.queue).toHaveLength(1);
    oldLocal.dispose();

    const newClient = createClient({
      fetch: async () => {
        sent += 1;
        return { data: togglePayload(true) };
      },
      keys: { Species: ['slug'] },
      defaultKeys: ['id'],
    });
    const newLocal = createLocalFirst({
      client: newClient,
      adapter,
      online: () => true,
      events: null,
      locks: null,
      channel: null,
    });
    const events: LocalEvent[] = [];
    newLocal.subscribe((event) => events.push(event));

    await newLocal.restore();

    expect(newClient.cache.storage.hasRecord('Species:1')).toBe(false);
    expect(newLocal.queue).toHaveLength(1);
    expect(newLocal.status.pending).toBe(1);
    expect(newLocal.status.error?.kind).toBe('storage');
    expect(events.some((event) => event.type === 'parked')).toBe(true);
    expect(sent).toBe(0);

    await newLocal.flush();
    expect(sent).toBe(0);

    const parkedId = newLocal.queue[0]?.id ?? '';
    await newLocal.discard(parkedId);
    expect(newLocal.queue).toHaveLength(0);
    expect(newLocal.status.pending).toBe(0);

    newLocal.dispose();
  });
});
