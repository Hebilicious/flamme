/**
 * Unit spec for the in-process pub/sub that backs `speciesFavoriteToggled`.
 */
import { describe, expect, it } from 'vitest';

import { createPubSub } from '../pubsub.js';

describe('pubsub', () => {
  it('delivers values published before a subscriber asks for them', async () => {
    const pubSub = createPubSub<number>();
    const iterator = pubSub.subscribe();

    pubSub.publish(1);
    pubSub.publish(2);

    expect(await iterator.next()).toEqual({ value: 1, done: false });
    expect(await iterator.next()).toEqual({ value: 2, done: false });
    await iterator.return?.();
  });

  it('wakes a subscriber that is already waiting', async () => {
    const pubSub = createPubSub<string>();
    const iterator = pubSub.subscribe();
    const pending = iterator.next();

    pubSub.publish('event');

    expect(await pending).toEqual({ value: 'event', done: false });
    await iterator.return?.();
  });

  it('stops delivering to a subscriber that returned', async () => {
    const pubSub = createPubSub<number>();
    const iterator = pubSub.subscribe();
    await iterator.return?.();

    pubSub.publish(1);
    const second = pubSub.subscribe();
    pubSub.publish(2);

    expect(await second.next()).toEqual({ value: 2, done: false });
    await second.return?.();
  });
});
