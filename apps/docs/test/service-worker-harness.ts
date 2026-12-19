/**
 * A service worker environment small enough to drive the generated `sw.js` in a test.
 *
 * The point is to test the offline mechanism's *logic*, not the browser's implementation of it: the
 * install handler must precache every file the manifest names, a navigation must be answered from the
 * cache when the network is gone, a hashed asset must be answered from the cache without asking, a
 * non-hashed one must be revalidated, an activation must keep the generation it replaced and delete
 * the older ones, and a cross-origin request must be left alone. All of that is ordinary code in
 * `scripts/service-worker.ts`, so it can be run here with `self`, `caches` and `fetch` stubbed.
 *
 * A {@link WorkerState} is the browser's CacheStorage: several harnesses, one per build, share it, so
 * a test can install and activate a second version and watch what the first one's caches become.
 */

/** One cached response: enough for a navigation assertion. */
export class FakeResponse {
  readonly ok: boolean;
  readonly type: string;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  constructor(
    rawBody: string | Uint8Array | ReadableStream<Uint8Array>,
    options: {
      readonly ok?: boolean;
      readonly type?: string;
      readonly status?: number;
      readonly headers?: Readonly<Record<string, string>>;
    } = {},
  ) {
    if (typeof rawBody === 'string') {
      this.body = rawBody;
    } else if (ArrayBuffer.isView(rawBody)) {
      this.body = new TextDecoder().decode(rawBody);
    } else {
      this.body = '';
    }
    this.status = options.status ?? 200;
    this.ok = options.ok ?? (this.status >= 200 && this.status < 300);
    this.type = options.type ?? 'basic';
    this.headers = options.headers ?? {};
  }

  static error(): FakeResponse {
    return new FakeResponse('', { ok: false, status: 0, type: 'error' });
  }

  clone(): FakeResponse {
    return new FakeResponse(this.body, {
      ok: this.ok,
      type: this.type,
      status: this.status,
      headers: this.headers,
    });
  }

  /** The manifest and the generations record are the only JSON the worker reads. */
  async json(): Promise<unknown> {
    return JSON.parse(this.body);
  }
}

/** A cache: `addAll` reads through the network map, `match`/`put` key by URL path. */
export class FakeCache {
  readonly entries = new Map<string, FakeResponse>();
  constructor(private readonly network: Map<string, FakeResponse>) {}

  async addAll(urls: readonly string[]): Promise<void> {
    for (const url of urls) {
      const response = this.network.get(url);
      if (response === undefined) {
        throw new Error(`the precache could not fetch ${url}`);
      }
      this.entries.set(url, response);
    }
  }

  async match(request: string | { url: string }, _options?: unknown): Promise<FakeResponse | null> {
    return this.entries.get(keyOf(request)) ?? null;
  }

  async put(request: string | { url: string }, response: FakeResponse): Promise<void> {
    this.entries.set(keyOf(request), response);
  }
}

/** The storage the harnesses share: one CacheStorage for every worker installed against it. */
export interface WorkerState {
  readonly caches: Map<string, FakeCache>;
}

/** A fresh storage, for a test that installs more than one version. */
export function newState(): WorkerState {
  return { caches: new Map<string, FakeCache>() };
}

/** A request as the worker sees it: method, url and mode are the only members it reads. */
export interface FakeRequest {
  readonly method: string;
  readonly url: string;
  readonly mode: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly text?: () => Promise<string>;
}

function keyOf(request: string | { url: string }): string {
  const raw = typeof request === 'string' ? request : request.url;
  return raw.startsWith('http') ? new URL(raw).pathname : raw;
}

/** The worker under test: its listeners, its caches, and the requests it fetched. */
export class WorkerHarness {
  readonly listeners = new Map<string, ((event: unknown) => void)[]>();
  readonly caches: Map<string, FakeCache>;
  readonly fetched: string[] = [];
  readonly skipped: boolean[] = [];
  /** One entry per `clients.claim()`, so "the worker took the open pages" is an observation. */
  readonly claimed: boolean[] = [];
  /** Every message the worker sent to a page, in order. */
  readonly posted: unknown[] = [];
  /** Optional proof-tab handler invoked when `clients.get(clientId)` receives a message. */
  onClientMessage:
    | ((message: unknown, ports: readonly { postMessage: (data: unknown) => void }[]) => void)
    | null = null;
  /** When false, every `fetch` rejects: the browser is offline. */
  online = true;

  constructor(
    readonly network: Map<string, FakeResponse>,
    state: WorkerState = newState(),
  ) {
    this.caches = state.caches;
  }

  /** The cache of one name, created if it does not exist yet, so a test can seed an entry. */
  cache(name: string): FakeCache {
    const existing = this.caches.get(name);
    if (existing !== undefined) return existing;
    const created = new FakeCache(this.network);
    this.caches.set(name, created);
    return created;
  }

  /** Every cache name the storage holds, sorted. */
  cacheNames(): string[] {
    return [...this.caches.keys()].toSorted();
  }

  /** Evaluates the generated worker script against this harness. */
  run(script: string): void {
    const caches = {
      open: async (name: string): Promise<FakeCache> => this.cache(name),
      keys: async (): Promise<string[]> => [...this.caches.keys()],
      delete: async (name: string): Promise<boolean> => this.caches.delete(name),
    };
    const self = {
      location: { origin: 'http://localhost' },
      clients: {
        claim: async (): Promise<void> => {
          this.claimed.push(true);
        },
        get: async (
          id: string,
        ): Promise<{
          postMessage: (
            message: unknown,
            ports?: readonly { postMessage: (data: unknown) => void }[],
          ) => void;
        } | null> =>
          id === 'tab-1'
            ? {
                postMessage: (message, ports = []): void => {
                  this.posted.push(message);
                  this.onClientMessage?.(message, ports);
                },
              }
            : null,
        matchAll: async (): Promise<{ postMessage: (message: unknown) => void }[]> => [
          {
            postMessage: (message: unknown): void => {
              this.posted.push(message);
            },
          },
        ],
      },
      skipWaiting: (): void => {
        this.skipped.push(true);
      },
      addEventListener: (type: string, listener: (event: unknown) => void): void => {
        const list = this.listeners.get(type) ?? [];
        list.push(listener);
        this.listeners.set(type, list);
      },
    };
    const fetchImpl = async (request: string | { url: string }): Promise<FakeResponse> => {
      const key = keyOf(request);
      this.fetched.push(key);
      if (!this.online) throw new Error('offline');
      const response = this.network.get(key);
      if (response === undefined) throw new Error(`no network response for ${key}`);
      return response;
    };
    // oxlint-disable-next-line no-implied-eval
    const factory = new Function('self', 'caches', 'fetch', 'Response', 'URL', script);
    factory(self, caches, fetchImpl, FakeResponse, URL);
  }

  /** Dispatches one event and awaits every `waitUntil` promise it collected. */
  async dispatch(type: string, event: Record<string, unknown>): Promise<void> {
    const waiting: Promise<unknown>[] = [];
    const wrapped = {
      ...event,
      waitUntil: (promise: Promise<unknown>): void => {
        waiting.push(promise);
      },
      respondWith: (promise: Promise<unknown>): void => {
        waiting.push(promise);
      },
    };
    for (const listener of this.listeners.get(type) ?? []) {
      listener(wrapped);
    }
    await Promise.all(waiting);
  }

  /** Dispatches a fetch and returns the response its `respondWith` produced. */
  async fetchEvent(request: FakeRequest, clientId = 'tab-1'): Promise<FakeResponse> {
    let responded: Promise<FakeResponse> | null = null;
    const event = {
      request,
      clientId,
      waitUntil: (): void => {},
      respondWith: (promise: Promise<FakeResponse>): void => {
        responded = promise;
      },
    };
    for (const listener of this.listeners.get('fetch') ?? []) {
      listener(event);
    }
    if (responded === null) {
      throw new Error('the worker did not answer the request');
    }
    return (responded as Promise<FakeResponse>).then((response) => response);
  }
}

/** A navigation request for one path. */
export function navigation(path: string): FakeRequest {
  return { method: 'GET', url: `http://localhost${path}`, mode: 'navigate' };
}

/** An asset request for one path. */
export function asset(path: string): FakeRequest {
  return { method: 'GET', url: `http://localhost${path}`, mode: 'cors' };
}
