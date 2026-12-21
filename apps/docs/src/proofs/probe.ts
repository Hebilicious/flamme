/**
 * Shared helpers for the proof checks: mounting a probe over a client, and the one-line serialisations
 * every observation is built from.
 *
 * A check runs in two hosts (the reader's browser and `test/checks.test.ts`), so nothing here touches
 * a test framework or a global the CI host does not have. The mount helper is the same `createApp` +
 * `app.provide(FLAMME_KEY, client)` pair `MaskProbe`'s check has always used.
 */

import { FLAMME_KEY } from '@flamme-graphql/vue';
import { nextTick, type App, type VaporComponent } from 'vue';
import type { Client } from '@flamme-graphql/runtime';

/** What a probe reported: every value the component handed to `record`, oldest first. */
export interface ProbeLog {
  readonly values: readonly string[];
  /** A stable, serialisable form of the log, for the observation line. */
  text(): string;
}

/**
 * Mounts a Vapor component with raw props in the browser/jsdom without statically importing
 * browser-only Vapor helpers into the Node SSR prerender bundle.
 */
export async function mountVaporProbe(
  component: unknown,
  props: Readonly<Record<string, unknown>>,
  configure?: (app: App) => void,
): Promise<{ readonly app: App; readonly host: HTMLElement; readonly unmount: () => void }> {
  const { createComponent, createVaporApp, defineVaporComponent } = await import('vue');
  const host = document.createElement('div');
  const root = defineVaporComponent({
    name: 'ProofProbeHost',
    setup() {
      const rawProps: Record<string, () => unknown> = {};
      for (const [key, value] of Object.entries(props)) {
        rawProps[key] = () => value;
      }
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- probe SFCs compile in Vapor mode
      return createComponent(component as VaporComponent, rawProps);
    },
  });
  const app = createVaporApp(root);
  configure?.(app);
  app.mount(host);
  return {
    app,
    host,
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

/**
 * Mounts `component` over one client, waits for the first flush, and resolves with the log it filled.
 *
 * The caller decides what a value means: the masked-read probe reports the keys it can see, the
 * cache-write probe reports the object it read. `record` is called on every change, so the log holds
 * the whole history and a check can tell "it re-rendered" from "it read the right thing once".
 */
export async function mountProbe(
  client: Client,
  component: unknown,
  props: Readonly<Record<string, unknown>>,
): Promise<{ readonly log: ProbeLog; unmount(): void }> {
  const values: string[] = [];
  const mounted = await mountVaporProbe(
    component,
    { ...props, record: (next: readonly string[]) => values.push(...next) },
    (app) => {
      app.provide(FLAMME_KEY, client);
    },
  );
  await nextTick();
  return {
    log: {
      values,
      text: () => (values.length === 0 ? '[]' : values.join(' -> ')),
    },
    unmount: mounted.unmount,
  };
}

/** A JS `Set` intersection, as a sorted list, for an observation that names what two sets share. */
export function shared(left: Iterable<string>, right: Iterable<string>): string[] {
  const other = new Set(right);
  return [...new Set(left)].filter((value) => other.has(value)).toSorted();
}

/** `JSON.stringify` that never throws, for a value a payload may hold anything in. */
export function show(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}
