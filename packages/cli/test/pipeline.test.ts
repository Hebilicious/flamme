import { describe, expect, it } from 'vitest';

import { createPipelineLock } from '../src/index.js';

/** Yields to the event loop so queued microtasks run. */
function tick(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** A do-nothing function, used until the test releases the gate. */
function noop(): void {
  // Intentionally empty.
}

describe('createPipelineLock', () => {
  it('never lets two tasks overlap', async () => {
    const lock = createPipelineLock();
    const events: string[] = [];
    let release: () => void = noop;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const first = lock.run(async () => {
      events.push('first:start');
      await gate;
      events.push('first:end');
      return 1;
    });
    const second = lock.run(async () => {
      events.push('second:start');
      return 2;
    });

    await tick();
    expect(events).toEqual(['first:start']);
    release();
    await expect(first).resolves.toBe(1);
    await expect(second).resolves.toBe(2);
    expect(events).toEqual(['first:start', 'first:end', 'second:start']);
  });

  it('keeps accepting work after a task rejects', async () => {
    const lock = createPipelineLock();
    await expect(lock.run(() => Promise.reject(new Error('nope')))).rejects.toThrow('nope');
    await expect(lock.run(() => Promise.resolve(7))).resolves.toBe(7);
  });
});
