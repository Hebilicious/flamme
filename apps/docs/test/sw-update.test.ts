/**
 * The page's half of the update model: the version handshake, in jsdom.
 *
 * `scripts/update-check.ts` proves the handshake end to end, in a browser, against a rebuilt tree. This
 * file is the part that has to hold whatever the browser does, and it is the invariant a mixed build
 * would violate:
 *
 *   - a document whose build does not match the version its controller answers reloads itself once;
 *   - a document that matches its controller is left alone (a first install, or a plain reload);
 *   - a document that carries no build (a dev server, the placeholder before the stamp) is never
 *     reloaded, because there is nothing to compare;
 *   - the reload happens once per document, so a build whose HTML never arrives cannot loop the reader;
 *   - a boot-time mismatch asks the workers on their way in first, because a navigation that raced a
 *     deploy can be handed the new build's HTML while that build's worker is still installing, and a
 *     page that is already the newest build must not reload at all;
 *   - the reload itself waits for the document's `load` event, because a reload issued mid-load
 *     interrupts the load the reader is waiting for;
 *   - the takeover signals both reach the same check: `controllerchange` and the worker's own
 *     `flamme-docs:activated` message.
 *
 * The worker is a stub here: `src/sw.ts` talks to it over a real `MessageChannel`, so the handshake is
 * exercised as written, and the two sides of the contract meet at `src/sw-protocol.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACTIVATED, ASK_VERSION, BUILD_PLACEHOLDER, SKIP_WAITING } from '../src/sw-protocol.js';

/** What the stub worker answers when a page asks which build it is. `null` means it stays silent. */
interface StubWorker {
  state: string;
  answer: string | null;
  /** Every message a page sent to this worker. */
  readonly sent: unknown[];
  postMessage(message: unknown, ports?: readonly unknown[]): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
  /** Moves the worker to a state and tells its listeners, as the browser would. */
  settle(state: string): void;
}

/** The one member of a transferred port the stub worker uses. */
interface PortLike {
  postMessage(value: unknown): void;
}

/** One field of a value another program sent, read without asserting its shape. */
function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

/** `true` for a transferred message port, checked rather than asserted: the page sent it. */
function isPort(value: unknown): value is PortLike {
  return typeof value === 'object' && value !== null && typeof field(value, 'postMessage') === 'function';
}

/** The page module, as this test uses it. */
interface PageModule {
  registerServiceWorker(): () => void;
}

/** The container `navigator.serviceWorker` becomes, enough of it for `src/sw.ts`. */
class StubContainer {
  readonly listeners = new Map<string, Set<(event: unknown) => void>>();
  controller: StubWorker | null = null;
  /** The worker a deploy has under way, which the page's registration reports as `installing`. */
  arriving: StubWorker | null = null;
  readonly updates: number[] = [];
  /** The page's `updatefound` listeners, which a test fires as the browser would. */
  readonly found = new Set<() => void>();
  constructor(private readonly worker: StubWorker) {}

  /** Fires `updatefound` on the registration the page holds. */
  dispatchUpdateFound(): void {
    for (const listener of this.found) listener();
  }

  addRegistrationListener(type: string, listener: () => void): void {
    if (type === 'updatefound') this.found.add(listener);
  }

  removeRegistrationListener(type: string, listener: () => void): void {
    if (type === 'updatefound') this.found.delete(listener);
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  register(): Promise<unknown> {
    this.controller = this.worker;
    // The worker on its way in, as the browser reports it in each state. Live, as the browser's are.
    const arriving = (): StubWorker | null => this.arriving;
    const installing = (): StubWorker | null =>
      arriving()?.state === 'installing' ? arriving() : null;
    const waiting = (): StubWorker | null => (arriving()?.state === 'installed' ? arriving() : null);
    const active = (): StubWorker => {
      const state = arriving()?.state;
      const incoming = arriving();
      return (state === 'activating' || state === 'activated') && incoming !== null
        ? incoming
        : this.worker;
    };
    return Promise.resolve({
      update: (): Promise<void> => {
        this.updates.push(Date.now());
        return Promise.resolve();
      },
      addEventListener: (type: string, listener: () => void): void => {
        this.addRegistrationListener(type, listener);
      },
      removeEventListener: (type: string, listener: () => void): void => {
        this.removeRegistrationListener(type, listener);
      },
      get installing(): StubWorker | null {
        return installing();
      },
      get waiting(): StubWorker | null {
        return waiting();
      },
      get active(): StubWorker {
        return active();
      },
    });
  }

  /** Delivers one event to the page's listeners. */
  dispatch(type: string, event: unknown = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

/** A worker that answers `version`, or says nothing at all when `version` is null. */
function stubWorker(version: string | null, state = 'activated'): StubWorker {
  const listeners = new Set<() => void>();
  return {
    state,
    answer: version,
    sent: [],
    postMessage(message: unknown, ports): void {
      this.sent.push(message);
      const port = ports?.[0];
      if (field(message, 'type') === ASK_VERSION && this.answer !== null && isPort(port)) {
        port.postMessage({ version: this.answer });
      }
    },
    addEventListener(type: string, listener: () => void): void {
      if (type === 'statechange') listeners.add(listener);
    },
    removeEventListener(_type: string, listener: () => void): void {
      listeners.delete(listener);
    },
    settle(next: string): void {
      this.state = next;
      for (const listener of listeners) listener();
    },
  };
}

/** The build the page was rendered from, as `scripts/prerender.ts` stamps it. */
function documentTag(content: string | null): void {
  document.head.innerHTML =
    content === null ? '' : `<meta name="flamme-build" content="${content}" />`;
}

/** Lets the handshake's message round trip and its retries settle. */
async function settle(ms = 30): Promise<void> {
  await new Promise((done) => setTimeout(done, ms));
}



/** Loads a fresh copy of the page module, so its module-level state starts empty. */
async function loadPage(): Promise<PageModule> {
  vi.resetModules();
  return import('../src/sw.js');
}

/** The build the reload guard names, or `null` when the page never wrote one. */
function reloadedFrom(): unknown {
  const raw = sessionStorage.getItem('flamme-docs-reloaded-from');
  if (raw === null) return null;
  const parsed: unknown = JSON.parse(raw);
  return field(parsed, 'version');
}

/**
 * jsdom's own `location.reload` is not replaceable on the instance, but `window.location` is a
 * configurable accessor, so the whole object stands in for the page's - with a reload the test can
 * count. It is put back after every test, because jsdom's internals read it too.
 */
const REAL_LOCATION = Object.getOwnPropertyDescriptor(window, 'location');
/** jsdom's own `readyState`; a test that needs a loading document replaces and restores it. */
const REAL_READY_STATE = Object.getOwnPropertyDescriptor(Document.prototype, 'readyState');

describe('the version handshake', () => {
  let reload: ReturnType<typeof vi.fn<() => void>>;
  let warned: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    sessionStorage.clear();
    document.head.innerHTML = '';
    // The page says why it is reloading; the test reads that rather than printing it eight times.
    warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // jsdom cannot navigate, so the observation is that the page asked to.
    reload = vi.fn<() => void>();
    Object.defineProperty(window, 'location', {
      value: { reload, href: 'http://localhost/proofs/', origin: 'http://localhost' },
      configurable: true,
    });
  });

  /** Waits for the page to have asked to reload `count` times, or for the bound to pass. */
  async function waitForReloads(count: number, started = Date.now()): Promise<number> {
    if (reload.mock.calls.length >= count || Date.now() - started >= 3000) {
      return reload.mock.calls.length;
    }
    await settle(20);
    return waitForReloads(count, started);
  }

  /** How long a negative assertion waits before concluding that nothing happened. */
  async function expectNothing(): Promise<void> {
    await settle(300);
  }

  afterEach(() => {
    warned.mockRestore();
    if (REAL_LOCATION !== undefined) Object.defineProperty(window, 'location', REAL_LOCATION);
    if (REAL_READY_STATE !== undefined) {
      Object.defineProperty(document, 'readyState', REAL_READY_STATE);
    }
  });

  /**
   * Registers the page against a worker that answers `workerVersion`, with the document at `build`.
   *
   * `arriving` is the version of a worker the registration reports as installing: the deploy that is
   * under way while the page boots.
   */
  async function page(
    build: string | null,
    workerVersion: string | null,
    arriving: string | null = null,
    arrivingState = 'installing',
  ): Promise<{ readonly container: StubContainer; readonly stop: () => void }> {
    documentTag(build);
    const container = new StubContainer(stubWorker(workerVersion));
    container.arriving = arriving === null ? null : stubWorker(arriving, arrivingState);
    Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
    const module = await loadPage();
    const stop = module.registerServiceWorker();
    await settle();
    return { container, stop };
  }

  it('reloads once when the markup is a build behind its controller', async () => {
    const { stop } = await page('build-one', 'build-two');
    expect(await waitForReloads(1)).toBe(1);
    expect(reloadedFrom()).toBe('build-one');
    const said: unknown = warned.mock.calls[0]?.[0];
    expect(String(said)).toContain('build-one');
    expect(String(said)).toContain('build-two');
    stop();
  });

  it('leaves a page that matches its controller alone', async () => {
    const { stop } = await page('build-two', 'build-two');
    await expectNothing();
    expect(reload).not.toHaveBeenCalled();
    expect(warned).not.toHaveBeenCalled();
    stop();
  });

  it('leaves a document with no build tag alone', async () => {
    // A dev server, and the placeholder before the stamp: there is nothing to compare, so nothing is
    // reloaded. Reloading here would be a loop on every page of a dev server.
    const { stop } = await page(null, 'build-two');
    const placeholder = await page(BUILD_PLACEHOLDER, 'build-two');
    await expectNothing();
    expect(reload).not.toHaveBeenCalled();
    placeholder.stop();
    stop();
  });

  it('does not compare against a worker that never answers', async () => {
    const { stop } = await page('build-one', null);
    expect(reload).not.toHaveBeenCalled();
    stop();
  });

  it('reloads a page that a new worker claims, on the takeover message', async () => {
    // The page booted under a worker of its own build; a deploy replaces it and the new worker
    // announces itself. The page's markup is now a build behind, and this is how it finds out.
    const { container, stop } = await page('build-one', 'build-one');
    await expectNothing();
    expect(reload).not.toHaveBeenCalled();
    container.controller = stubWorker('build-two');
    container.dispatch('message', { data: { type: ACTIVATED, version: 'build-two' } });
    expect(await waitForReloads(1)).toBe(1);
    expect(reloadedFrom()).toBe('build-one');
    stop();
  });

  it('reloads on the controller change a takeover causes', async () => {
    const { container, stop } = await page('build-one', 'build-one');
    container.controller = stubWorker('build-two');
    container.dispatch('controllerchange');
    expect(await waitForReloads(1)).toBe(1);
    stop();
  });

  it('reloads a page that boots under a newer worker, without any event', async () => {
    // The browser's update check runs before the document is created, so a page can boot with an
    // older build's markup under a newer worker and never see a `controllerchange` at all.
    const { stop } = await page('build-one', 'build-three');
    expect(await waitForReloads(1)).toBe(1);
    stop();
  });

  it('does not reload a page that is the build of the worker on its way in', async () => {
    // The deploy-in-flight case, and the reason it is not a reload: the navigation was answered with
    // the *new* build's HTML while that build's worker was still installing, so the page reads as the
    // new build under the worker being replaced. The page is already current; reloading it would
    // discard it, mid-load, into a navigation the incoming worker still has to answer.
    const { stop } = await page('build-two', 'build-one', 'build-two');
    expect(reload).not.toHaveBeenCalled();
    expect(warned).not.toHaveBeenCalled();
    stop();
  });

  it('reloads when the worker on its way in turns out to be a different build', async () => {
    // The page's markup is a build no worker has, so it is stale. The arrival is waited for first,
    // because a worker that is still installing cannot always answer yet, and the reload follows the
    // install that does not serve this document.
    const { container, stop } = await page('build-one', 'build-two', 'build-three');
    await expectNothing();
    expect(reload).not.toHaveBeenCalled();
    container.arriving?.settle('redundant');
    expect(await waitForReloads(1)).toBe(1);
    stop();
  });

  it('does not reload a page while the worker that serves it is still installing', async () => {
    // The page's markup is the arriving worker's build, but the worker cannot answer yet, so the page
    // waits: reloading into an install would be reloading into the state this check exists for.
    const { container, stop } = await page('build-three', 'build-two', 'build-three');
    await expectNothing();
    expect(reload).not.toHaveBeenCalled();
    container.arriving?.settle('activated');
    await expectNothing();
    expect(reload).not.toHaveBeenCalled();
    stop();
  });

  it('releases a worker that installed and is waiting', async () => {
    // A worker that ends up waiting is a reader on the previous build with the previous build's
    // cache; any open page tells it to take over. A worker that is already waiting when the page
    // registers is released immediately.
    const { container, stop } = await page('build-one', 'build-one', 'build-two', 'installed');
    expect(container.arriving?.sent).toContainEqual({ type: SKIP_WAITING });
    stop();
  });

  it('releases a worker the moment it finishes installing', async () => {
    const { container, stop } = await page('build-two', 'build-two');
    container.arriving = stubWorker('build-two', 'installing');
    container.dispatchUpdateFound();
    expect(container.arriving.sent).toEqual([]);
    container.arriving.settle('installed');
    expect(container.arriving.sent).toEqual([{ type: SKIP_WAITING }]);
    stop();
  });

  it('waits for the document to load before reloading it', async () => {
    // The check runs at boot, which is before `load`. A reload issued then interrupts the load the
    // reader is waiting for, so it is deferred by exactly one event.
    Object.defineProperty(document, 'readyState', { value: 'loading', configurable: true });
    const { stop } = await page('build-one', 'build-two');
    await expectNothing();
    expect(reload).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('load'));
    expect(await waitForReloads(1)).toBe(1);
    stop();
  });

  it('does not reload twice for the same document', async () => {
    // The bound on the loop: a deploy whose HTML never reaches the reader (a proxy, a broken stamp)
    // must leave a page a build behind rather than reloading it forever. The page comes back with the
    // same markup it reloaded away from, and the second comparison stays put.
    const { container, stop } = await page('build-one', 'build-two');
    expect(await waitForReloads(1)).toBe(1);
    container.dispatch('controllerchange');
    container.dispatch('message', { data: { type: ACTIVATED, version: 'build-two' } });
    await expectNothing();
    expect(reload).toHaveBeenCalledTimes(1);
    stop();
  });
});
