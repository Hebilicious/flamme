/** Shared test wait helper that polls an observable condition without advancing fake timers. */
import { nextTick } from 'vue';

/** Polls `predicate` across Vue ticks and macrotasks; throws rather than hanging when it never holds. */
export async function waitFor(predicate: () => boolean, turns = 64): Promise<void> {
  const attempt = async (remaining: number): Promise<void> => {
    await nextTick();
    if (predicate()) {
      return;
    }
    if (remaining <= 0) {
      throw new Error('waitFor: the condition never became true');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    return attempt(remaining - 1);
  };
  return attempt(turns);
}
