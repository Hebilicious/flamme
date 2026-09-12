import { afterEach, describe, expect, it } from 'vitest';

import { run, watchDirectory, type WatchFactory } from '../src/index.js';
import { createFixture, type CliFixture } from './fixture.js';

const fixtures: CliFixture[] = [];

async function fixture(): Promise<CliFixture> {
  const created = await createFixture();
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

/** Sleeps for `ms` milliseconds. */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Polls until `check` is true, or fails after `timeoutMs`. */
async function waitFor(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const poll = async (): Promise<void> => {
    if (check()) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error('timed out waiting for the condition');
    }
    await delay(10);
    return poll();
  };
  return poll();
}

/** A hand-driven watcher factory: the test decides which events arrive. */
interface FakeWatcher {
  readonly factory: WatchFactory;
  emit(filename: string | null): void;
  readonly closed: boolean[];
}

function createFakeWatcher(): FakeWatcher {
  const listeners: ((filename: string | null) => void)[] = [];
  const closed: boolean[] = [];
  return {
    factory: (_directory, listener) => {
      listeners.push(listener);
      const index = closed.length;
      closed.push(false);
      return {
        close: () => {
          closed[index] = true;
        },
      };
    },
    emit: (filename) => {
      for (const listener of listeners) {
        listener(filename);
      }
    },
    closed,
  };
}

describe('watchDirectory', () => {
  it('debounces and de-duplicates events into one sorted batch', async () => {
    const fake = createFakeWatcher();
    const batches: (readonly string[])[] = [];
    const session = watchDirectory({
      directory: '/project',
      debounceMs: 5,
      createWatcher: fake.factory,
      onChange: (files) => {
        batches.push(files);
      },
    });

    fake.emit('src/b.gql');
    fake.emit('src/a.gql');
    fake.emit('src/a.gql');
    await waitFor(() => batches.length === 1);
    expect(batches).toEqual([['src/a.gql', 'src/b.gql']]);

    session.close();
    await session.closed;
    expect(fake.closed).toEqual([true]);
  });

  it('skips ignored paths but rebuilds on a nameless event', async () => {
    const fake = createFakeWatcher();
    const batches: (readonly string[])[] = [];
    const session = watchDirectory({
      directory: '/project',
      debounceMs: 5,
      createWatcher: fake.factory,
      ignore: (file) => file.startsWith('.houdini-vue/'),
      onChange: (files) => {
        batches.push(files);
      },
    });

    fake.emit('.houdini-vue/artifacts/Info.ts');
    await delay(30);
    expect(batches).toEqual([]);

    fake.emit(null);
    await waitFor(() => batches.length === 1);
    expect(batches).toEqual([[]]);

    session.close();
    await session.closed;

    // Events that arrive after the close are ignored.
    fake.emit('src/late.gql');
    await delay(20);
    expect(batches).toEqual([[]]);
  });

  it('closes on abort and waits for work already in flight', async () => {
    const fake = createFakeWatcher();
    const controller = new AbortController();
    let finished = false;
    const session = watchDirectory({
      directory: '/project',
      debounceMs: 1,
      createWatcher: fake.factory,
      signal: controller.signal,
      onChange: async () => {
        await delay(20);
        finished = true;
      },
    });

    fake.emit('src/a.gql');
    await delay(10);
    controller.abort();
    await session.closed;
    expect(finished).toBe(true);
    expect(fake.closed).toEqual([true]);

    // Closing twice is a no-op.
    session.close();
    await session.closed;
  });

  it('closes immediately when the signal is already aborted', async () => {
    const fake = createFakeWatcher();
    const session = watchDirectory({
      directory: '/project',
      createWatcher: fake.factory,
      signal: AbortSignal.abort(),
      onChange: () => undefined,
    });
    await session.closed;
    expect(fake.closed).toEqual([true]);
  });

  it('surfaces a failing onChange through the closed promise', async () => {
    const fake = createFakeWatcher();
    const session = watchDirectory({
      directory: '/project',
      debounceMs: 1,
      createWatcher: fake.factory,
      onChange: () => Promise.reject(new Error('rebuild failed')),
    });
    fake.emit('src/a.gql');
    await delay(5);
    session.close();
    await expect(session.closed).rejects.toThrow('rebuild failed');
  });

  it('keeps running batches after one failed', async () => {
    const fake = createFakeWatcher();
    const batches: number[] = [];
    let call = 0;
    const session = watchDirectory({
      directory: '/project',
      debounceMs: 1,
      createWatcher: fake.factory,
      onChange: () => {
        call += 1;
        batches.push(call);
        return call === 1 ? Promise.reject(new Error('first batch failed')) : undefined;
      },
    });

    fake.emit('src/a.gql');
    await waitFor(() => call === 1);
    fake.emit('src/b.gql');
    await waitFor(() => call === 2);
    expect(batches).toEqual([1, 2]);

    session.close();
    await expect(session.closed).resolves.toBeUndefined();
  });

  it('drops a pending debounce when closed', async () => {
    const fake = createFakeWatcher();
    const batches: (readonly string[])[] = [];
    const session = watchDirectory({
      directory: '/project',
      debounceMs: 50,
      createWatcher: fake.factory,
      onChange: (files) => {
        batches.push(files);
      },
    });

    fake.emit('src/a.gql');
    session.close();
    await session.closed;
    await delay(80);
    expect(batches).toEqual([]);
  });
});

describe('generate --watch', () => {
  it('re-runs the pipeline on a change and keeps every artifact', async () => {
    const project = await fixture();
    const controller = new AbortController();
    const pending = run(['generate', '--watch'], project.io, { signal: controller.signal });

    await waitFor(() => project.out.some((line) => line.includes('watching')));
    expect(project.out).toContain('.houdini-vue/artifacts/Info.ts');

    await project.write('src/Extra.gql', 'query Extra { species(id: 3) { id } }\n');
    await waitFor(() => project.out.includes('.houdini-vue/artifacts/Extra.ts'));

    controller.abort();
    expect(await pending).toBe(0);

    expect(await project.exists('.houdini-vue/artifacts/Info.ts')).toBe(true);
    const manifest = await project.read('.houdini-vue/manifest.json');
    expect(manifest).toContain('"Info"');
    expect(manifest).toContain('"Extra"');
  });
});
