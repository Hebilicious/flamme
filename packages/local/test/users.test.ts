/**
 * One queue per user: a user's snapshot and pending writes are never loaded, shown or delivered in
 * another user's session, a switch needs no reload, and the server refuses an entry queued for
 * another user even when the app forgot to switch.
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_KEY } from '../src/index.js';
import { infoArtifact, setNameArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { createHarness, flushQueue, speciesData, togglePayload } from './fixture/harness.js';
import { createDemoTransport, type DemoTransport } from './fixture/transport.js';
import {
  channelHub,
  decodedSnapshot,
  fakeLocks,
  gate,
  recordingAdapter,
  waitFor,
} from './helpers.js';

/** The mutations the server was asked to run. */
function mutations(transport: DemoTransport): string[] {
  return transport.calls
    .filter((call) => call.operationName === 'ToggleFavorite')
    .map((call) => String(call.extensions['queuedFor']));
}

describe('a store with a user', () => {
  it('keeps the user’s snapshot under its own key and stamps every entry', async () => {
    const harness = createHarness({ user: 'ash' });
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();

    expect(harness.adapter.keys()).toEqual([`${DEFAULT_KEY}:user:ash`]);
    const stored = decodedSnapshot(harness.adapter.read(`${DEFAULT_KEY}:user:ash`) ?? '');
    expect(stored.queue.map((entry) => entry.user)).toEqual(['ash']);
    expect(harness.local.status.user).toBe('ash');

    harness.transport.authenticatedAs = 'ash';
    harness.transport.online = true;
    await harness.local.flush();
    expect(mutations(harness.transport)).toEqual(['ash']);
    harness.dispose();
  });

  it('refuses to queue a write while nobody is signed in', async () => {
    const harness = createHarness({ user: null });
    await expect(
      harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } }),
    ).rejects.toThrow(/no user is signed in/);
    expect(harness.local.status.user).toBeNull();
    expect(harness.local.status.pending).toBe(0);
    harness.dispose();
  });

  it('parks an entry the server refuses for another user, and sends nothing after it', async () => {
    const harness = createHarness({ user: 'ash' });
    harness.transport.authenticatedAs = 'misty';
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });

    expect(outcome.status).toBe('parked');
    expect(harness.local.status.error).toMatchObject({ kind: 'user', status: 409 });
    expect(harness.transport.executions).toBe(0);
    expect(harness.scheduled).toEqual([]);
    harness.dispose();
  });
});

describe('switching users without a reload', () => {
  it('shows the next user none of the previous user’s records or writes, and sends none of them', async () => {
    const harness = createHarness({ user: 'ash' });
    harness.transport.authenticatedAs = 'ash';
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    expect(harness.readSpecies()?.favorite).toBe(true);

    await harness.local.setUser('misty');
    harness.transport.authenticatedAs = 'misty';
    harness.transport.online = true;
    await harness.local.flush();
    await flushQueue();

    expect(harness.local.status).toMatchObject({ user: 'misty', pending: 0, error: null });
    expect(harness.local.queue).toEqual([]);
    expect(harness.readSpecies()).toBeNull();
    expect(mutations(harness.transport)).toEqual([]);
    const ashes = decodedSnapshot(harness.adapter.read(`${DEFAULT_KEY}:user:ash`) ?? '');
    expect(ashes.queue).toHaveLength(1);
    harness.dispose();
  });

  it('delivers the first user’s writes once when they sign back in', async () => {
    const harness = createHarness({ user: 'ash' });
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    await harness.local.setUser(null);
    expect(harness.local.status.pending).toBe(0);
    await harness.local.setUser('misty');
    expect(harness.local.status.pending).toBe(0);

    harness.transport.online = true;
    harness.transport.authenticatedAs = 'ash';
    await harness.local.setUser('ash');
    await flushQueue();

    expect(mutations(harness.transport)).toEqual(['ash']);
    expect(harness.transport.executions).toBe(1);
    expect(harness.local.status.pending).toBe(0);
    harness.dispose();
  });

  it('stops a delivery in flight, and recovers it with replayOnly when the user is back', async () => {
    const harness = createHarness({ user: 'ash' });
    harness.transport.authenticatedAs = 'ash';
    const held = gate();
    let holding = false;
    const original = harness.transport.script;
    harness.transport.script = async (request) => {
      harness.transport.script = original;
      holding = true;
      await held.opened;
      return harness.transport.fetch(request, new AbortController().signal);
    };
    const pending = harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await waitFor(() => holding);
    await harness.local.setUser('misty');
    held.open();
    const outcome = await pending;
    expect(outcome.status).toBe('queued');

    harness.transport.authenticatedAs = 'ash';
    await harness.local.setUser('ash');
    await flushQueue();

    const extensions = harness.transport.calls.map(
      (call) => call.extensions['replayOnly'] ?? false,
    );
    expect(extensions).toEqual([false, false, true]);
    expect(harness.transport.executions).toBe(1);
    expect(harness.local.status.pending).toBe(0);
    harness.dispose();
  });
});

describe('a query in flight across a user switch', () => {
  it('writes nothing for the next user when it answers after the switch', async () => {
    const harness = createHarness({ user: 'ash' });
    const held = gate();
    harness.transport.script = async () => {
      await held.opened;
      return { data: speciesData({ name: 'Ash’s Bulbasaur', favorite: true }) };
    };
    const query = harness.client.query(infoArtifact(), {
      variables: { id: 1 },
      policy: 'NetworkOnly',
    });
    await waitFor(() => harness.transport.calls.length === 1);

    await harness.local.setUser('misty');
    held.open();
    const result = await query;

    expect(result.errors).toBeNull();
    expect(harness.readSpecies()).toBeNull();

    harness.transport.script = null;
    harness.transport.server.name = 'Misty’s Bulbasaur';
    await harness.client.query(infoArtifact(), { variables: { id: 1 }, policy: 'NetworkOnly' });
    expect(harness.readSpecies()?.name).toBe('Misty’s Bulbasaur');
    harness.dispose();
  });
});

/** The adapter key of one user's snapshot. */
function userKey(user: string): string {
  return `${DEFAULT_KEY}:user:${user}`;
}

/** Stores a snapshot for `user` whose species is named `name`, and returns the shared seams. */
async function seedUser(
  user: string,
  name: string,
): Promise<{ adapter: ReturnType<typeof recordingAdapter>; transport: DemoTransport }> {
  const adapter = recordingAdapter();
  const transport = createDemoTransport();
  const owner = createHarness({ adapter, transport, user });
  transport.server.name = name;
  await owner.client.query(infoArtifact(), { variables: { id: 1 } });
  await owner.local.persist();
  owner.dispose();
  transport.server.name = 'public';
  return { adapter, transport };
}

describe('switches that overlap a restore or each other', () => {
  it('a restore of A that lands after setUser(B) hydrates nothing into B’s session or snapshot', async () => {
    const { adapter, transport } = await seedUser('a', 'A-private-name');
    const held = gate();
    const read = adapter.get.bind(adapter);
    let first = true;
    adapter.get = async (key: string): Promise<string | null> => {
      const value = await read(key);
      if (first && key === userKey('a')) {
        first = false;
        await held.opened;
      }
      return value;
    };
    const tab = createHarness({ adapter, transport, user: 'a', locks: fakeLocks() });
    const restoring = tab.local.restore();
    const switching = tab.local.setUser('b');
    held.open();
    await Promise.all([restoring, switching]);
    await flushQueue();
    await tab.local.persist();

    expect(tab.local.user).toBe('b');
    expect(tab.readSpecies()?.name ?? null).not.toBe('A-private-name');
    expect(adapter.read(userKey('b'))?.includes('A-private-name') ?? false).toBe(false);
    expect(adapter.read(userKey('a'))?.includes('A-private-name')).toBe(true);
    tab.dispose();
  });

  it('A → B → C without awaiting shows C none of B’s data, and C’s snapshot holds none of it', async () => {
    const { adapter, transport } = await seedUser('b', 'B-private-name');
    const tab = createHarness({ adapter, transport, user: 'a' });
    await tab.local.restore();

    await Promise.all([tab.local.setUser('b'), tab.local.setUser('c')]);
    await flushQueue();
    await tab.local.persist();

    expect(tab.local.user).toBe('c');
    expect(tab.readSpecies()?.name ?? null).not.toBe('B-private-name');
    expect(adapter.read(userKey('c'))?.includes('B-private-name') ?? false).toBe(false);
    expect(adapter.read(userKey('b'))?.includes('B-private-name')).toBe(true);
    tab.dispose();
  });

  for (const coordinated of [false, true]) {
    it(`a switch during A’s restore leaves A’s snapshot and queue on disk (locks: ${String(coordinated)})`, async () => {
      const { adapter, transport } = await seedUser('a', 'A-private-name');
      const locks = coordinated ? fakeLocks() : null;
      const before = createHarness({ adapter, transport, user: 'a', locks });
      await before.local.restore();
      transport.online = false;
      const queued = await before.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
      await flushQueue();
      before.dispose();

      const reload = createHarness({ adapter, transport, user: 'a', locks });
      const restoring = reload.local.restore();
      await reload.local.setUser('b');
      await restoring;
      await flushQueue();

      const stored = decodedSnapshot(adapter.read(userKey('a')) ?? '');
      expect(stored.queue.map((entry) => entry.id)).toEqual([queued.id]);
      expect(adapter.read(userKey('a'))?.includes('A-private-name')).toBe(true);
      expect(reload.local.status.pending).toBe(0);
      reload.dispose();
    });
  }

  it('never loses a write mutate() reported as queued while a switch was in progress', async () => {
    const lost: string[] = [];
    for (let turns = 0; turns < 12; turns += 1) {
      for (const locks of [null, fakeLocks()]) {
        const adapter = recordingAdapter();
        const transport = createDemoTransport();
        transport.online = false;
        const tab = createHarness({ adapter, transport, user: 'a', locks });
        // eslint-disable-next-line no-await-in-loop -- each round is one scenario
        await tab.local.restore();
        const switching = tab.local.setUser('b');
        for (let index = 0; index < turns; index += 1) {
          // eslint-disable-next-line no-await-in-loop -- the write lands at a different point of the switch each round
          await Promise.resolve();
        }
        // eslint-disable-next-line no-await-in-loop -- each round is one scenario
        const outcome = await tab.local
          .mutate(toggleFavoriteArtifact(), { variables: { id: 1 } })
          .catch(() => null);
        // eslint-disable-next-line no-await-in-loop -- each round is one scenario
        await switching;
        // eslint-disable-next-line no-await-in-loop -- each round is one scenario
        await flushQueue();
        if (outcome?.status === 'queued') {
          const stored = [userKey('a'), userKey('b')].flatMap((key) => {
            const raw = adapter.read(key);
            return raw === null ? [] : decodedSnapshot(raw).queue.map((entry) => entry.id);
          });
          if (!stored.includes(outcome.id)) {
            lost.push(`${turns}/${locks === null ? 'single' : 'coordinated'}`);
          }
        }
        tab.dispose();
      }
    }
    expect(lost).toEqual([]);
  });

  it('queues a write made during the switch for the user switched to', async () => {
    const harness = createHarness({ user: 'a' });
    harness.transport.online = false;
    await harness.local.restore();
    const switching = harness.local.setUser('b');
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await switching;
    await flushQueue();

    expect(outcome.status).toBe('queued');
    expect(decodedSnapshot(harness.adapter.read(userKey('b')) ?? '').queue).toMatchObject([
      { id: outcome.id, user: 'b' },
    ]);
    harness.dispose();
  });

  it('refuses a write whose user changed again before it could be queued', async () => {
    const harness = createHarness({ user: 'a' });
    harness.transport.online = false;
    await harness.local.restore();
    const toB = harness.local.setUser('b');
    const write = harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    const toC = harness.local.setUser('c');
    await expect(write).rejects.toThrow(/user changed to c/);
    await Promise.all([toB, toC]);
    harness.dispose();
  });
});

describe('two tabs on two users', () => {
  it('never share a queue, a lock or a message', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const locks = fakeLocks();
    const channel = channelHub();
    const first = createHarness({ adapter, transport, locks, channel, user: 'ash' });
    const second = createHarness({ adapter, transport, locks, channel, user: 'misty' });
    transport.online = false;
    await first.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();

    expect(second.local.status.pending).toBe(0);
    expect(second.readSpecies()).toBeNull();

    transport.online = true;
    transport.authenticatedAs = 'misty';
    await second.local.flush();
    expect(mutations(transport)).toEqual([]);
    expect(locks.granted(`${DEFAULT_KEY}:user:ash:delivery`)).toBe(0);
    expect(adapter.keys().toSorted()).toEqual([`${DEFAULT_KEY}:user:ash`]);
    first.dispose();
    second.dispose();
  });
});

describe('a version-1 envelope, written before the snapshot format moved to 2', () => {
  /** Rewrites a stored envelope as the previous format wrote it. */
  function asVersionOne(raw: string): string {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('the stored snapshot is an object');
    }
    const envelope = parsed as { v: number; cache: { v: number } };
    envelope.v = 1;
    envelope.cache.v = 1;
    return JSON.stringify(envelope);
  }

  it('keeps a signed-in user\'s queued write and delivers it', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const before = createHarness({ adapter, transport, user: 'ash' });
    transport.online = false;
    await before.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();
    before.dispose();
    const key = `${DEFAULT_KEY}:user:ash`;
    await adapter.set(key, asVersionOne(adapter.read(key) ?? ''));

    transport.online = true;
    transport.authenticatedAs = 'ash';
    const tab = createHarness({ adapter, transport, user: 'ash' });
    await tab.local.restore();
    await flushQueue();
    expect(mutations(transport)).toEqual(['ash']);
    expect(tab.local.status.pending).toBe(0);
    tab.dispose();
  });

  it('keeps an unscoped queue reportable and adoptable', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const before = createHarness({ adapter, transport });
    transport.online = false;
    await before.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();
    before.dispose();
    await adapter.set(DEFAULT_KEY, asVersionOne(adapter.read(DEFAULT_KEY) ?? ''));

    transport.online = true;
    transport.authenticatedAs = 'ash';
    const tab = createHarness({ adapter, transport, user: 'ash' });
    await tab.local.restore();
    await flushQueue();
    expect(tab.local.status.unscopedPending).toBe(1);
    expect(await tab.local.adoptUnscoped()).toBe(1);
    await flushQueue();
    expect(mutations(transport)).toEqual(['ash']);
    tab.dispose();
  });
});

describe('a queue stored before the store had a user', () => {
  it('is reported, never delivered on its own, and adopted only when the app asks', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const before = createHarness({ adapter, transport });
    transport.online = false;
    const legacy = await before.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();
    before.dispose();

    transport.online = true;
    transport.authenticatedAs = 'ash';
    const tab = createHarness({ adapter, transport, user: 'ash' });
    await tab.local.restore();
    await flushQueue();
    expect(tab.local.status.unscopedPending).toBe(1);
    expect(tab.local.status.pending).toBe(0);
    expect(mutations(transport)).toEqual([]);

    expect(await tab.local.adoptUnscoped()).toBe(1);
    await flushQueue();

    expect(mutations(transport)).toEqual(['ash']);
    expect(transport.calls.at(-1)?.extensions['idempotencyKey']).toBe(legacy.id);
    expect(tab.local.status).toMatchObject({ unscopedPending: 0, pending: 0 });
    expect(decodedSnapshot(adapter.read(DEFAULT_KEY) ?? '').queue).toEqual([]);
    tab.dispose();
  });

  it('cannot be adopted while nobody is signed in', async () => {
    const harness = createHarness({ user: null });
    await expect(harness.local.adoptUnscoped()).rejects.toThrow(/signed-in user/);
    harness.dispose();
  });
});

/** The ids of the queue stored under `key`. */
function storedIds(adapter: ReturnType<typeof recordingAdapter>, key: string): string[] {
  const raw = adapter.read(key);
  return raw === null ? [] : decodedSnapshot(raw).queue.map((entry) => entry.id);
}

/** Makes the next read of `key` fail once. */
function failNextRead(adapter: ReturnType<typeof recordingAdapter>, key: string): void {
  const read = adapter.get.bind(adapter);
  let fail = true;
  adapter.get = async (asked: string): Promise<string | null> => {
    if (asked === key && fail) {
      fail = false;
      throw new Error('the disk is busy');
    }
    return read(asked);
  };
}

describe('a snapshot that cannot be read', () => {
  for (const coordinated of [false, true]) {
    it(`is not written over: a write made meanwhile joins the stored queue once a read succeeds (locks: ${String(coordinated)})`, async () => {
      const adapter = recordingAdapter();
      const transport = createDemoTransport();
      transport.online = false;
      const locks = coordinated ? fakeLocks() : null;
      const before = createHarness({ adapter, transport, user: 'b', locks });
      const old = await before.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
      await flushQueue();
      before.dispose();
      const storedBefore = adapter.read(userKey('b'));

      failNextRead(adapter, userKey('b'));
      const tab = createHarness({ adapter, transport, user: 'a', locks });
      await tab.local.restore();
      await tab.local.setUser('b');
      expect(tab.local.status.error?.kind).toBe('storage');
      const fresh = await tab.local.mutate(setNameArtifact(), { variables: { id: 1, name: 'x' } });
      await flushQueue();

      expect(fresh.status).toBe('queued');
      expect(adapter.read(userKey('b'))).toBe(storedBefore);

      await tab.fireRetry();
      expect(storedIds(adapter, userKey('b'))).toEqual([old.id, fresh.id]);
      expect(tab.local.status.error).toBeNull();
      expect(tab.local.status.pending).toBe(2);
      tab.dispose();
    });
  }

  it('after a failed boot restore keeps the stored queue too', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    transport.online = false;
    const before = createHarness({ adapter, transport });
    const old = await before.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();
    before.dispose();

    failNextRead(adapter, DEFAULT_KEY);
    const tab = createHarness({ adapter, transport });
    await tab.local.restore();
    const fresh = await tab.local.mutate(setNameArtifact(), { variables: { id: 1, name: 'x' } });
    await flushQueue();
    expect(storedIds(adapter, DEFAULT_KEY)).toEqual([old.id]);

    await tab.fireRetry();
    expect(storedIds(adapter, DEFAULT_KEY)).toEqual([old.id, fresh.id]);
    tab.dispose();
  });

  it('that never settles does not hold mutate() forever: the read times out and is retried', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    transport.online = false;
    const read = adapter.get.bind(adapter);
    let hang = true;
    adapter.get = async (key: string): Promise<string | null> => {
      if (hang) {
        hang = false;
        return new Promise<string | null>(() => undefined);
      }
      return read(key);
    };
    const tab = createHarness({ adapter, transport });
    const restoring = tab.local.restore();
    const writing = tab.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();
    const timeout = tab.scheduled.find((entry) => !entry.cancelled && entry.delayMs === 10_000);
    expect(timeout).toBeDefined();
    if (timeout !== undefined) {
      timeout.cancelled = true;
      timeout.run();
    }
    await restoring;
    const outcome = await writing;

    expect(outcome.status).toBe('queued');
    expect(tab.local.status.error?.message).toMatch(/did not settle/);
    await tab.fireRetry();
    expect(storedIds(adapter, DEFAULT_KEY)).toEqual([outcome.id]);
    tab.dispose();
  });
});

describe('adoptUnscoped() against a tab still running without a user', () => {
  it('keeps an entry that tab queued while the adoption ran', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    transport.online = false;
    const locks = fakeLocks();
    const legacy = createHarness({ adapter, transport, locks });
    const first = await legacy.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();

    const modern = createHarness({ adapter, transport, user: 'x', locks });
    await modern.local.restore();
    const write = adapter.set.bind(adapter);
    const raced: { second?: Promise<{ readonly id: string }> } = {};
    adapter.set = async (key: string, value: string): Promise<void> => {
      if (raced.second === undefined && key === userKey('x')) {
        raced.second = legacy.local.mutate(setNameArtifact(), { variables: { id: 1, name: 'y' } });
      }
      return write(key, value);
    };

    expect(await modern.local.adoptUnscoped()).toBe(1);
    const queued = await (raced.second ?? Promise.reject(new Error('the legacy write never ran')));
    await flushQueue();

    expect(storedIds(adapter, userKey('x'))).toEqual([first.id]);
    expect(storedIds(adapter, DEFAULT_KEY)).toEqual([queued.id]);
    expect(legacy.local.queue.map((entry) => entry.id)).toEqual([queued.id]);
    legacy.dispose();
    modern.dispose();
  });
});

describe('a switch away from entries that never became durable', () => {
  it('reports the previous user’s unsaved entries and gives the next user none of them', async () => {
    const adapter = recordingAdapter();
    const write = adapter.set.bind(adapter);
    adapter.set = async (key: string, value: string): Promise<void> => {
      if (key === userKey('a')) {
        throw new Error('QuotaExceededError');
      }
      return write(key, value);
    };
    const harness = createHarness({ adapter, user: 'a' });
    harness.transport.online = false;
    const errors: string[] = [];
    harness.local.subscribe((event) => {
      if (event.type === 'error') {
        errors.push(event.payload.message);
      }
    });
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();
    expect(harness.local.status.durable).toBe(false);
    errors.length = 0;

    await harness.local.setUser('b');
    await flushQueue();

    expect(harness.local.status.pending).toBe(0);
    expect(errors.some((message) => /previous user/.test(message))).toBe(true);
    harness.dispose();
  });
});
