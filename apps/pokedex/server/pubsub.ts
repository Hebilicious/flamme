/**
 * Minimal in-process pub/sub used by the `speciesFavoriteToggled` subscription.
 * It replaces graphql-yoga's `createPubSub` so the fixture API only needs
 * `graphql` core.
 */
export interface PubSub<TValue> {
  publish(value: TValue): void;
  subscribe(): AsyncIterableIterator<TValue>;
}

interface Subscriber<TValue> {
  values: TValue[];
  notify: (() => void) | null;
}

export function createPubSub<TValue>(): PubSub<TValue> {
  const subscribers = new Set<Subscriber<TValue>>();

  return {
    publish(value: TValue): void {
      for (const subscriber of subscribers) {
        subscriber.values.push(value);
        const notify = subscriber.notify;
        if (notify !== null) {
          subscriber.notify = null;
          notify();
        }
      }
    },

    subscribe(): AsyncIterableIterator<TValue> {
      const subscriber: Subscriber<TValue> = { values: [], notify: null };
      subscribers.add(subscriber);

      return {
        [Symbol.asyncIterator]() {
          return this;
        },

        next(): Promise<IteratorResult<TValue>> {
          const value = subscriber.values.shift();
          if (value !== undefined) {
            return Promise.resolve({ value, done: false });
          }
          return new Promise<IteratorResult<TValue>>((resolve) => {
            subscriber.notify = () => {
              const next = subscriber.values.shift();
              if (next !== undefined) {
                resolve({ value: next, done: false });
              }
            };
          });
        },

        return(): Promise<IteratorResult<TValue>> {
          subscribers.delete(subscriber);
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    },
  };
}
