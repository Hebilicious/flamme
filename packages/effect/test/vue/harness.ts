/**
 * The client-side harness: a real `Client` over a counting transport, a real Vue app, and the
 * helpers a test needs to read what the atoms produced.
 *
 * The client is the real `@flamme-graphql/runtime` one (real cache, real in-flight table, real store
 * lifecycle) and the transport is a counting one, so every number a test asserts is a count of wire
 * requests.
 */
import * as AtomRegistry from 'effect/unstable/reactivity/AtomRegistry';
import { createClient } from '@flamme-graphql/runtime';
import type {
  Client,
  SubscribeFn,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '@flamme-graphql/runtime';
import { createApp, h, nextTick, type App, type Component } from 'vue';

import { clientLayer } from '../../src/layer.js';
import type { FlammeQueue } from '../../src/queue.js';
import { createFlammeAtoms, flammeAtomsPlugin, type FlammeAtoms } from '../../src/vue/index.js';

/** One recorded wire request. */
export interface WireCall {
  readonly name: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

/** A counting transport plus the evidence of what it saw. */
export interface Counting {
  readonly fetch: TransportFn;
  readonly calls: WireCall[];
  /** How many requests one operation made. */
  count(name: string): number;
}

/** A transport that answers every request through `answer` and records it. */
export function countingTransport(
  answer: (request: TransportRequest) => TransportResponse | Promise<TransportResponse>,
): Counting {
  const calls: WireCall[] = [];
  const fetch: TransportFn = (request) => {
    calls.push({ name: request.operationName, variables: request.variables });
    return Promise.resolve(answer(request));
  };
  return {
    fetch,
    calls,
    count: (name) => calls.filter((call) => call.name === name).length,
  };
}

/** A transport whose responses the test decides, so a pending state is observable. */
export interface Controlled extends Counting {
  /** Answers every request that is still open with one response. */
  respond(response: TransportResponse): void;
  /** Fails every request that is still open. */
  fail(error: unknown): void;
  /** How many requests are waiting for an answer. */
  readonly open: number;
}

/** A transport that records every request and answers only when the test says so. */
export function controlledTransport(): Controlled {
  const calls: WireCall[] = [];
  const waiting: {
    readonly resolve: (response: TransportResponse) => void;
    readonly reject: (error: unknown) => void;
  }[] = [];
  const fetch: TransportFn = (request) => {
    calls.push({ name: request.operationName, variables: request.variables });
    return new Promise<TransportResponse>((resolve, reject) => {
      waiting.push({ resolve, reject });
    });
  };
  return {
    fetch,
    calls,
    count: (name) => calls.filter((call) => call.name === name).length,
    get open() {
      return waiting.length;
    },
    respond(response) {
      for (const entry of waiting.splice(0, waiting.length)) {
        entry.resolve(response);
      }
    },
    fail(error) {
      for (const entry of waiting.splice(0, waiting.length)) {
        entry.reject(error);
      }
    },
  };
}

/** A real client over a counting transport, for a test that wires its own registry. */
export function countingClient(transport: Counting, subscribe?: SubscribeFn): Client {
  return createClient({
    fetch: transport.fetch,
    ...(subscribe === undefined ? {} : { subscribe }),
  });
}

/** A Flamme atom client over a counting transport; the caller disposes the registry and client. */
export function atomsOver(
  transport: Counting,
  subscribe?: SubscribeFn,
  local?: FlammeQueue,
): { atoms: FlammeAtoms; client: Client; registry: AtomRegistry.AtomRegistry } {
  const client = countingClient(transport, subscribe);
  const registry = AtomRegistry.make();
  const layer = local === undefined ? clientLayer(client) : clientLayer(client, { local });
  const atoms = createFlammeAtoms(layer, { registry });
  return { atoms, client, registry };
}

/** What a mounted app exposes to a test. */
export interface Mounted {
  readonly app: App;
  readonly container: HTMLElement;
  /** The text of the first element matching `selector`, or `null` when it is not rendered. */
  text(selector: string): string | null;
  /** The name of every element matching `selector`. */
  texts(selector: string): (string | null)[];
  /** Runs one callable in the app's injection context. */
  run<T>(call: () => T): T;
  unmount(): void;
}

/** Mounts `component` with the atom client installed, and waits for the first render. */
export async function mountApp(atoms: FlammeAtoms, component: Component): Promise<Mounted> {
  const app = createApp(component);
  app.use(flammeAtomsPlugin(atoms));
  const container = document.createElement('div');
  document.body.append(container);
  app.mount(container);
  await nextTick();
  return {
    app,
    container,
    text: (selector) => container.querySelector(selector)?.textContent ?? null,
    texts: (selector) =>
      Array.from(container.querySelectorAll(selector)).map((node) => node.textContent),
    run: (call) => app.runWithContext(call),
    unmount: () => {
      app.unmount();
      container.remove();
    },
  };
}

/** A promise and its one-shot resolver, for a test that gates a transport answer. */
export function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  const box: { settle?: () => void } = {};
  const promise = new Promise<void>((resolve) => {
    box.settle = resolve;
  });
  return { promise, resolve: () => box.settle?.() };
}

/**
 * The tag of a tagged error, read without spelling the discriminant out.
 *
 * Effect's `Data.TaggedError` writes `_tag`; the workspace lint forbids dangling underscores in
 * source, so a test that asserts a tag reads it through this one helper.
 */
export function tagOf(value: unknown): string {
  if (typeof value !== 'object' || value === null) {
    return 'none';
  }
  const tag: unknown = Reflect.get(value, '_tag');
  return typeof tag === 'string' ? tag : 'none';
}

/** Polls a condition across macrotasks and renders; throws rather than hanging when it never holds. */
export async function waitFor(predicate: () => boolean, turns = 64): Promise<void> {
  const attempt = async (remaining: number): Promise<void> => {
    if (predicate()) {
      return;
    }
    if (remaining <= 0) {
      throw new Error('waitFor: the condition never became true');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    await nextTick();
    return attempt(remaining - 1);
  };
  return attempt(turns);
}

/** Awaits one macrotask and a render, so a component has settled. */
export async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await nextTick();
}

/** Renders one element with a `data-testid`, so a test can find the component that produced it. */
export function probe(testid: string, text: string): ReturnType<typeof h> {
  return h('div', { 'data-testid': testid }, text);
}

export { h, nextTick };
