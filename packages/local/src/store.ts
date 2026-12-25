/**
 * The local-first store: a durable cache, a durable queue of local writes, and their replay.
 *
 * The design rests on one invariant: **the serialized cache is the confirmed state, the queue is
 * the local intent**. A local mutation writes into an optimistic layer and is queued; `serialize()`
 * is base-layer only (§6.10 rule 6), so a reload restores the confirmed cache and re-derives every
 * pending layer from the queue. No optimistic payload is ever applied twice.
 *
 * The queue replays strictly in order. A GraphQL error parks the head entry and stops the pass, so a
 * later mutation never reaches the server before an earlier one; a transport failure retries the
 * head entry with exponential backoff. `research/local-first-report.md` records the conflict policy
 * and the cases it does not cover.
 *
 * Delivery is at most once per server receipt: every attempt of an entry carries its id as
 * `extensions.idempotencyKey`, the entry is marked `sent` durably before its first attempt, and an
 * entry whose outcome this store cannot know (it was sent by an earlier page load or by another tab)
 * is first sent with `extensions.replayOnly`, which asks for the receipt without running the
 * mutation. Two tabs on one adapter key deliver one at a time under a Web Lock, merge the stored queue
 * before every write, and tell each other about every queue change on a BroadcastChannel.
 * `apps/docs/content/offline.md` is the server half of the contract.
 */
import {
  GraphQLHttpError,
  HttpError,
  SnapshotLimitExceededError,
  SnapshotScopeMismatchError,
  allocateCorrelationId,
  applyOperations,
  checkSnapshotScope,
  emitRequestTrace,
  isAbortError,
  isPersistedQueryMiss,
  marshalInputs,
  requestStateOf,
  stableStringify,
  writeDocument,
} from '@flamme-graphql/runtime';
import type {
  Artifact,
  CacheLayer,
  Client,
  ClientPlugin,
  GraphQLResponseError,
  RecordId,
  RequestCause,
  RequestContext,
  RequestOutcomeKind,
  SerializedCache,
  TransportRequest,
  TransportResponse,
  Variables,
} from '@flamme-graphql/runtime';
import { browserAdapter } from './adapter.js';
import {
  fitSnapshotToBudget,
  groupFieldRefs,
  minQueueSnapshotBytes,
  pruneExpiredCache,
  reconcileRetiredDocuments,
  utf8ByteLength,
} from './budget.js';
import { SnapshotEncoder } from './encode.js';
import { describeError, dropLayer, isRecord, notifyRecords, recordsOf } from './internal.js';
import {
  IDEMPOTENCY_KEY_EXTENSION,
  IDEMPOTENCY_REFUSALS,
  QUEUED_FOR_EXTENSION,
  REPLAY_ONLY_EXTENSION,
} from './protocol.js';
import { decodeSnapshot, encodeSnapshot, SNAPSHOT_VERSION, validateEntry } from './snapshot.js';
import type {
  ConfirmedMutation,
  LocalAdapter,
  LocalChannel,
  LocalChannelFactory,
  LocalError,
  LocalErrorKind,
  LocalEvent,
  LocalFirst,
  LocalFirstOptions,
  LocalLockManager,
  LocalMutationOutcome,
  LocalMutateOptions,
  LocalQueryMaxAge,
  LocalScheduler,
  LocalSnapshot,
  LocalStatus,
  StoredDocumentMeta,
  StoredMutation,
} from './types.js';

/** The adapter key a store uses when the options name none. */
export const DEFAULT_KEY = 'flamme.local.v1';

/** The first retry delay when the options name none. */
const DEFAULT_INITIAL_DELAY_MS = 1000;

/** The retry ceiling when the options name none. */
const DEFAULT_MAX_DELAY_MS = 30_000;

/** The multiplier between attempts when the options name none. */
const DEFAULT_FACTOR = 2;

/** The persist window when the options name none: a burst of navigation writes becomes one write. */
const DEFAULT_PERSIST_DELAY_MS = 250;

/** The ceiling on the persist deferral when the options name none. */
const DEFAULT_PERSIST_MAX_DELAY_MS = 1000;

/**
 * How long a snapshot read may take before it counts as failed. A read that never settles must not
 * hold a restore, a switch and every `mutate()` waiting behind them forever: it is treated like a
 * failed read, which leaves the namespace unloaded and retries it on the storage backoff.
 */
const READ_TIMEOUT_MS = 10_000;

/** How many recent confirmations the envelope keeps for the other tabs. */
const CONFIRMED_LOG_SIZE = 32;

/** The outcome of one delivery attempt. */
interface Delivery {
  /**
   * `unsent` is a replay-only attempt the server answered 404: it holds no receipt, so the mutation
   * never committed and can be sent for real. `credentials` is a 401 or 403.
   */
  readonly kind: 'confirmed' | 'parked' | 'retry' | 'aborted' | 'unsent' | 'credentials';
  readonly data?: unknown;
  readonly errors?: readonly GraphQLResponseError[] | null;
  readonly error?: LocalError;
}

/** The platform's connectivity, without a `navigator` outside a browser. */
function platformOnline(): boolean {
  const navigatorLike: Navigator | undefined = globalThis.navigator;
  return navigatorLike === undefined || navigatorLike.onLine;
}

/** The `navigator` members the coordination defaults read, absent outside a browser. */
interface LocksCarrier {
  readonly locks?: LocalLockManager;
}

/** The global `BroadcastChannel` constructor, absent on old hosts. */
interface ChannelCarrier {
  readonly BroadcastChannel?: new (name: string) => LocalChannel;
}

/** The platform's `navigator.locks`, or `null` (an insecure context, an old browser, Node). */
function platformLocks(): LocalLockManager | null {
  const carrier: LocksCarrier | undefined = globalThis.navigator;
  return carrier?.locks ?? null;
}

/** The platform's `BroadcastChannel`, or `null`. */
function platformChannel(): LocalChannelFactory | null {
  const carrier: ChannelCarrier = globalThis;
  const Channel = carrier.BroadcastChannel;
  return Channel === undefined ? null : (name) => new Channel(name);
}

/** The `crypto` member the entry ids read, absent on old hosts. */
interface CryptoCarrier {
  readonly crypto?: { readonly randomUUID?: () => string };
}

/**
 * The variables a queued write is sent and written with: the caller's variables, which the queue
 * stores as they were passed, marshalled the way the client's own `mutate` marshals them (defaults,
 * the synthesized variables of fragment defaults, and only the variables the operation declares).
 * Marshalling at every use, not at enqueue, covers entries an earlier release queued too.
 */
function wireVariables(entry: StoredMutation): Variables {
  return marshalInputs(entry.artifact, entry.variables);
}

function randomToken(): string {
  const carrier: CryptoCarrier = globalThis;
  const uuid = carrier.crypto?.randomUUID;
  if (uuid !== undefined) {
    return uuid.call(carrier.crypto);
  }
  return `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

/** One message on the cross-tab channel. */
type TabMessage =
  | { readonly type: 'queued'; readonly entry: StoredMutation }
  | { readonly type: 'confirmed'; readonly id: string; readonly data: unknown }
  | { readonly type: 'parked'; readonly id: string; readonly error: LocalError }
  | { readonly type: 'discarded'; readonly id: string }
  | { readonly type: 'credentials'; readonly error: LocalError }
  | { readonly type: 'resumed' };

/** Narrows a channel payload to a {@link TabMessage}; anything else is ignored. */
function readTabMessage(value: unknown): TabMessage | null {
  if (!isRecord(value)) {
    return null;
  }
  const type = value['type'];
  if (type === 'resumed') {
    return { type };
  }
  const error = value['error'];
  if (type === 'credentials') {
    return isLocalError(error) ? { type, error } : null;
  }
  if (type === 'queued') {
    const entry = value['entry'];
    const decoded = validateEntry(entry);
    return decoded === null ? null : { type, entry: decoded };
  }
  const id = value['id'];
  if (typeof id !== 'string') {
    return null;
  }
  if (type === 'confirmed') {
    return { type, id, data: value['data'] ?? null };
  }
  if (type === 'discarded') {
    return { type, id };
  }
  if (type === 'parked' && isLocalError(error)) {
    return { type, id, error };
  }
  return null;
}

/** `true` for a {@link LocalError} another tab built and the channel structured-cloned. */
function isLocalError(value: unknown): value is LocalError {
  return (
    isRecord(value) && typeof value['kind'] === 'string' && typeof value['message'] === 'string'
  );
}

/**
 * Two confirmation logs as one: each id once, oldest first by confirmation time, keeping the most
 * recent {@link CONFIRMED_LOG_SIZE}. Ordering by time rather than by which log came first is what
 * keeps a tab holding an old log from pushing newer confirmations out.
 */
function mergeConfirmed(
  first: readonly ConfirmedMutation[],
  second: readonly ConfirmedMutation[],
): ConfirmedMutation[] {
  const byId = new Map<string, ConfirmedMutation>();
  for (const entry of [...first, ...second]) {
    byId.set(entry.id, entry);
  }
  return [...byId.values()].toSorted((a, b) => a.at - b.at).slice(-CONFIRMED_LOG_SIZE);
}

/**
 * Another writer's stored queue merged with this store's, in the stored order first (the rule
 * {@link LocalFirstStore} documents on its own merge): settled ids are never re-adopted, an entry
 * both hold is merged, and an entry only this store holds is kept unless it was already stored once.
 */
function mergeQueues(
  stored: readonly StoredMutation[],
  pending: readonly StoredMutation[],
  knownStored: ReadonlySet<string>,
  settled: ReadonlySet<string>,
): StoredMutation[] {
  const storedIds = new Set(stored.map((entry) => entry.id));
  const own = new Map(pending.map((entry) => [entry.id, entry]));
  const next: StoredMutation[] = [];
  for (const entry of stored) {
    if (settled.has(entry.id)) {
      continue;
    }
    const mine = own.get(entry.id);
    next.push(mine === undefined ? entry : mergeEntry(mine, entry));
  }
  for (const entry of pending) {
    if (!storedIds.has(entry.id) && !knownStored.has(entry.id)) {
      next.push(entry);
    }
  }
  return next;
}

/** A budget overflow discovered when even an empty cache plus pending mutations exceeds `maxBytes`. */
interface BudgetOverflow {
  readonly bytes: number;
  readonly maxBytes: number;
}

/** Pure output of projecting the live cache and document metadata onto `maxAge`/`maxBytes`. */
interface BudgetProjection {
  readonly encoded: string;
  readonly budgetOverflow: BudgetOverflow | null;
}

/** What a user switch writes for the session it leaves, captured before anything is reset. */
type OutgoingSnapshot =
  | {
      readonly mode: 'incremental';
      readonly key: string;
      /**
       * The session had read its snapshot. When it had not, only its queue is written, merged into
       * whatever the key holds, and the key's cache is kept: the session never saw it.
       */
      readonly loaded: boolean;
      readonly encoder: SnapshotEncoder;
      readonly encoded: string;
      readonly written: string | null;
      readonly pending: readonly StoredMutation[];
      readonly lastSyncedAt: number | null;
      readonly confirmations: readonly ConfirmedMutation[];
      readonly stored: ReadonlySet<string>;
      readonly settled: ReadonlySet<string>;
    }
  | {
      readonly mode: 'budgeted';
      readonly key: string;
      readonly loaded: boolean;
      readonly cache: SerializedCache;
      readonly documents: readonly StoredDocumentMeta[];
      readonly encoded: string;
      readonly budgetOverflow: BudgetOverflow | null;
      readonly written: string | null;
      readonly pending: readonly StoredMutation[];
      readonly lastSyncedAt: number | null;
      readonly confirmations: readonly ConfirmedMutation[];
      readonly stored: ReadonlySet<string>;
      readonly settled: ReadonlySet<string>;
    };

function parkRevisionOf(entry: StoredMutation): number {
  return entry.parkRevision ?? (entry.parked !== undefined ? 1 : 0);
}

function mergeEntry(own: StoredMutation, stored: StoredMutation): StoredMutation {
  const attempts = Math.max(own.attempts, stored.attempts);
  const sent = own.sent === true || stored.sent === true;
  const ownRev = parkRevisionOf(own);
  const storedRev = parkRevisionOf(stored);
  let parked: LocalError | undefined;
  let parkRevision: number;
  if (storedRev > ownRev) {
    parked = stored.parked;
    parkRevision = storedRev;
  } else if (ownRev > storedRev) {
    parked = own.parked;
    parkRevision = ownRev;
  } else {
    parked = own.parked ?? stored.parked;
    parkRevision = ownRev;
  }
  const normalizedRevision = parkRevision > 0 ? parkRevision : undefined;
  if (
    attempts === own.attempts &&
    sent === (own.sent === true) &&
    parked === own.parked &&
    normalizedRevision === own.parkRevision
  ) {
    return own;
  }
  const { parked: _prevParked, parkRevision: _prevRev, ...base } = own;
  return {
    ...base,
    attempts,
    ...(sent ? { sent: true } : {}),
    ...(parked === undefined ? {} : { parked }),
    ...(normalizedRevision === undefined ? {} : { parkRevision: normalizedRevision }),
  };
}

/**
 * The adapter key of one user's snapshot: `<key>:user:<id>`, `<key>:signed-out` while nobody is
 * signed in, and the key itself for a store that has no notion of a user.
 */
export function namespaceOf(key: string, user: string | null | undefined): string {
  if (user === undefined) {
    return key;
  }
  return user === null ? `${key}:signed-out` : `${key}:user:${user}`;
}

/** The default scheduler: `setTimeout`, with the canceller the store keeps. */
function defaultSchedule(run: () => void, delayMs: number): () => void {
  const timer = setTimeout(run, delayMs);
  return () => {
    clearTimeout(timer);
  };
}

/**
 * The default persist scheduler: the window first, then the first idle moment after it.
 *
 * The write happens `delayMs` after the last change (the window), at idle time when the browser
 * offers one, and no later than one more `delayMs` after that (`timeout` is the idle callback's own
 * deadline). Idle time is the right moment for a write nothing is waiting on, but it is **not** the
 * window: scheduling the callback directly on `requestIdleCallback` made every burst element its own
 * persist, because the thread goes idle between two network answers. `requestIdleCallback` is
 * missing outside a browser (and in jsdom), and then the timer's own callback is the write.
 */
function idleSchedule(run: () => void, delayMs: number): () => void {
  let idle: number | null = null;
  let cancelled = false;
  const timer = setTimeout(() => {
    if (cancelled) {
      return;
    }
    const request = globalThis.requestIdleCallback;
    if (typeof request === 'function') {
      idle = request(
        () => {
          idle = null;
          run();
        },
        { timeout: delayMs },
      );
      return;
    }
    run();
  }, delayMs);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    const cancel = globalThis.cancelIdleCallback;
    if (idle !== null && typeof cancel === 'function') {
      cancel(idle);
    }
  };
}

/** The structural event target; `window` satisfies it. */
interface EventTargetLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** The store behind {@link LocalFirst}. */
class LocalFirstStore implements LocalFirst {
  #client: Client | undefined;
  readonly #adapter: LocalAdapter;
  readonly #key: string;
  readonly #scope: string | undefined;
  readonly #online: () => boolean;
  readonly #retry: { readonly initial: number; readonly max: number; readonly factor: number };
  readonly #maxAttempts: number;
  readonly #now: () => number;
  readonly #schedule: LocalScheduler;
  readonly #persistDelay: number;
  readonly #persistMaxDelay: number;
  readonly #persistSchedule: LocalScheduler;
  readonly #events: EventTargetLike | null;
  readonly #locks: LocalLockManager | null;
  readonly #maxAge: number | undefined;
  readonly #queryMaxAge: LocalQueryMaxAge | undefined;
  readonly #maxBytes: number | undefined;
  /** Document key -> per-document persistence lifetime & field ownership metadata. */
  readonly #documents = new Map<string, StoredDocumentMeta>();
  /** Monotonic revision of `#documents`, compared against `#persistedMetaVersion`. */
  #metaVersion = 0;
  /** Last `#metaVersion` accepted by the adapter, so failed writes never lose dirty tracking. */
  #persistedMetaVersion = 0;
  #channel: LocalChannel | null;
  readonly #openChannel: LocalChannelFactory | null;
  /** Aborts the deliveries of the current user's session; replaced by every user switch. */
  #session = new AbortController();
  /** The signed-in user, `null` when signed out, `undefined` when the store has no user notion. */
  #user: string | null | undefined;
  /** The adapter key of the current user's snapshot, which also names its locks and its channel. */
  #storageKey: string;
  /** Bumped by every user switch; work started for an earlier user stops when it sees the change. */
  #generation = 0;
  /** A user switch is in progress: nothing is persisted until the next user's snapshot is read. */
  #switching = false;
  /**
   * The current namespace's snapshot has been read (or there was none to read), so a write cannot
   * overwrite stored data this store never saw. `false` while a restore or a switch is reading.
   */
  #loaded = true;
  /** The restores and switches, one after the other: each reads only once the previous is done. */
  #tasks: Promise<unknown> = Promise.resolve();
  /** How many restores and switches are queued or running. */
  #taskCount = 0;
  /** Entries a store without a user left under the plain key, waiting for `adoptUnscoped()`. */
  #unscopedPending = 0;
  /** The failure of the latest snapshot read, on the status until a read succeeds. */
  #readError: LocalError | null = null;
  /** The canceller of the scheduled write after the adapter refused one. */
  #cancelWriteRetry: (() => void) | null = null;
  /** The canceller of the scheduled re-read of an unreadable snapshot. */
  #cancelReload: (() => void) | null = null;
  /** Entry id → its optimistic layer; every entry with an optimistic payload has exactly one. */
  readonly #layers = new Map<string, CacheLayer>();
  /** Entries the server rejected, which no pass may re-send until `retry()` clears them. */
  readonly #parked = new Set<string>();
  /** The payload of each confirmed entry, handed to its `mutate()` caller exactly once. */
  readonly #settled = new Map<string, unknown>();
  readonly #listeners = new Set<(event: LocalEvent) => void>();
  /** Entries whose `mutate()` call is still waiting for its outcome. */
  readonly #awaiting = new Set<string>();
  /**
   * Entries this store marked `sent` or sent for real in this session: their outcome is its own to
   * learn, so they are never asked for with `replayOnly`.
   */
  readonly #sentHere = new Set<string>();
  /** Entries confirmed or discarded in this session, here or in another tab; never re-adopted. */
  readonly #settledIds = new Set<string>();
  /** The queue ids of the snapshot this store last read or wrote, to tell "settled elsewhere". */
  #stored = new Set<string>();
  /** The recent confirmations the envelope carries for the other tabs; empty without Web Locks. */
  #confirmations: ConfirmedMutation[] = [];
  /** Entries queued here that the other tabs have not been told about, because no write held them yet. */
  readonly #unannounced = new Set<string>();
  /** Whether the latest adapter write succeeded; an entry is sent or announced only after one did. */
  #durable = true;
  /** The failure of the latest adapter write, on the status until a write succeeds. */
  #writeError: LocalError | null = null;
  /** Consecutive storage retries, the exponent of their backoff; reset by a successful write. */
  #storageRetries = 0;

  #pending: StoredMutation[] = [];
  /** Bumped whenever {@link #pending} changes, so a drain can tell that the queue moved. */
  #queueRevision = 0;
  /** Set by an `online`/`offline` event; `null` means "ask the connectivity source". */
  #forcedOnline: boolean | null = null;
  #syncing = false;
  /** A flush is waiting for the delivery lock, so another one would only queue behind it. */
  #flushQueued = false;
  /** A 401 or an `UNAUTHENTICATED` error stopped delivery until the credentials work again. */
  #awaitingCredentials = false;
  /** One held entry is being tried after the tab came back. */
  #probing = false;
  #lastSyncedAt: number | null = null;
  #error: LocalError | null = null;
  #disposed = false;
  #sequence = 0;
  #writeChain: Promise<void> = Promise.resolve();
  /** The encoder holding the envelope as fragments; built from the cache on the first persist. */
  #encoder: SnapshotEncoder | null = null;
  /** The payload the adapter last accepted, so an unchanged snapshot is not written twice. */
  #written: string | null = null;
  /** Writes queued on {@link #writeChain} and not settled yet. */
  #writing = 0;
  /** The canceller of the open coalescing window, or `null` when none is open. */
  #cancelWindow: (() => void) | null = null;
  /** The clock reading the open window started at, for its ceiling. */
  #windowOpenedAt = 0;
  #cancelRetry: (() => void) | null = null;
  #status: LocalStatus;

  constructor(options: LocalFirstOptions) {
    this.#client = options.client;
    this.#adapter = options.adapter ?? browserAdapter();
    this.#key = options.key ?? DEFAULT_KEY;
    this.#scope = options.scope;
    this.#online = options.online ?? platformOnline;
    this.#retry = {
      initial: options.retry?.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS,
      max: options.retry?.maxDelayMs ?? DEFAULT_MAX_DELAY_MS,
      factor: options.retry?.factor ?? DEFAULT_FACTOR,
    };
    this.#maxAttempts = options.maxAttempts ?? Number.POSITIVE_INFINITY;
    this.#now = options.now ?? (() => Date.now());
    this.#schedule = options.schedule ?? defaultSchedule;
    this.#persistDelay = options.persist?.delayMs ?? DEFAULT_PERSIST_DELAY_MS;
    this.#persistMaxDelay = options.persist?.maxDelayMs ?? DEFAULT_PERSIST_MAX_DELAY_MS;
    this.#persistSchedule = options.persist?.schedule ?? idleSchedule;
    const events = options.events === undefined ? globalThis.window : options.events;
    this.#events = events ?? null;
    this.#locks = options.locks === undefined ? platformLocks() : options.locks;
    this.#maxAge = normalizePositiveFinite(options.maxAge);
    this.#queryMaxAge = options.queryMaxAge;
    this.#maxBytes = normalizePositiveFinite(options.maxBytes);
    this.#openChannel = options.channel === undefined ? platformChannel() : options.channel;
    this.#user = options.user;
    this.#storageKey = namespaceOf(this.#key, this.#user);
    this.#channel = this.#connectChannel();
    this.#status = this.#buildStatus();
    this.#attachEvents();
    this.#client?.retain(this);
  }

  get status(): LocalStatus {
    return this.#status;
  }

  get queue(): readonly StoredMutation[] {
    return [...this.#pending];
  }

  /**
   * The pipeline hook that persists after every request.
   *
   * `end` runs for every artifact kind, so a query's payload reaches the adapter without the app
   * waiting for `pagehide`. The write is coalesced, and a failure is reported as a storage error
   * rather than thrown into the pipeline.
   */
  get plugin(): ClientPlugin {
    return {
      name: 'localFirst',
      end: (ctx): void => {
        this.#trackQueryPersistence(ctx);
        this.schedulePersist();
        if (this.#awaitingCredentials && signedIn(ctx)) {
          this.#autoResume();
        }
      },
    };
  }

  #usesBudgeting(): boolean {
    return (
      this.#maxAge !== undefined ||
      this.#queryMaxAge !== undefined ||
      this.#maxBytes !== undefined ||
      this.#documents.size > 0
    );
  }

  #resolveMaxAge(
    artifact: Artifact,
    variables: Variables,
    override: number | undefined,
  ): number | undefined {
    const direct = normalizePositiveFinite(override);
    if (direct !== undefined) {
      return direct;
    }
    if (this.#queryMaxAge !== undefined) {
      const configured =
        typeof this.#queryMaxAge === 'function'
          ? this.#queryMaxAge(artifact, variables)
          : this.#queryMaxAge[artifact.name];
      const normalized = normalizePositiveFinite(configured);
      if (normalized !== undefined) {
        return normalized;
      }
    }
    return this.#maxAge;
  }

  #trackQueryPersistence(ctx: RequestContext): void {
    if (ctx.artifact.kind !== 'query') {
      return;
    }
    const state = requestStateOf(ctx);
    if (state.aborted || ctx.result.data === null) {
      return;
    }
    const override = state.persistMaxAge;
    if (
      this.#maxAge === undefined &&
      this.#queryMaxAge === undefined &&
      this.#maxBytes === undefined &&
      override === undefined &&
      this.#documents.size === 0
    ) {
      return;
    }
    const docKey = `${ctx.artifact.hash}::${stableStringify(ctx.variables)}`;
    const now = this.#now();
    const fetchedFromNetwork =
      state.fetched && state.response?.data !== undefined && state.response.data !== null;

    if (fetchedFromNetwork) {
      const refs = ctx.cache.fieldRefs({
        selection: ctx.artifact.selection,
        variables: ctx.variables,
      });
      const ttl = this.#resolveMaxAge(ctx.artifact, ctx.variables, override);
      const pageKey = ctx.cache.pageKey(ctx.artifact, ctx.variables);
      const nextFields = groupFieldRefs(refs);
      const nextPages = pageKey === null ? [] : [pageKey];
      const previous = this.#documents.get(docKey);
      reconcileRetiredDocuments(this.#documents, docKey, previous, nextFields, nextPages, now);
      this.#documents.set(docKey, {
        key: docKey,
        fetchedAt: now,
        lastUsedAt: now,
        ...(ttl === undefined ? {} : { expiresAt: now + ttl }),
        fields: nextFields,
        ...(nextPages.length === 0 ? {} : { pages: nextPages }),
      });
      this.#metaVersion += 1;
      return;
    }

    if (!ctx.setup && !ctx.result.partial) {
      const existing = this.#documents.get(docKey);
      if (existing !== undefined && existing.lastUsedAt !== now) {
        this.#documents.set(docKey, { ...existing, lastUsedAt: now });
        this.#metaVersion += 1;
      }
    }
  }

  #currentDocuments(): readonly StoredDocumentMeta[] {
    if (this.#documents.size === 0) {
      return [];
    }
    return [...this.#documents.values()].toSorted((left, right) =>
      left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
    );
  }

  #mergeRestoredDocuments(documents: readonly StoredDocumentMeta[]): void {
    for (const doc of documents) {
      if (!this.#documents.has(doc.key)) {
        this.#documents.set(doc.key, doc);
      }
    }
  }

  /**
   * Lifts a credentials hold because another request just proved the credentials work again, and
   * delivers. The other tabs lift theirs through the `resumed` message and do not deliver: this
   * tab's pass runs under the delivery lock, so the queue drains once.
   */
  #autoResume(): void {
    this.#liftCredentialsHold();
    this.#emitChange();
    void this.flush();
  }

  /**
   * Tries the queue's next entry once while it is held for credentials, after the tab came back
   * (focus, a visible tab, the network). Nothing is invented: the probe is the entry itself, so a
   * still-refused one holds again, and no probe starts while another is in flight.
   */
  async #probe(): Promise<void> {
    if (!this.#awaitingCredentials || this.#probing || !this.#isOnline()) {
      return;
    }
    this.#probing = true;
    try {
      await this.flush();
    } finally {
      this.#probing = false;
    }
  }

  connect(client: Client): void {
    if (this.#client !== undefined && this.#client !== client) {
      throw new Error(
        'LocalFirst.connect() was called with a second client; one store mirrors one client.',
      );
    }
    this.#client = client;
    client.retain(this);
    this.#emitChange();
  }

  async restore(): Promise<void> {
    const generation = this.#generation;
    this.#loaded = false;
    const loaded = await this.#task(async () =>
      generation === this.#generation ? (await this.#load()).shouldFlush : false,
    );
    if (loaded && generation === this.#generation && this.#isOnline()) {
      await this.flush();
    }
  }

  /** How many entries the unscoped snapshot under the plain key holds. */
  async #countUnscoped(): Promise<number> {
    let raw: string | null;
    try {
      raw = await this.#adapter.get(this.#key);
    } catch {
      return 0;
    }
    if (raw === null || raw === '') {
      return 0;
    }
    const decoded = decodeSnapshot(raw);
    return decoded.ok ? decoded.snapshot.queue.length : 0;
  }

  /**
   * Moves the queue stored under the plain key (by a store that had no user) into the signed-in
   * user's queue, and answers how many entries it adopted.
   *
   * Never automatic: those writes were made by whoever used the device before users were tracked,
   * and only the app knows who that was. Each adopted entry keeps its id, so a server that already
   * holds its receipt still answers it once, and is stamped with the current user. The plain key
   * keeps its cache and loses its queue.
   */
  adoptUnscoped(): Promise<number> {
    const user = this.#user;
    if (typeof user !== 'string') {
      return Promise.reject(
        new Error(
          'LocalFirst.adoptUnscoped() needs a signed-in user to adopt the unscoped queue for.',
        ),
      );
    }
    return this.#task(async () => {
      if (this.#user !== user) {
        return 0;
      }
      let count = 0;
      await this.#withLock(
        'storage',
        async () => {
          count = await this.#adoptLocked(user);
        },
        this.#key,
      );
      return count;
    }).then(async (count) => {
      if (count > 0 && this.#isOnline()) {
        await this.flush();
      }
      return count;
    });
  }

  /** Reads the plain key's queue, or `null` (and a reported storage error) when it cannot. */
  async #readUnscoped(): Promise<LocalSnapshot | null> {
    let raw: string | null;
    try {
      raw = await this.#adapter.get(this.#key);
    } catch (error) {
      this.#fail(
        'storage',
        null,
        `could not read the unscoped queue: ${describeError(error)}`,
        null,
        null,
        false,
      );
      return null;
    }
    const decoded = raw === null || raw === '' ? null : decodeSnapshot(raw);
    return decoded !== null && decoded.ok ? decoded.snapshot : null;
  }

  /**
   * The adoption, holding the plain key's storage lock: the entries are read, made durable in the
   * user's queue, and then removed from the plain key by id, from a snapshot read again right
   * before that write. With Web Locks no other tab writes the plain key in between, so an entry an
   * older tab queued there meanwhile is kept. Without them, the window between that last read and
   * the write remains, and a write landing in it is lost from storage (the tab that made it still
   * holds it and writes it again with its next persist).
   */
  async #adoptLocked(user: string): Promise<number> {
    const snapshot = await this.#readUnscoped();
    if (snapshot === null || this.#user !== user) {
      return 0;
    }
    const known = new Set(this.#pending.map((entry) => entry.id));
    const adopted: StoredMutation[] = [];
    for (const entry of snapshot.queue) {
      if (!known.has(entry.id) && (entry.user === undefined || entry.user === user)) {
        adopted.push({ ...entry, user });
      }
    }
    if (adopted.length === 0) {
      return 0;
    }
    this.#pending.push(...adopted);
    this.#queueRevision += 1;
    this.#rebuild();
    this.#emitChange();
    if (!(await this.#persistDurably())) {
      return adopted.length;
    }
    const latest = await this.#readUnscoped();
    if (latest === null) {
      return adopted.length;
    }
    const moved = new Set(adopted.map((entry) => entry.id));
    const remaining = latest.queue.filter((entry) => !moved.has(entry.id));
    try {
      await this.#adapter.set(this.#key, encodeSnapshot({ ...latest, queue: remaining }));
    } catch (error) {
      this.#fail(
        'storage',
        null,
        `could not remove the adopted entries from the unscoped queue: ${describeError(error)}`,
        null,
        null,
        false,
      );
      return adopted.length;
    }
    this.#unscopedPending = remaining.length;
    this.#emitChange();
    return adopted.length;
  }

  /** Runs `run` after every restore and switch queued before it. */
  #task<T>(run: () => Promise<T>): Promise<T> {
    this.#taskCount += 1;
    const result = this.#tasks.then(run);
    this.#tasks = result.then(
      () => undefined,
      () => undefined,
    );
    return result.finally(() => {
      this.#taskCount -= 1;
    });
  }

  /**
   * Reads the current namespace's snapshot into the store: the cache is filled, the queue adopted
   * and its local writes re-derived. Reports whether the caller may flush and whether a persist
   * was deferred while switching users.
   */
  async #load(): Promise<{ readonly shouldFlush: boolean; readonly needsPersist: boolean }> {
    const client = this.#requireClient();
    const generation = this.#generation;
    const key = this.#storageKey;
    const none = { shouldFlush: false, needsPersist: false } as const;
    this.#loaded = false;
    this.#cancelReload?.();
    this.#cancelReload = null;
    this.#cancelWriteRetry?.();
    this.#cancelWriteRetry = null;
    const unscoped = this.#user === undefined ? 0 : await this.#countUnscoped();
    let raw: string | null;
    try {
      raw = await this.#read(key);
    } catch (error) {
      if (generation !== this.#generation || key !== this.#storageKey) {
        return none;
      }
      this.#unscopedPending = unscoped;
      this.#fail(
        'storage',
        null,
        `could not read the stored snapshot, so nothing is written over it until a read succeeds: ${describeError(error)}`,
        null,
        null,
        true,
      );
      this.#readError = this.#error;
      this.#scheduleReload(generation);
      return none;
    }
    if (generation !== this.#generation || key !== this.#storageKey) {
      return none;
    }
    this.#loaded = true;
    this.#unscopedPending = unscoped;
    if (this.#readError !== null) {
      if (this.#error === this.#readError) {
        this.#error = null;
      }
      this.#readError = null;
    }
    if (raw === null || raw === '') {
      this.#emitChange();
      if (this.#pending.length === 0) {
        return none;
      }
      if (this.#switching) {
        return { shouldFlush: true, needsPersist: true };
      }
      await this.persist();
      return { shouldFlush: true, needsPersist: false };
    }
    const decoded = decodeSnapshot(raw);
    if (!decoded.ok) {
      this.#fail('storage', null, decoded.problem, null, null, false);
      return none;
    }
    if (decoded.discarded !== undefined) {
      this.#fail('storage', null, decoded.discarded, null, null, false);
    }
    const compatibility = this.#classifySnapshotScope(decoded.snapshot);
    let cacheRejected: unknown = null;
    let expiredPruned = false;
    if (compatibility.kind === 'incompatible-cache') {
      cacheRejected = compatibility.error;
    } else if (compatibility.kind === 'compatible') {
      const pruned = pruneExpiredCache(
        decoded.snapshot.cache,
        decoded.snapshot.meta,
        this.#now(),
        this.#maxAge,
      );
      expiredPruned = pruned.pruned;
      if (pruned.meta !== undefined) {
        this.#mergeRestoredDocuments(pruned.meta.documents);
      }
      try {
        client.hydrateMissing(pruned.cache);
      } catch (error) {
        cacheRejected = error;
      }
    }
    const localScopeRotated = compatibility.kind === 'rotated-local';
    if (decoded.dropped > 0) {
      this.#fail(
        'storage',
        null,
        `${decoded.dropped} queued mutation${decoded.dropped === 1 ? '' : 's'} could not be replayed and were dropped`,
        null,
        null,
        false,
      );
    }
    const owned = decoded.snapshot.queue.filter((entry) => this.#ownedByUser(entry));
    const waiting = this.#pending;
    this.#pending = mergeQueues(owned, waiting, new Set(), this.#settledIds);
    this.#syncParkedFromQueue();
    const unwritten =
      localScopeRotated || expiredPruned || this.#pending.length > decoded.snapshot.queue.length;
    this.#stored = new Set(decoded.snapshot.queue.map((entry) => entry.id));
    this.#confirmations =
      this.#locks === null
        ? []
        : mergeConfirmed(decoded.snapshot.confirmed ?? [], this.#confirmations);
    this.#queueRevision += 1;
    this.#lastSyncedAt = decoded.snapshot.lastSyncedAt;
    this.#encoder = null;
    this.#written = cacheRejected === null && !localScopeRotated && !expiredPruned ? raw : null;
    if (cacheRejected !== null) {
      const isScopeMismatch = cacheRejected instanceof SnapshotScopeMismatchError;
      const message = isScopeMismatch
        ? `the stored cache was discarded due to an incompatible scope: ${describeError(cacheRejected)}`
        : `the stored cache was refused: ${describeError(cacheRejected)}`;
      if (!(cacheRejected instanceof SnapshotLimitExceededError) && owned.length > 0) {
        const at = this.#now();
        for (const entry of owned) {
          if (isScopeMismatch || entry.parked === undefined) {
            this.#park(
              entry,
              entry.parked ?? {
                kind: 'storage',
                mutationId: entry.id,
                message,
                errors: null,
                status: null,
                at,
              },
              false,
            );
          }
        }
        return none;
      }
      this.#fail('storage', null, message, null, null, false);
      if (isScopeMismatch) {
        this.#emitChange();
        return none;
      }
    }
    this.#rebuild();
    this.#emitChange();
    let needsPersist = false;
    if (unwritten) {
      if (this.#switching) {
        needsPersist = true;
      } else {
        await this.persist();
      }
    }
    return {
      shouldFlush: this.#pending.some((entry) => !this.#parked.has(entry.id)),
      needsPersist,
    };
  }

  #classifySnapshotScope(
    snapshot: LocalSnapshot,
  ):
    | { readonly kind: 'compatible' }
    | { readonly kind: 'rotated-local' }
    | { readonly kind: 'incompatible-cache'; readonly error: SnapshotScopeMismatchError } {
    const client = this.#client;
    if (client !== undefined) {
      const scopeError = checkSnapshotScope(
        snapshot.cache.scope,
        client.cache.scope,
        client.cache.config.scope !== undefined,
      );
      if (scopeError !== null) {
        return { kind: 'incompatible-cache', error: scopeError };
      }
    }
    if (this.#scope !== undefined && snapshot.scope !== this.#scope) {
      return { kind: 'rotated-local' };
    }
    return { kind: 'compatible' };
  }

  #syncParkedFromQueue(): void {
    let lastParkedError: LocalError | null = null;
    for (const entry of this.#pending) {
      if (entry.parked !== undefined) {
        this.#parked.add(entry.id);
        lastParkedError = entry.parked;
      } else {
        this.#parked.delete(entry.id);
        if (this.#error?.mutationId === entry.id) {
          this.#error = null;
        }
      }
    }
    if (lastParkedError !== null && this.#error === null) {
      this.#error = lastParkedError;
    }
  }

  /** One snapshot read, failed when it does not settle within {@link READ_TIMEOUT_MS}. */
  async #read(key: string): Promise<string | null> {
    const timer: { cancel?: () => void } = {};
    const timeout = new Promise<never>((_resolve, reject) => {
      timer.cancel = this.#schedule(() => {
        reject(new Error(`the read did not settle within ${READ_TIMEOUT_MS} ms`));
      }, READ_TIMEOUT_MS);
    });
    try {
      return await Promise.race([this.#adapter.get(key), timeout]);
    } finally {
      timer.cancel?.();
    }
  }

  /**
   * Reads the snapshot of the current namespace again, on the storage backoff, after a read failed.
   * Until a read succeeds nothing is written to that key, and the writes queued meanwhile wait in
   * memory; the read that succeeds merges them into the stored queue and writes the result.
   */
  #scheduleReload(generation: number): void {
    if (this.#disposed) {
      return;
    }
    this.#storageRetries += 1;
    const delay = Math.min(
      this.#retry.max,
      this.#retry.initial * this.#retry.factor ** (this.#storageRetries - 1),
    );
    this.#cancelReload = this.#schedule(() => {
      this.#cancelReload = null;
      void this.#reload(generation);
    }, delay);
  }

  /** The scheduled re-read, then a flush when it adopted anything. */
  async #reload(generation: number): Promise<void> {
    const loaded = await this.#task(async () =>
      generation === this.#generation ? (await this.#load()).shouldFlush : false,
    );
    if (loaded && generation === this.#generation && this.#isOnline()) {
      await this.flush();
    }
  }

  /**
   * The retired name of {@link LocalFirstStore.restore}.
   *
   * `hydrate` already means SSR cache hydration in this codebase (`createFlamme({ hydrate })`,
   * `client.hydrate`, `Cache.hydrate`), so the method that restores the durable snapshot is
   * `restore()`. This member is kept only to fail loudly: it is typed `never`, so a caller still
   * using the old name gets a compile error, and a caller that reaches it at runtime gets the
   * replacement's name instead of `undefined is not a function`.
   *
   * @deprecated Use {@link LocalFirstStore.restore}.
   */
  get hydrate(): never {
    throw new Error(
      'LocalFirst.hydrate() was renamed to restore(): "hydrate" already means SSR cache hydration ' +
        'in Flamme (createFlamme({ hydrate }), client.hydrate, Cache.hydrate). Call local.restore() ' +
        'to restore the durable snapshot.',
    );
  }

  /**
   * Opens the coalescing window, or re-arms it when one is already open.
   *
   * A no-op when the adapter already holds everything the cache and the queue carry: an unchanged
   * payload must not cost a write, and a lane that is already open is re-armed rather than doubled,
   * so a burst of navigation writes produces exactly one adapter write. The window is trailing, but
   * it never runs longer than `persist.maxDelayMs` from the first change, so a stream of writes
   * cannot defer durability forever.
   */
  schedulePersist(): void {
    if (
      this.#disposed ||
      this.#switching ||
      !this.#loaded ||
      this.#client === undefined ||
      !this.#needsPersist()
    ) {
      return;
    }
    const now = this.#now();
    if (this.#cancelWindow !== null) {
      if (now - this.#windowOpenedAt >= this.#persistMaxDelay) {
        return;
      }
      this.#cancelWindow();
    } else {
      this.#windowOpenedAt = now;
    }
    this.#cancelWindow = this.#persistSchedule(() => {
      this.#cancelWindow = null;
      void this.persist();
    }, this.#persistDelay);
  }

  /**
   * Writes the confirmed cache plus the queue to the adapter.
   *
   * The encode happens before anything is awaited, so a later queue change cannot leak into the
   * snapshot this call promises. Only the cache entries that changed are re-encoded
   * ({@link SnapshotEncoder}), and a payload the adapter already holds is not written again.
   */
  persist(): Promise<void> {
    this.#cancelPersistWindow();
    if (this.#switching || !this.#loaded) {
      return Promise.resolve();
    }
    const generation = this.#generation;
    const key = this.#storageKey;
    const budgeted = this.#usesBudgeting();
    const metaVersion = this.#metaVersion;
    let projection: BudgetProjection | null = null;
    let encoder: SnapshotEncoder | null = null;
    let encoded: string;
    if (budgeted) {
      const client = this.#requireClient();
      const serialized = client.serialize();
      void client.serializeChanges();
      projection = this.#projectBudgeted(
        serialized,
        this.#currentDocuments(),
        this.#pending,
        this.#lastSyncedAt,
        this.#confirmations,
      );
      encoded = projection.encoded;
    } else {
      const changes = this.#requireClient().serializeChanges();
      encoder = this.#encoder ??= new SnapshotEncoder(this.#scope);
      if (changes.full) {
        encoder.reset(changes.snapshot, this.#pending, this.#lastSyncedAt, this.#confirmations);
      } else {
        encoder.apply(changes, this.#pending, this.#lastSyncedAt, this.#confirmations);
      }
      encoded = encoder.encode();
    }
    if (encoded === this.#written && this.#writing === 0) {
      if (this.#persistedMetaVersion < metaVersion) {
        this.#persistedMetaVersion = metaVersion;
      }
      return Promise.resolve();
    }
    this.#writing += 1;
    const write = this.#writeChain.then(() => {
      if (generation !== this.#generation) {
        this.#writing -= 1;
        return undefined;
      }
      return this.#locks === null
        ? this.#writeSnapshot(
            key,
            generation,
            encoded,
            metaVersion,
            projection?.budgetOverflow ?? null,
          )
        : this.#withLock('storage', () => this.#writeMerged(encoder, key, generation), key);
    });
    this.#writeChain = write;
    return write;
  }

  #projectBudgeted(
    cache: SerializedCache,
    documents: readonly StoredDocumentMeta[],
    queue: readonly StoredMutation[],
    lastSyncedAt: number | null,
    confirmations: readonly ConfirmedMutation[],
  ): BudgetProjection {
    const meta = documents.length === 0 ? undefined : { documents };
    const candidate: LocalSnapshot = {
      v: SNAPSHOT_VERSION,
      ...(this.#scope === undefined ? {} : { scope: this.#scope }),
      cache,
      queue,
      lastSyncedAt,
      ...(confirmations.length === 0 ? {} : { confirmed: confirmations }),
      ...(meta === undefined ? {} : { meta }),
    };
    if (this.#maxBytes !== undefined) {
      const fitted = fitSnapshotToBudget(candidate, this.#maxBytes, this.#now(), this.#maxAge);
      return {
        encoded: fitted.encoded,
        budgetOverflow: fitted.exceedsBudget
          ? { bytes: utf8ByteLength(fitted.encoded), maxBytes: this.#maxBytes }
          : null,
      };
    }
    const pruned = pruneExpiredCache(candidate.cache, candidate.meta, this.#now(), this.#maxAge);
    return {
      encoded: encodeSnapshot({
        v: SNAPSHOT_VERSION,
        ...(this.#scope === undefined ? {} : { scope: this.#scope }),
        cache: pruned.cache,
        queue,
        lastSyncedAt,
        ...(confirmations.length === 0 ? {} : { confirmed: confirmations }),
        ...(pruned.meta === undefined ? {} : { meta: pruned.meta }),
      }),
      budgetOverflow: null,
    };
  }

  /**
   * The coordinated write: read what the other tabs stored, merge their queue into this one, write.
   *
   * Runs under the storage lock, so no other tab writes between the read and the write, and the
   * payload is encoded here, after the merge, from the queue as it is now. A payload encoded when
   * `persist()` was called would be stale by the time a queued write runs: it would erase an entry
   * another tab queued meanwhile, or bring back one it confirmed.
   */
  async #writeMerged(
    encoder: SnapshotEncoder | null,
    key: string,
    generation: number,
  ): Promise<void> {
    let raw: string | null;
    try {
      raw = await this.#adapter.get(key);
    } catch {
      raw = null;
    }
    if (generation !== this.#generation) {
      this.#writing -= 1;
      return;
    }
    if (raw !== null && raw !== this.#written) {
      this.#adoptSnapshot(raw);
    }
    const metaVersion = this.#metaVersion;
    let payload: string;
    let budgetOverflow: BudgetOverflow | null = null;
    if (encoder === null || this.#usesBudgeting()) {
      const client = this.#requireClient();
      const serialized = client.serialize();
      void client.serializeChanges();
      const projected = this.#projectBudgeted(
        serialized,
        this.#currentDocuments(),
        this.#pending,
        this.#lastSyncedAt,
        this.#confirmations,
      );
      payload = projected.encoded;
      budgetOverflow = projected.budgetOverflow;
    } else {
      encoder.replaceQueue(this.#pending, this.#lastSyncedAt, this.#confirmations);
      payload = encoder.encode();
    }
    const queue = this.#pending.map((entry) => entry.id);
    await this.#writeSnapshot(key, generation, payload, metaVersion, budgetOverflow);
    if (this.#written === payload) {
      this.#stored = new Set(queue);
    }
  }

  /** Persists, and reports whether the adapter accepted the write. */
  async #persistDurably(): Promise<boolean> {
    if (this.#switching || !this.#loaded) {
      return false;
    }
    await this.persist();
    return this.#durable;
  }

  /** Tells the other tabs about the entries a successful write has just made durable. */
  #announce(): void {
    for (const id of this.#unannounced) {
      this.#unannounced.delete(id);
      const entry = this.#pending.find((queued) => queued.id === id);
      if (entry !== undefined) {
        this.#post({ type: 'queued', entry });
      }
    }
  }

  /** Runs `body` holding the named lock of this adapter key; without Web Locks it just runs it. */
  #withLock(
    kind: 'delivery' | 'storage',
    body: () => Promise<void>,
    key: string = this.#storageKey,
  ): Promise<void> {
    const locks = this.#locks;
    if (locks === null) {
      return body();
    }
    return locks.request(`${key}:${kind}`, body);
  }

  /** Merges the queue of a stored snapshot into this one; `true` when this queue changed. */
  #adoptSnapshot(raw: string): boolean {
    const decoded = decodeSnapshot(raw);
    if (!decoded.ok) {
      return false;
    }
    const stored = decoded.snapshot.confirmed ?? [];
    this.#confirmations = mergeConfirmed(stored, this.#confirmations);
    const compatibility = this.#classifySnapshotScope(decoded.snapshot);
    if (compatibility.kind === 'rotated-local') {
      this.#written = null;
    }
    const storedQueue =
      compatibility.kind === 'incompatible-cache'
        ? this.#parkStoredEntries(decoded.snapshot.queue, compatibility.error)
        : decoded.snapshot.queue;
    return this.#adoptQueue(
      storedQueue,
      new Map(stored.map((confirmation) => [confirmation.id, confirmation.data])),
    );
  }

  #parkStoredEntries(
    entries: readonly StoredMutation[],
    error: SnapshotScopeMismatchError,
  ): readonly StoredMutation[] {
    const message = `the stored cache was discarded due to an incompatible scope: ${describeError(error)}`;
    const at = this.#now();
    return entries.map((entry) =>
      entry.parked !== undefined
        ? entry
        : {
            ...entry,
            parked: {
              kind: 'storage',
              mutationId: entry.id,
              message,
              errors: null,
              status: null,
              at,
            },
            parkRevision: parkRevisionOf(entry) + 1,
          },
    );
  }

  /**
   * Merges another writer's queue into this one, and reports whether this queue changed.
   *
   * - A stored entry this store has not seen is adopted, with its optimistic layer, unless this
   *   session already saw it confirmed or discarded.
   * - An entry both hold keeps the larger attempt count and the `sent` mark of either.
   * - An entry this store holds and the snapshot lacks is kept when this store never saw it stored
   *   (it is newer than that snapshot), and dropped when it did: another tab settled it.
   *
   * The stored order comes first and this store's newer entries follow it, so the order every tab
   * delivers in is the order the shared snapshot records.
   *
   * A dropped entry whose confirmation the snapshot carries is confirmed here exactly as its own
   * delivery would have been: the server's payload is written into the base layer, so this tab shows
   * the confirmed value and a `mutate()` call waiting on the entry gets its data, whether the
   * snapshot or the other tab's `confirmed` message arrives first. A dropped entry whose answer the
   * log does not hold has the records of its local write marked stale ({@link #markStale}).
   */
  #adoptQueue(
    stored: readonly StoredMutation[],
    confirmed: ReadonlyMap<string, unknown> = new Map(),
  ): boolean {
    const next = mergeQueues(stored, this.#pending, this.#stored, this.#settledIds);
    this.#stored = new Set(stored.map((entry) => entry.id));
    const nextIds = new Set(next.map((entry) => entry.id));
    const removed = this.#pending.filter((entry) => !nextIds.has(entry.id));
    const reordered =
      next.length !== this.#pending.length ||
      next.some((entry, index) => entry.id !== this.#pending[index]?.id);
    const changed = reordered || next.some((entry, index) => entry !== this.#pending[index]);
    if (!changed) {
      return false;
    }
    for (const entry of removed) {
      this.#forget(entry.id);
    }
    this.#pending = next;
    this.#syncParkedFromQueue();
    this.#queueRevision += 1;
    const answered = removed.filter((entry) => confirmed.has(entry.id));
    const unanswered = removed.flatMap((entry) => {
      const layer = confirmed.has(entry.id) ? undefined : this.#layers.get(entry.id);
      return layer === undefined ? [] : recordsOf(layer);
    });
    if (reordered) {
      const write = (): void => {
        for (const entry of answered) {
          this.#writeConfirmed(entry, confirmed.get(entry.id) ?? null);
        }
      };
      if (!this.#rebuild(write)) {
        write();
      }
    }
    for (const entry of answered) {
      this.#settleConfirmed(entry, confirmed.get(entry.id) ?? null);
    }
    this.#markStale(unanswered);
    this.#emitChange();
    return true;
  }

  /**
   * Marks the records an entry's local write touched stale, when another tab settled the entry and
   * the stored log no longer holds its answer (it was discarded, or more confirmations landed since
   * than the log keeps). The local write is gone, the server's answer is unknown here, so the next
   * read of those records refetches instead of trusting the base layer.
   */
  #markStale(records: readonly RecordId[]): void {
    if (records.length === 0) {
      return;
    }
    const cache = this.#requireClient().cache;
    for (const recordId of records) {
      cache.stale.markRecordStale(recordId);
    }
    notifyRecords(cache, records);
    cache.flush();
  }

  /** Reads the stored snapshot and merges its queue, before a delivery pass. */
  async #adoptStored(): Promise<void> {
    let raw: string | null;
    try {
      raw = await this.#adapter.get(this.#storageKey);
    } catch {
      return;
    }
    if (raw !== null && raw !== this.#written) {
      this.#adoptSnapshot(raw);
    }
  }

  /** Drops what this store knew about an entry that was settled, here or in another tab. */
  #forget(id: string): void {
    this.#settledIds.add(id);
    this.#parked.delete(id);
    this.#sentHere.delete(id);
    if (this.#error?.mutationId === id) {
      this.#error = null;
    }
  }

  /** One adapter write, with the failure turned into a reported storage error. */
  async #writeSnapshot(
    key: string,
    generation: number,
    encoded: string,
    metaVersion: number,
    budgetOverflow: BudgetOverflow | null,
  ): Promise<void> {
    try {
      await this.#adapter.set(key, encoded);
      if (generation !== this.#generation) {
        return;
      }
      this.#written = encoded;
      this.#durable = true;
      this.#storageRetries = 0;
      if (this.#persistedMetaVersion < metaVersion) {
        this.#persistedMetaVersion = metaVersion;
      }
      if (budgetOverflow !== null) {
        this.#fail(
          'storage',
          null,
          `the persisted snapshot (${budgetOverflow.bytes} bytes) exceeds maxBytes (${budgetOverflow.maxBytes}) even with an empty cache; pending mutations were preserved`,
          null,
          null,
          true,
        );
        this.#writeError = this.#error;
      } else if (this.#writeError !== null) {
        if (this.#error === this.#writeError) {
          this.#error = null;
          this.#emitChange();
        }
        this.#writeError = null;
      }
      this.#announce();
    } catch (error) {
      if (generation !== this.#generation) {
        return;
      }
      this.#durable = false;
      this.#fail(
        'storage',
        null,
        `could not write the snapshot: ${describeError(error)}`,
        null,
        null,
        true,
      );
      this.#writeError = this.#error;
    } finally {
      this.#writing -= 1;
    }
  }

  /** `true` when the cache or the queue holds something the adapter has not been given. */
  #needsPersist(): boolean {
    const client = this.#client;
    if (client === undefined) {
      return false;
    }
    if (this.#metaVersion !== this.#persistedMetaVersion || client.hasSerializedChanges()) {
      return true;
    }
    return (
      this.#encoder === null ||
      this.#encoder.queueDiffers(this.#pending, this.#lastSyncedAt, this.#confirmations)
    );
  }

  /** Closes the open window without writing: a direct `persist()` writes everything it covered. */
  #cancelPersistWindow(): void {
    this.#cancelWindow?.();
    this.#cancelWindow = null;
  }

  mutate<TData = unknown>(
    artifact: Artifact<'mutation', TData>,
    options: LocalMutateOptions,
  ): Promise<LocalMutationOutcome<TData>> {
    return this.#enqueue(artifact, options);
  }

  discard(id: string): Promise<void> {
    return this.#drop(id);
  }

  retry(): Promise<void> {
    this.#cancelRetry?.();
    this.#cancelRetry = null;
    this.#parked.clear();
    let clearedParked = false;
    this.#pending = this.#pending.map((entry) => {
      if (entry.parked === undefined) {
        return entry;
      }
      clearedParked = true;
      const { parked: _parked, ...rest } = entry;
      return { ...rest, parkRevision: parkRevisionOf(entry) + 1 };
    });
    if (clearedParked) {
      this.#queueRevision += 1;
    }
    this.#liftCredentialsHold();
    if (
      this.#error !== null &&
      (this.#error.kind !== 'storage' || this.#error.mutationId !== null)
    ) {
      this.#error = null;
    }
    this.#emitChange();
    if (clearedParked) {
      return this.persist().then(() => this.flush());
    }
    return this.flush();
  }

  resume(): Promise<void> {
    this.#liftCredentialsHold();
    this.#emitChange();
    return this.flush();
  }

  /** Clears a credentials hold here and in the other tabs. */
  #liftCredentialsHold(): void {
    if (!this.#awaitingCredentials) {
      return;
    }
    this.#awaitingCredentials = false;
    if (this.#error?.kind === 'auth') {
      this.#error = null;
    }
    this.#post({ type: 'resumed' });
  }

  /**
   * One entry at a time, in order; a `parked` head, a credentials hold and an offline host all end
   * the pass. With Web Locks the pass holds the delivery lock of the adapter key, so one tab
   * delivers at a time, and it starts by merging the stored queue: an entry another tab confirmed
   * while this one waited for the lock is dropped instead of being sent again.
   */
  async flush(): Promise<void> {
    if (!this.#canFlush() || this.#flushQueued) {
      return;
    }
    if (this.#locks === null) {
      await this.#deliverPass();
      return;
    }
    const generation = this.#generation;
    this.#flushQueued = true;
    try {
      await this.#withLock('delivery', async () => {
        if (this.#generation !== generation) {
          return;
        }
        this.#flushQueued = false;
        await this.#adoptStored();
        if (this.#canFlush() && this.#generation === generation) {
          await this.#deliverPass();
        }
      });
    } finally {
      if (this.#generation === generation) {
        this.#flushQueued = false;
      }
    }
  }

  /** `true` when a delivery pass has something to do and nothing stops it. */
  #canFlush(): boolean {
    return (
      !this.#disposed &&
      !this.#syncing &&
      (!this.#awaitingCredentials || this.#probing) &&
      this.#isOnline() &&
      this.#pending.length > 0
    );
  }

  /** One delivery pass: the drain, then one persist when the queue moved. */
  async #deliverPass(): Promise<void> {
    this.#syncing = true;
    this.#emitChange();
    const revision = this.#queueRevision;
    const generation = this.#generation;
    try {
      await this.#drain(generation);
    } finally {
      if (this.#generation === generation) {
        this.#syncing = false;
        this.#emitChange();
      }
    }
    if (this.#queueRevision !== revision && this.#generation === generation) {
      await this.persist();
    }
  }

  /**
   * Delivers the head entry, then the next one.
   *
   * Written as a recursive step rather than a loop because the order is the contract: entry N+1 is
   * never sent before entry N is confirmed, so the sends cannot be batched or parallelised.
   */
  async #drain(generation: number): Promise<void> {
    const head = this.#pending[0];
    if (
      this.#disposed ||
      this.#generation !== generation ||
      head === undefined ||
      this.#parked.has(head.id)
    ) {
      return;
    }
    const replayOnly = head.sent === true && !this.#sentHere.has(head.id);
    const entry = replayOnly ? head : await this.#markSent(head);
    if (this.#disposed || this.#generation !== generation) {
      return;
    }
    if (entry === null) {
      this.#retryStorage();
      return;
    }
    if (this.#pending[0]?.id !== entry.id) {
      await this.#drain(generation);
      return;
    }
    const delivery = await this.#deliver(entry, replayOnly);
    if (delivery.kind === 'aborted' || this.#disposed || this.#generation !== generation) {
      return;
    }
    if (delivery.kind !== 'credentials' && this.#awaitingCredentials) {
      this.#liftCredentialsHold();
      this.#emitChange();
    }
    if (delivery.kind === 'confirmed') {
      this.#confirm(entry, delivery.data ?? null, delivery.errors ?? null, true);
      await this.#drain(generation);
      return;
    }
    if (delivery.kind === 'unsent') {
      this.#sentHere.add(entry.id);
      await this.#drain(generation);
      return;
    }
    this.#cancelRetry?.();
    this.#cancelRetry = null;
    const error = delivery.error;
    if (error === undefined) {
      return;
    }
    if (delivery.kind === 'parked') {
      this.#park(entry, error, true);
    } else if (delivery.kind === 'credentials') {
      this.#awaitingCredentials = true;
      this.#fail(error.kind, entry.id, error.message, error.errors, error.status, true);
      this.#post({ type: 'credentials', error });
    } else {
      this.#backoff(entry, error);
    }
  }

  /**
   * Marks an entry `sent` and writes the mark before the entry leaves the client.
   *
   * The write is the journal a recovery reads: an entry found `sent` after a crash, a reload or in
   * another tab may have committed on the server, so it is asked for its receipt before it is sent
   * again. An entry already marked is not written twice, unless the last write failed.
   *
   * When the adapter refuses the write the entry is sent anyway: its idempotency key keeps the server
   * from running it twice, and only crash recovery is lost until a write succeeds
   * (`status.durable` is `false`, the `storage` error stays, and the write is retried on the
   * backoff). `null` only when the entry left the queue while the write was pending.
   */
  async #markSent(entry: StoredMutation): Promise<StoredMutation | null> {
    const index = this.#pending.findIndex((queued) => queued.id === entry.id);
    if (index < 0) {
      return entry;
    }
    const marked: StoredMutation = entry.sent === true ? entry : { ...entry, sent: true };
    this.#sentHere.add(entry.id);
    if (marked !== entry) {
      this.#pending[index] = marked;
      this.#queueRevision += 1;
    }
    if ((marked !== entry || !this.#durable) && !(await this.#persistDurably())) {
      this.#retryStorage();
    }
    return marked;
  }

  get user(): string | null | undefined {
    return this.#user;
  }

  /**
   * Switches the store to another user, or to nobody (`null`), without a reload.
   *
   * The previous user's snapshot and queue are written and left on disk untouched; delivery stops
   * (an in-flight attempt is aborted, and its entry is recovered with `replayOnly` when that user
   * signs back in); every local write and every record leaves memory, so nothing of theirs can
   * paint for the next user; and the next user's snapshot is restored, which replays their pending
   * writes. The locks and the channel follow the new namespace.
   */
  setUser(user: string | null): Promise<void> {
    const client = this.#requireClient();
    if (this.#disposed || user === this.#user) {
      return this.#task(async () => undefined);
    }
    const outgoing =
      !this.#switching && (this.#loaded || this.#pending.length > 0)
        ? this.#captureOutgoing()
        : null;
    this.#switching = true;
    this.#generation += 1;
    const generation = this.#generation;
    this.#cancelRetry?.();
    this.#cancelRetry = null;
    this.#cancelReload?.();
    this.#cancelReload = null;
    this.#cancelWriteRetry?.();
    this.#cancelWriteRetry = null;
    this.#cancelPersistWindow();
    this.#session.abort();
    this.#session = new AbortController();
    this.#pending = [];
    this.#queueRevision += 1;
    this.#rebuild();
    this.#forgetSession();
    this.#channel?.close();
    this.#user = user;
    this.#storageKey = namespaceOf(this.#key, user);
    this.#loaded = false;
    this.#channel = this.#connectChannel();
    if (outgoing !== null) {
      this.#writeChain = this.#writeChain.then(() => this.#writeOutgoing(outgoing));
    }
    client.cache.clearData();
    this.#emitChange();
    return this.#loadNext(generation);
  }

  /** The switch's second half: the next user's snapshot once the outgoing write is done, then a flush. */
  async #loadNext(generation: number): Promise<void> {
    const targetKey = this.#storageKey;
    const loaded = await this.#task(async () => {
      await this.#writeChain;
      if (generation !== this.#generation) {
        return false;
      }
      let result: { readonly shouldFlush: boolean; readonly needsPersist: boolean } = {
        shouldFlush: false,
        needsPersist: false,
      };
      try {
        result = await this.#load();
      } finally {
        if (generation === this.#generation) {
          this.#switching = false;
        }
      }
      if (
        generation === this.#generation &&
        targetKey === this.#storageKey &&
        result.needsPersist
      ) {
        await this.persist();
      }
      return result.shouldFlush;
    });
    if (loaded && generation === this.#generation && this.#isOnline()) {
      await this.flush();
    }
  }

  /**
   * The outgoing session's final snapshot, encoded now from the state the switch is about to reset:
   * the cache changes not yet written, the queue (including a write `mutate()` has just queued), the
   * drain time and the confirmations, with the bookkeeping the merge needs.
   */
  #captureOutgoing(): OutgoingSnapshot | null {
    const client = this.#client;
    if (client === undefined) {
      return null;
    }
    if (this.#usesBudgeting()) {
      const cache = client.serialize();
      void client.serializeChanges();
      const documents = this.#currentDocuments();
      const projected = this.#projectBudgeted(
        cache,
        documents,
        this.#pending,
        this.#lastSyncedAt,
        this.#confirmations,
      );
      return {
        mode: 'budgeted',
        key: this.#storageKey,
        loaded: this.#loaded,
        cache,
        documents,
        encoded: projected.encoded,
        budgetOverflow: projected.budgetOverflow,
        written: this.#written,
        pending: [...this.#pending],
        lastSyncedAt: this.#lastSyncedAt,
        confirmations: [...this.#confirmations],
        stored: new Set(this.#stored),
        settled: new Set(this.#settledIds),
      };
    }
    const encoder = this.#encoder ?? new SnapshotEncoder(this.#scope);
    const changes = client.serializeChanges();
    if (changes.full) {
      encoder.reset(changes.snapshot, this.#pending, this.#lastSyncedAt, this.#confirmations);
    } else {
      encoder.apply(changes, this.#pending, this.#lastSyncedAt, this.#confirmations);
    }
    return {
      mode: 'incremental',
      key: this.#storageKey,
      loaded: this.#loaded,
      encoder,
      encoded: encoder.encode(),
      written: this.#written,
      pending: [...this.#pending],
      lastSyncedAt: this.#lastSyncedAt,
      confirmations: [...this.#confirmations],
      stored: new Set(this.#stored),
      settled: new Set(this.#settledIds),
    };
  }

  /**
   * Writes the outgoing session's final snapshot to its own key. With Web Locks it merges what the
   * other tabs stored there first, exactly as a coordinated write of that session would have.
   */
  async #writeOutgoing(outgoing: OutgoingSnapshot): Promise<void> {
    const write = async (): Promise<void> => {
      let payload = outgoing.encoded;
      let budgetOverflow = outgoing.mode === 'budgeted' ? outgoing.budgetOverflow : null;
      if (!outgoing.loaded) {
        let raw: string | null;
        try {
          raw = await this.#adapter.get(outgoing.key);
        } catch (error) {
          this.#fail(
            'storage',
            null,
            `${outgoing.pending.length} write(s) queued for the previous user could not be saved, because their snapshot could not be read: ${describeError(error)}`,
            null,
            null,
            false,
          );
          return;
        }
        const decoded = raw === null || raw === '' ? null : decodeSnapshot(raw);
        if (decoded !== null && decoded.ok) {
          const mergedQueue = mergeQueues(
            decoded.snapshot.queue,
            outgoing.pending,
            new Set(),
            outgoing.settled,
          );
          if (outgoing.mode === 'budgeted') {
            const projected = this.#projectBudgeted(
              decoded.snapshot.cache,
              decoded.snapshot.meta?.documents ?? [],
              mergedQueue,
              decoded.snapshot.lastSyncedAt,
              decoded.snapshot.confirmed ?? [],
            );
            payload = projected.encoded;
            budgetOverflow = projected.budgetOverflow;
          } else {
            payload = encodeSnapshot({
              ...decoded.snapshot,
              queue: mergedQueue,
            });
          }
        }
      } else if (this.#locks !== null) {
        let raw: string | null = null;
        try {
          raw = await this.#adapter.get(outgoing.key);
        } catch {
          raw = null;
        }
        const decoded = raw === null || raw === outgoing.written ? null : decodeSnapshot(raw);
        if (decoded !== null && decoded.ok) {
          const mergedQueue = mergeQueues(
            decoded.snapshot.queue,
            outgoing.pending,
            outgoing.stored,
            outgoing.settled,
          );
          const mergedConfirmed = mergeConfirmed(
            decoded.snapshot.confirmed ?? [],
            outgoing.confirmations,
          );
          if (outgoing.mode === 'budgeted') {
            const projected = this.#projectBudgeted(
              outgoing.cache,
              outgoing.documents,
              mergedQueue,
              outgoing.lastSyncedAt,
              mergedConfirmed,
            );
            payload = projected.encoded;
            budgetOverflow = projected.budgetOverflow;
          } else {
            outgoing.encoder.replaceQueue(mergedQueue, outgoing.lastSyncedAt, mergedConfirmed);
            payload = outgoing.encoder.encode();
          }
        }
      }
      if (payload === outgoing.written) {
        return;
      }
      try {
        await this.#adapter.set(outgoing.key, payload);
        if (budgetOverflow !== null) {
          this.#fail(
            'storage',
            null,
            `the previous user's snapshot (${budgetOverflow.bytes} bytes) exceeds maxBytes (${budgetOverflow.maxBytes}) even with an empty cache; pending mutations were preserved`,
            null,
            null,
            false,
          );
        }
      } catch (error) {
        this.#fail(
          'storage',
          null,
          `could not write the previous user's snapshot: ${describeError(error)}`,
          null,
          null,
          false,
        );
      }
    };
    await this.#withLock('storage', write, outgoing.key);
  }

  /** `false` for an entry stamped for another user than the current one, which is never adopted. */
  #ownedByUser(entry: StoredMutation): boolean {
    return entry.user === undefined || this.#user === undefined || entry.user === this.#user;
  }

  /** Forgets everything the store held about the previous user's session. */
  #forgetSession(): void {
    this.#layers.clear();
    this.#parked.clear();
    this.#settled.clear();
    this.#awaiting.clear();
    this.#sentHere.clear();
    this.#settledIds.clear();
    this.#stored = new Set();
    this.#confirmations = [];
    this.#unannounced.clear();
    this.#syncing = false;
    this.#flushQueued = false;
    this.#awaitingCredentials = false;
    this.#lastSyncedAt = null;
    this.#error = null;
    this.#writeError = null;
    this.#readError = null;
    this.#storageRetries = 0;
    this.#durable = true;
    this.#encoder = null;
    this.#written = null;
    this.#documents.clear();
    this.#metaVersion = 0;
    this.#persistedMetaVersion = 0;
  }

  /** Opens the channel of the current namespace, when the tabs coordinate. */
  #connectChannel(): LocalChannel | null {
    const open = this.#openChannel;
    if (this.#locks === null || open === null) {
      return null;
    }
    const channel = open(this.#storageKey);
    channel.addEventListener('message', (event) => {
      if (channel === this.#channel) {
        this.#receive(event.data);
      }
    });
    return channel;
  }

  subscribe(listener: (event: LocalEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#cancelRetry?.();
    this.#cancelRetry = null;
    this.#cancelReload?.();
    this.#cancelReload = null;
    this.#cancelWriteRetry?.();
    this.#cancelWriteRetry = null;
    this.#cancelPersistWindow();
    this.#encoder = null;
    this.#written = null;
    this.#session.abort();
    this.#detachEvents();
    this.#channel?.close();
    this.#listeners.clear();
  }

  /** Writes the mutation locally, queues it durably, and delivers it when it is the queue's turn. */
  async #enqueue<TData>(
    artifact: Artifact<'mutation', TData>,
    options: LocalMutateOptions,
  ): Promise<LocalMutationOutcome<TData>> {
    const client = this.#requireClient();
    if (this.#disposed) {
      throw new Error('LocalFirst.mutate() was called on a disposed store.');
    }
    const user = this.#user;
    while (this.#taskCount > 0) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- a restore or a switch queued meanwhile is waited for too
      await this.#tasks;
    }
    if (this.#user !== user) {
      throw new Error(
        `LocalFirst.mutate() was called for ${user ?? 'nobody'}, and the user changed to ${this.#user ?? 'nobody'} before the write could be queued; it was not queued.`,
      );
    }
    if (this.#disposed) {
      throw new Error('LocalFirst.mutate() was called on a disposed store.');
    }
    if (user === null) {
      throw new Error(
        'LocalFirst.mutate() was called while no user is signed in: a write queued now could only ever be delivered under the next user. Call setUser(id) first.',
      );
    }
    const generation = this.#generation;
    const entry: StoredMutation = {
      id: `${this.#now()}-${this.#sequence}-${artifact.name}-${randomToken()}`,
      artifact,
      variables: options.variables,
      ...(options.optimistic === undefined ? {} : { optimistic: options.optimistic }),
      createdAt: this.#now(),
      attempts: 0,
      ...(user === undefined ? {} : { user }),
    };
    if (this.#maxBytes !== undefined) {
      const serialized = client.serialize();
      const needed = minQueueSnapshotBytes({
        ...(this.#scope === undefined ? {} : { scope: this.#scope }),
        compiler: serialized.compiler,
        ...(serialized.scope === undefined ? {} : { cacheScope: serialized.scope }),
        fetchedAt: serialized.fetchedAt,
        queue: [...this.#pending, entry],
        lastSyncedAt: this.#lastSyncedAt,
        ...(this.#confirmations.length === 0 ? {} : { confirmed: this.#confirmations }),
      });
      if (needed > this.#maxBytes) {
        const message = `LocalFirst.mutate() cannot fit within maxBytes (${needed} > ${this.#maxBytes}); mutation was not queued or applied optimistically.`;
        this.#fail('storage', null, message, null, null, false);
        throw new Error(message);
      }
    }
    this.#sequence += 1;
    this.#pending.push(entry);
    this.#queueRevision += 1;
    if (entry.optimistic !== undefined) {
      const layer = client.cache.createLayer(true);
      if ((import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV) {
        markLocalLayer(layer, entry);
      }
      this.#layers.set(entry.id, layer);
      this.#writeEntry(entry, layer);
      client.cache.flush();
    }
    this.#awaiting.add(entry.id);
    this.#unannounced.add(entry.id);
    this.#emit({ type: 'queued', payload: entry });
    this.#emitChange();
    if (!(await this.#persistDurably())) {
      this.#retryStorage();
    }
    if (this.#isOnline()) {
      await this.flush();
    }
    if (this.#generation !== generation) {
      this.#awaiting.delete(entry.id);
      return { status: 'queued', id: entry.id };
    }
    return this.#outcomeOf<TData>(entry);
  }

  /** What happened to one entry: parked, still queued, or confirmed during this call. */
  #outcomeOf<TData>(entry: StoredMutation): LocalMutationOutcome<TData> {
    this.#awaiting.delete(entry.id);
    const error = this.#parked.has(entry.id) ? this.#error : null;
    if (error !== null) {
      return { status: 'parked', id: entry.id, error };
    }
    if (this.#pending.some((queued) => queued.id === entry.id)) {
      return { status: 'queued', id: entry.id };
    }
    const data = this.#settled.get(entry.id) ?? null;
    this.#settled.delete(entry.id);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the payload's type is the caller's phantom carrier, never checked here
    return { status: 'confirmed', id: entry.id, data: data as TData };
  }

  /** Drops an entry and undoes its local write; an unknown id is a no-op. */
  async #drop(id: string): Promise<void> {
    if (!this.#remove(id)) {
      return;
    }
    await this.persist();
    this.#post({ type: 'discarded', id });
    if (this.#isOnline()) {
      await this.flush();
    }
  }

  /** Removes an entry and its local write; `false` when the queue does not hold it. */
  #remove(id: string): boolean {
    const index = this.#pending.findIndex((entry) => entry.id === id);
    if (index < 0) {
      return false;
    }
    this.#pending.splice(index, 1);
    this.#queueRevision += 1;
    this.#forget(id);
    this.#rebuild();
    this.#emitChange();
    return true;
  }

  /**
   * Sends one entry and classifies the answer.
   *
   * The error codes come first: an `UNAUTHENTICATED` error holds the queue and a `FORBIDDEN` one
   * parks the entry **even when the response carries data**. A refused mutation field is usually
   * nullable, so a refusal arrives as `{ data: { field: null }, errors: [...] }`, and confirming that
   * would drop a write that never ran. For a document with several root fields where one was refused
   * and another ran, the entry is still not confirmed: the server keeps no receipt for such a result,
   * so the resend after signing in runs the whole operation again.
   *
   * The entry's id travels as `extensions.idempotencyKey` on every attempt, and `replayOnly` asks
   * the server for the receipt alone: a 404 then means the mutation never committed.
   */
  async #deliver(entry: StoredMutation, replayOnly: boolean): Promise<Delivery> {
    if (!LOCAL_DEV) {
      return this.#deliverOnce(entry, replayOnly);
    }
    const client = this.#requireClient();
    const correlationId = allocateCorrelationId(client);
    const startedAt = Date.now();
    const delivery = await this.#deliverOnce(entry, replayOnly);
    const endedAt = Date.now();
    const cause: RequestCause = { reason: 'offline-replay', detail: entry.id };
    let outcome: RequestOutcomeKind;
    let errors: readonly string[];
    if (delivery.kind === 'aborted') {
      outcome = 'aborted';
      errors = [];
    } else if (delivery.kind === 'confirmed') {
      errors = delivery.errors?.map((err) => err.message) ?? [];
      outcome = errors.length > 0 ? 'failed' : 'network';
    } else if (delivery.kind === 'unsent') {
      outcome = 'failed';
      errors = ['404 unsent'];
    } else {
      outcome = 'failed';
      errors = delivery.error === undefined ? [] : [delivery.error.message];
    }
    emitRequestTrace(client, {
      correlationId,
      operationName: entry.artifact.name,
      kind: entry.artifact.kind,
      hash: entry.artifact.hash,
      policy: 'NetworkOnly',
      cause,
      causes: [cause],
      outcome,
      startedAt,
      endedAt,
      durationMs: Math.max(0, endedAt - startedAt),
      errors,
    });
    return delivery;
  }

  async #deliverOnce(entry: StoredMutation, replayOnly: boolean): Promise<Delivery> {
    const client = this.#requireClient();
    const persisted = client.config.persistedQueries;
    const request: TransportRequest = {
      query: entry.artifact.raw,
      operationName: entry.artifact.name,
      hash: entry.artifact.hash,
      variables: wireVariables(entry),
      artifact: entry.artifact,
      extensions: {
        [IDEMPOTENCY_KEY_EXTENSION]: entry.id,
        ...(replayOnly ? { [REPLAY_ONLY_EXTENSION]: true } : {}),
        ...(entry.user === undefined ? {} : { [QUEUED_FOR_EXTENSION]: entry.user }),
      },
      ...(persisted === undefined
        ? {}
        : {
            persistedQuery: {
              mode: 'apq' as const,
              hash: entry.artifact.hash,
              sendDocument: false,
              retryOnNotFound: persisted.retryOnNotFound,
            },
          }),
    };
    const signal = this.#session.signal;
    let response: TransportResponse;
    try {
      response = await client.config.fetch(request, signal);
      const spec = request.persistedQuery;
      if (
        spec !== undefined &&
        !spec.sendDocument &&
        spec.retryOnNotFound &&
        isPersistedQueryMiss(response)
      ) {
        response = await client.config.fetch(
          { ...request, persistedQuery: { ...spec, sendDocument: true } },
          signal,
        );
      }
    } catch (error) {
      if (isAbortError(error, signal)) {
        return { kind: 'aborted' };
      }
      const status = statusOf(error);
      if (replayOnly && status === 404) {
        return { kind: 'unsent' };
      }
      const codes = errorCodesOf(error);
      if (status === 401 || codes.has(UNAUTHENTICATED)) {
        return {
          kind: 'credentials',
          error: this.#failure('auth', entry, describeError(error), null, status),
        };
      }
      if (status === 403 || codes.has(FORBIDDEN)) {
        return {
          kind: 'parked',
          error: this.#failure('forbidden', entry, describeError(error), null, status),
        };
      }
      if (queuedForAnotherUser(error)) {
        return {
          kind: 'parked',
          error: this.#failure(
            'user',
            entry,
            `the server refused to run this write for another user than ${entry.user ?? 'the one it was queued for'}`,
            null,
            status,
          ),
        };
      }
      const failure = this.#failure('transport', entry, describeError(error), null, status);
      if (error instanceof GraphQLHttpError || permanent(error)) {
        return { kind: 'parked', error: failure };
      }
      return { kind: 'retry', error: failure };
    }

    const errors = response.errors ?? null;
    const codes = codesOf(errors ?? []);
    const message = errors?.[0]?.message ?? 'the mutation failed';
    if (codes.has(UNAUTHENTICATED)) {
      return { kind: 'credentials', error: this.#failure('auth', entry, message, errors, null) };
    }
    if (codes.has(FORBIDDEN)) {
      return { kind: 'parked', error: this.#failure('forbidden', entry, message, errors, null) };
    }
    if (response.data !== undefined && response.data !== null) {
      return { kind: 'confirmed', data: response.data, errors };
    }
    if (errors !== null && errors.length > 0) {
      return { kind: 'parked', error: this.#failure('graphql', entry, message, errors, null) };
    }
    return {
      kind: 'parked',
      error: this.#failure(
        'graphql',
        entry,
        'the response carried neither data nor errors, so the mutation cannot be confirmed',
        null,
        null,
      ),
    };
  }

  /** Applies a confirmed payload to the base layer, drops the entry, and rebuilds the queue's layers. */
  #confirm(
    entry: StoredMutation,
    data: unknown,
    errors: readonly GraphQLResponseError[] | null,
    delivered: boolean,
  ): void {
    const client = this.#requireClient();
    if (this.#awaiting.has(entry.id)) {
      this.#settled.set(entry.id, data);
    }
    this.#pending = this.#pending.filter((queued) => queued.id !== entry.id);
    this.#queueRevision += 1;
    this.#forget(entry.id);
    if (delivered) {
      this.#post({ type: 'confirmed', id: entry.id, data });
    }
    if (delivered && this.#locks !== null) {
      this.#confirmations = mergeConfirmed(this.#confirmations, [
        { id: entry.id, data, at: this.#now() },
      ]);
    }
    const applied = this.#rebuild(() => {
      this.#writeConfirmed(entry, data);
    });
    if (!applied && data !== null) {
      writeDocument(client.cache, entry.artifact, data, wireVariables(entry));
    }
    this.#emit({ type: 'confirmed', payload: { mutation: entry, data } });
    if (errors !== null && errors.length > 0) {
      this.#fail(
        'graphql',
        entry.id,
        errors[0]?.message ?? 'the mutation reported errors',
        errors,
        null,
        false,
      );
    }
    if (this.#pending.length === 0) {
      this.#error = null;
      this.#lastSyncedAt = this.#now();
      this.#emit({ type: 'synced', payload: { lastSyncedAt: this.#lastSyncedAt } });
      this.#emitChange();
    }
  }

  /** Writes a confirmed payload and its list operations into the base layer. */
  #writeConfirmed(entry: StoredMutation, data: unknown): void {
    if (data === null) {
      return;
    }
    const client = this.#requireClient();
    const variables = wireVariables(entry);
    writeDocument(client.cache, entry.artifact, data, variables);
    applyOperations(
      client.cache,
      entry.artifact,
      data,
      variables,
      client.cache.storage.baseLayer(),
    );
  }

  /**
   * The bookkeeping of an entry another tab confirmed, once its payload is in the base layer: the
   * waiting `mutate()` call gets the data, the `confirmed` event fires, and an empty queue is synced.
   */
  #settleConfirmed(entry: StoredMutation, data: unknown): void {
    if (this.#awaiting.has(entry.id)) {
      this.#settled.set(entry.id, data);
    }
    this.#emit({ type: 'confirmed', payload: { mutation: entry, data } });
    if (this.#pending.length === 0) {
      this.#error = null;
      this.#lastSyncedAt = this.#now();
      this.#emit({ type: 'synced', payload: { lastSyncedAt: this.#lastSyncedAt } });
    }
  }

  /** Parks an entry: it stays queued and no later pass re-sends it until `retry()`/`discard()`. */
  #park(entry: StoredMutation, error: LocalError, delivered: boolean): void {
    this.#parked.add(entry.id);
    const index = this.#pending.findIndex((queued) => queued.id === entry.id);
    if (index >= 0) {
      const current = this.#pending[index];
      if (current !== undefined) {
        this.#pending[index] = {
          ...current,
          parked: error,
          parkRevision: parkRevisionOf(current) + 1,
        };
        this.#queueRevision += 1;
      }
    }
    this.#fail(error.kind, entry.id, error.message, error.errors, error.status, true);
    this.#emit({ type: 'parked', payload: { mutation: entry, error } });
    if (delivered) {
      this.#post({ type: 'parked', id: entry.id, error });
    }
  }

  /**
   * Schedules the write again after the adapter refused it, on the transport's backoff.
   *
   * The queue keeps delivering meanwhile (the idempotency keys keep the server from running an
   * entry twice); what the write restores is crash recovery, so `status.durable` stays `false` and
   * the `storage` error stays until it succeeds. The delay grows with each refusal and resets with
   * the first write that succeeds. Its own timer, so a transport retry never cancels it.
   */
  #retryStorage(): void {
    if (this.#disposed || this.#cancelWriteRetry !== null) {
      return;
    }
    this.#storageRetries += 1;
    const delay = Math.min(
      this.#retry.max,
      this.#retry.initial * this.#retry.factor ** (this.#storageRetries - 1),
    );
    this.#cancelWriteRetry = this.#schedule(() => {
      this.#cancelWriteRetry = null;
      void this.#retryWrite();
    }, delay);
  }

  /** The scheduled write: another refusal schedules the next one, a success flushes. */
  async #retryWrite(): Promise<void> {
    if (this.#disposed || this.#switching || !this.#loaded) {
      return;
    }
    if (!(await this.#persistDurably())) {
      this.#retryStorage();
      return;
    }
    if (this.#isOnline()) {
      await this.flush();
    }
  }

  /** A retryable transport failure: bump the attempt count and schedule the next pass. */
  #backoff(entry: StoredMutation, error: LocalError): void {
    const attempts = entry.attempts + 1;
    const index = this.#pending.findIndex((queued) => queued.id === entry.id);
    if (index >= 0) {
      this.#pending[index] = { ...entry, attempts };
      this.#queueRevision += 1;
    }
    if (attempts >= this.#maxAttempts) {
      this.#park(
        entry,
        { ...error, message: `${error.message} (gave up after ${attempts} attempts)` },
        true,
      );
      void this.persist();
      return;
    }
    this.#fail('transport', entry.id, error.message, error.errors, error.status, true);
    const delay = Math.min(
      this.#retry.max,
      this.#retry.initial * this.#retry.factor ** (attempts - 1),
    );
    this.#cancelRetry = this.#schedule(() => {
      this.#cancelRetry = null;
      void this.flush();
    }, delay);
    void this.persist();
  }

  /**
   * Re-derives the layer stack from the queue.
   *
   * The storage resolves layers in LIFO order and refuses to drop anything but the topmost layer, so
   * the stack is rebuilt from the top. When another optimistic layer sits above the store's (a plain
   * `client.mutate()` with an `optimistic` payload still in flight), the rebuild is refused and
   * reported as a `stack` error rather than corrupting the stack.
   *
   * `write` runs between the two halves: every layer is gone and no queued layer exists yet, so it is
   * the one moment at which a **confirmed** payload can be written to the base layer and have its
   * list operations computed against the confirmed membership instead of against the optimistic
   * guess they replace. It reports whether it ran; a refused rebuild skips it.
   */
  #rebuild(write?: () => void): boolean {
    const client = this.#requireClient();
    const dropped: RecordId[] = [];
    for (const [id, layer] of [...this.#layers].toReversed()) {
      this.#layers.delete(id);
      if (!client.cache.storage.layers.includes(layer)) {
        continue;
      }
      dropped.push(...recordsOf(layer));
      try {
        dropLayer(client.cache, layer);
      } catch (error) {
        this.#fail(
          'stack',
          this.#pending[0]?.id ?? null,
          `a local write could not be replaced because another optimistic layer is open: ${describeError(error)}`,
          null,
          null,
          false,
        );
        return false;
      }
    }
    write?.();
    for (const entry of this.#pending) {
      if (entry.optimistic === undefined || entry.parked?.kind === 'storage') {
        continue;
      }
      const layer = client.cache.createLayer(true);
      if ((import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV) {
        markLocalLayer(layer, entry);
      }
      this.#layers.set(entry.id, layer);
      this.#writeEntry(entry, layer);
    }
    notifyRecords(client.cache, dropped);
    client.cache.flush();
    return true;
  }

  /** Writes one entry's optimistic payload and its `@list` operations into a layer. */
  #writeEntry(entry: StoredMutation, layer: CacheLayer): void {
    const optimistic = entry.optimistic;
    if (optimistic === undefined) {
      return;
    }
    const client = this.#requireClient();
    const variables = wireVariables(entry);
    writeDocument(client.cache, entry.artifact, optimistic, variables, { layer });
    applyOperations(client.cache, entry.artifact, optimistic, variables, layer);
  }

  #buildStatus(): LocalStatus {
    return {
      online: this.#isOnline(),
      pending: this.#pending.length,
      syncing: this.#syncing,
      lastSyncedAt: this.#lastSyncedAt,
      error: this.#error,
      awaitingCredentials: this.#awaitingCredentials,
      coordinated: this.#locks !== null,
      durable: this.#durable && this.#readError === null,
      user: this.#user,
      unscopedPending: this.#unscopedPending,
    };
  }

  #emitChange(): void {
    const next = this.#buildStatus();
    if (
      next.online === this.#status.online &&
      next.pending === this.#status.pending &&
      next.syncing === this.#status.syncing &&
      next.lastSyncedAt === this.#status.lastSyncedAt &&
      next.error === this.#status.error &&
      next.awaitingCredentials === this.#status.awaitingCredentials &&
      next.user === this.#status.user &&
      next.unscopedPending === this.#status.unscopedPending &&
      next.durable === this.#status.durable
    ) {
      return;
    }
    this.#status = next;
    this.#emit({ type: 'change', payload: next });
  }

  #failure(
    kind: LocalErrorKind,
    entry: StoredMutation,
    message: string,
    errors: readonly GraphQLResponseError[] | null,
    status: number | null,
  ): LocalError {
    return { kind, mutationId: entry.id, message, errors, status, at: this.#now() };
  }

  /** Publishes a failure. `stopped` is `true` only for the failure that stopped the queue. */
  #fail(
    kind: LocalErrorKind,
    mutationId: string | null,
    message: string,
    errors: readonly GraphQLResponseError[] | null,
    status: number | null,
    stopped: boolean,
  ): void {
    const error: LocalError = { kind, mutationId, message, errors, status, at: this.#now() };
    if (stopped) {
      this.#error = error;
    }
    this.#emit({ type: 'error', payload: error });
    if (stopped) {
      this.#emitChange();
    }
  }

  /**
   * Publishes one event to every subscriber.
   *
   * A subscriber that throws must never stop the queue or the other subscribers, so each call is
   * isolated. The failure lands on the status instead of being emitted: emitting from inside this
   * loop would re-enter the subscriber that just threw.
   */
  #emit(event: LocalEvent): void {
    let failures = 0;
    const listeners = Array.from(this.#listeners);
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        failures += 1;
      }
    }
    if (failures > 0) {
      this.#error = {
        kind: 'storage',
        mutationId: null,
        message: `${failures} local-first listener${failures === 1 ? '' : 's'} threw while handling "${event.type}"`,
        errors: null,
        status: null,
        at: this.#now(),
      };
    }
  }

  /** Tells the other tabs about a queue change; a no-op without a channel. */
  #post(message: TabMessage): void {
    if (this.#disposed) {
      return;
    }
    try {
      this.#channel?.postMessage(message);
    } catch (error) {
      this.#fail(
        'storage',
        null,
        `could not tell the other tabs: ${describeError(error)}`,
        null,
        null,
        false,
      );
    }
  }

  /**
   * Applies another tab's queue change, so this tab's status and optimistic layers stay in step
   * without re-reading the snapshot. Nothing is persisted or re-posted: the sender already did both.
   */
  #receive(value: unknown): void {
    const message = readTabMessage(value);
    if (this.#disposed || this.#client === undefined || message === null) {
      return;
    }
    if (message.type === 'queued') {
      this.#adoptEntry(message.entry);
      return;
    }
    if (message.type === 'credentials') {
      this.#awaitingCredentials = true;
      const { error } = message;
      this.#fail(error.kind, error.mutationId, error.message, error.errors, error.status, true);
      return;
    }
    if (message.type === 'resumed') {
      this.#awaitingCredentials = false;
      if (this.#error?.kind === 'auth') {
        this.#error = null;
      }
      this.#emitChange();
      return;
    }
    const entry = this.#pending.find((queued) => queued.id === message.id);
    if (entry === undefined) {
      this.#settledIds.add(message.id);
      return;
    }
    if (message.type === 'confirmed') {
      this.#confirm(entry, message.data, null, false);
    } else if (message.type === 'discarded') {
      this.#remove(entry.id);
    } else {
      this.#park(entry, message.error, false);
    }
  }

  /** Adopts an entry another tab queued: it joins the queue and its local write becomes visible. */
  #adoptEntry(entry: StoredMutation): void {
    if (
      this.#settledIds.has(entry.id) ||
      !this.#ownedByUser(entry) ||
      this.#pending.some((queued) => queued.id === entry.id)
    ) {
      return;
    }
    this.#pending.push(entry);
    this.#stored.add(entry.id);
    this.#queueRevision += 1;
    this.#rebuild();
    this.#emit({ type: 'queued', payload: entry });
    this.#emitChange();
  }

  /** The connectivity the store acts on: an event overrides the source, which is re-read live. */
  #isOnline(): boolean {
    return this.#forcedOnline ?? this.#online();
  }

  #requireClient(): Client {
    const client = this.#client;
    if (client === undefined) {
      throw new Error(
        'This local-first store has no client yet: pass { client } to createLocalFirst(), or call connect(client) after createFlamme() built one.',
      );
    }
    return client;
  }

  #onOnline = (): void => {
    this.#forcedOnline = true;
    this.#cancelRetry?.();
    this.#cancelRetry = null;
    this.#emitChange();
    if (this.#awaitingCredentials) {
      void this.#probe();
      return;
    }
    void this.flush();
  };

  #onFocus = (): void => {
    void this.#probe();
  };

  #onOffline = (): void => {
    this.#forcedOnline = false;
    this.#emitChange();
  };

  #onPersist = (): void => {
    if (this.#client !== undefined) {
      void this.persist();
    }
  };

  #onVisibility = (): void => {
    if (this.#client === undefined) {
      return;
    }
    if (globalThis.document?.visibilityState === 'hidden') {
      void this.persist();
      return;
    }
    void this.#probe();
  };

  /** `online`/`offline` drive the status; `pagehide`/`freeze`/a hidden tab persist. */
  #attachEvents(): void {
    const events = this.#events;
    if (events === null) {
      return;
    }
    events.addEventListener('online', this.#onOnline);
    events.addEventListener('offline', this.#onOffline);
    events.addEventListener('pagehide', this.#onPersist);
    events.addEventListener('freeze', this.#onPersist);
    events.addEventListener('visibilitychange', this.#onVisibility);
    events.addEventListener('focus', this.#onFocus);
  }

  #detachEvents(): void {
    const events = this.#events;
    if (events === null) {
      return;
    }
    events.removeEventListener('online', this.#onOnline);
    events.removeEventListener('offline', this.#onOffline);
    events.removeEventListener('pagehide', this.#onPersist);
    events.removeEventListener('freeze', this.#onPersist);
    events.removeEventListener('visibilitychange', this.#onVisibility);
    events.removeEventListener('focus', this.#onFocus);
  }
}

/** The HTTP status of a transport failure that carried one, else `null`. */
function statusOf(error: unknown): number | null {
  if (error instanceof HttpError || error instanceof GraphQLHttpError) {
    return error.status;
  }
  return null;
}

/**
 * `true` when the server refused the entry because it was queued for another user than the one the
 * request is authenticated as: HTTP 409 with the `QUEUED_FOR_ANOTHER_USER` code, on an error or on
 * the response's own `extensions` (where it survives a server that masks the error).
 */
function queuedForAnotherUser(error: unknown): boolean {
  const refusal = IDEMPOTENCY_REFUSALS.user;
  if (!(error instanceof HttpError) || error.status !== refusal.status) {
    return false;
  }
  let body: unknown;
  try {
    body = JSON.parse(error.body);
  } catch {
    return false;
  }
  if (!isRecord(body)) {
    return false;
  }
  const extensions = body['extensions'];
  if (isRecord(extensions) && extensions['code'] === refusal.code) {
    return true;
  }
  const errors = body['errors'];
  return (
    Array.isArray(errors) &&
    errors.some((entry) => {
      const own = isRecord(entry) ? entry['extensions'] : undefined;
      return isRecord(own) && own['code'] === refusal.code;
    })
  );
}

/** The `extensions.code` that says the request carries no valid credentials: sign in again. */
const UNAUTHENTICATED = 'UNAUTHENTICATED';

/** The `extensions.code` that says the user may not do this: signing in again changes nothing. */
const FORBIDDEN = 'FORBIDDEN';

/**
 * `true` when a request through the client got an answer that proves the credentials work: it
 * reached the network in the current data epoch (a request started for the previous user proves
 * nothing about this one), it was answered, and neither a 401 nor an `UNAUTHENTICATED` error came
 * back. The queue's own attempts never pass through the client's plugins, so they never count.
 */
function signedIn(ctx: RequestContext): boolean {
  const state = requestStateOf(ctx);
  if (!state.fetched || state.aborted || state.epoch !== ctx.cache.dataEpoch) {
    return false;
  }
  if (state.error !== undefined) {
    return false;
  }
  const response = state.response;
  if (response === null) {
    return false;
  }
  return !codesOf(response.errors ?? []).has(UNAUTHENTICATED);
}

/** The `extensions.code` of every error in a list. */
function codesOf(errors: readonly unknown[]): Set<string> {
  const codes = new Set<string>();
  for (const error of errors) {
    const extensions = isRecord(error) ? error['extensions'] : undefined;
    const code = isRecord(extensions) ? extensions['code'] : undefined;
    if (typeof code === 'string') {
      codes.add(code);
    }
  }
  return codes;
}

/** The error codes in the body of an HTTP failure, whatever its status, or none. */
function errorCodesOf(error: unknown): Set<string> {
  if (!(error instanceof HttpError) && !(error instanceof GraphQLHttpError)) {
    return new Set();
  }
  let body: unknown;
  try {
    body = JSON.parse(error.body);
  } catch {
    return new Set();
  }
  const errors = isRecord(body) ? body['errors'] : undefined;
  return Array.isArray(errors) ? codesOf(errors) : new Set();
}

/** `true` when a 4xx means the request itself is wrong, so a retry cannot change the answer. */
function permanent(error: unknown): boolean {
  return error instanceof HttpError && error.status >= 400 && error.status < 500;
}

function normalizePositiveFinite(value: number | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return value;
}

const LOCAL_LAYER_KEY: unique symbol = Symbol.for('flamme.localLayer');

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

const LOCAL_DEV =
  (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV ??
  (typeof process === 'undefined' || !process.env || process.env['NODE_ENV'] !== 'production');

function markLocalLayer(layer: CacheLayer, entry: StoredMutation): void {
  Object.defineProperty(layer, LOCAL_LAYER_KEY, {
    value: { mutationId: entry.id, operationName: entry.artifact.name },
    enumerable: false,
    writable: false,
    configurable: false,
  });
}

/**
 * Creates the local-first store for one client.
 *
 * ```ts
 * const local = createLocalFirst({ client })
 * await local.restore()
 * ```
 */
export function createLocalFirst(options: LocalFirstOptions): LocalFirst {
  return new LocalFirstStore(options);
}
