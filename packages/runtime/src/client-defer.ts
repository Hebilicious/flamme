/**
 * Modular client-side `@defer` / `@stream` tracking, retry, incremental runner, and streaming SSR
 * capability (§7.13).
 *
 * Extracted from `client.ts`, `plugins/cache.ts`, `plugins/query.ts`, and `lifecycle.ts` so SPAs
 * without `@defer`/`@stream` ship 0 bytes of deferred tracker plumbing, incremental runners, or
 * dynamic `./deferred-tracker.js` / `./incremental-runner.js` imports.
 */
import type { Artifact, DeferredStatus, FragmentReference, Variables } from './artifact.js';
import type { ClientDeferCapability } from './capabilities.js';
import type { Client } from './client.js';
import { isClientDisposed } from './client.js';
import { getMissingModuleSync, loadMissingModule } from './client-refetch.js';
import { activeClientDeferredSpecs, initialDeferredState } from './deferred-lite.js';
import type {
  DeferredOccurrenceTracker,
  FragmentDeferredSnapshot,
  SerializedDeferredOccurrence,
} from './deferred-tracker.js';
import { evaluateValue } from './directives.js';
import type * as IncrementalRunner from './incremental-runner.js';
import { isStaleRequest } from './pipeline.js';
import { NO_DEFERRED } from './result.js';
import type { HydrateOptions } from './serialize.js';
import type { SerializedStreamPatch, SsrDeferredStream, SsrStreamOptions } from './ssr-stream.js';
import type { DocumentStore } from './store.js';
import {
  syncCacheDeferredState,
  syncCreateSsrDeferredStream,
  syncDeferredTrackerCtor,
  syncIncrementalRunner,
} from './sync-fallbacks.js';

type ViteImportMeta = ImportMeta & {
  readonly env?: { readonly PROD?: boolean; readonly SSR?: boolean };
};

const BROWSER_PROD =
  (import.meta as ViteImportMeta).env?.PROD === true &&
  (import.meta as ViteImportMeta).env?.SSR === false;

declare const FLAMME_CAP_DEFER: boolean | undefined;
const CAP_DEFER: boolean = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;

const IDLE_FRAGMENT_DEFERRED: FragmentDeferredSnapshot = /* @__PURE__ */ Object.freeze({
  deferred: NO_DEFERRED,
  hasNext: false,
  errors: null,
});

interface PendingStreamPatchEntry {
  readonly patch: SerializedStreamPatch;
  readonly options: Omit<HydrateOptions, 'merge'> | undefined;
}

interface DeferClientState {
  tracker: DeferredOccurrenceTracker | null;
  readonly pendingAttachers: Set<(tracker: DeferredOccurrenceTracker) => void>;
  readonly pendingHydrate: (readonly SerializedDeferredOccurrence[])[];
  readonly pendingStreamPatches: PendingStreamPatchEntry[];
}

const deferStateByClient = new WeakMap<Client, DeferClientState>();
let cachedDeferredTrackerCtor: (new () => DeferredOccurrenceTracker) | null = null;

function stateFor(client: Client): DeferClientState {
  let state = deferStateByClient.get(client);
  if (state === undefined) {
    state = {
      tracker: null,
      pendingAttachers: new Set(),
      pendingHydrate: [],
      pendingStreamPatches: [],
    };
    deferStateByClient.set(client, state);
  }
  return state;
}

function attachTracker(
  client: Client,
  state: DeferClientState,
  tracker: DeferredOccurrenceTracker,
): DeferredOccurrenceTracker {
  state.tracker = tracker;
  for (const attach of state.pendingAttachers) {
    attach(tracker);
  }
  state.pendingAttachers.clear();
  const pendingHydrate = state.pendingHydrate.splice(0);
  for (const entries of pendingHydrate) {
    tracker.hydratePending(entries);
  }
  const pendingPatches = state.pendingStreamPatches.splice(0);
  for (const item of pendingPatches) {
    tracker.applyStreamPatch(client, item.patch, item.options);
  }
  return tracker;
}

function subscribeWhenReady(
  state: DeferClientState,
  subscribe: (tracker: DeferredOccurrenceTracker) => () => void,
): () => void {
  if (state.tracker !== null) {
    return subscribe(state.tracker);
  }
  let active = true;
  let disposeAttached: (() => void) | null = null;
  const attach = (tracker: DeferredOccurrenceTracker): void => {
    if (active) {
      disposeAttached = subscribe(tracker);
    }
  };
  state.pendingAttachers.add(attach);
  return () => {
    if (!active) {
      return;
    }
    active = false;
    disposeAttached?.();
    disposeAttached = null;
    state.pendingAttachers.delete(attach);
  };
}

/** Returns this client's `DeferredOccurrenceTracker` if already instantiated, else `null`. */
export function clientDeferredTrackerIfActive(client: Client): DeferredOccurrenceTracker | null {
  return deferStateByClient.get(client)?.tracker ?? null;
}

/** Returns this client's `DeferredOccurrenceTracker` synchronously when available. */
export function getDeferredTrackerSync(client: Client): DeferredOccurrenceTracker | null {
  const state = stateFor(client);
  if (state.tracker !== null) {
    return state.tracker;
  }
  const ctor = cachedDeferredTrackerCtor ?? (!BROWSER_PROD ? syncDeferredTrackerCtor() : null);
  if (ctor === null) {
    return null;
  }
  cachedDeferredTrackerCtor = ctor;
  return attachTracker(client, state, new ctor());
}

/** Lazily loads `./deferred-tracker.js` and returns this client's `DeferredOccurrenceTracker`. */
export async function ensureClientDeferredTracker(
  client: Client,
): Promise<DeferredOccurrenceTracker> {
  if (!CAP_DEFER) {
    throw new Error('Deferred capability is disabled on this build.');
  }
  const existing = getDeferredTrackerSync(client);
  if (existing !== null) {
    return existing;
  }
  const mod = await import('./deferred-tracker.js');
  cachedDeferredTrackerCtor = mod.DeferredOccurrenceTracker;
  const state = stateFor(client);
  if (state.tracker !== null) {
    return state.tracker;
  }
  return attachTracker(client, state, new mod.DeferredOccurrenceTracker());
}

/** Subscribes to streamed SSR settlement updates without forcing `DeferredOccurrenceTracker` to load. */
export function subscribeClientStreamedDeferred(client: Client, listener: () => void): () => void {
  return subscribeWhenReady(stateFor(client), (tracker) => tracker.subscribeStreamed(listener));
}

/** Standard client `@defer` / `@stream` capability hook. */
export const clientDeferCapability: ClientDeferCapability =
  /* @__PURE__ */ Object.freeze<ClientDeferCapability>({
    trackerIfActive: clientDeferredTrackerIfActive,
    getTrackerSync: getDeferredTrackerSync,
    ensureTracker: ensureClientDeferredTracker,
    subscribeStreamed: subscribeClientStreamedDeferred,
    initialState: initialDeferredState,
    cacheInitialState: (client: Client, artifact: Artifact, variables: Variables) =>
      !BROWSER_PROD && artifact.deferred !== undefined && artifact.deferred.length > 0
        ? syncCacheDeferredState(client.cache, artifact, variables)
        : NO_DEFERRED,
    activeClientSpecs: activeClientDeferredSpecs,
    fragmentDeferredState: (
      client: Client,
      artifact: Artifact<'fragment'>,
      reference: FragmentReference | null | undefined,
    ): FragmentDeferredSnapshot => {
      const specs = artifact.deferred;
      if (
        specs === undefined ||
        specs.length === 0 ||
        reference === null ||
        reference === undefined
      ) {
        return IDLE_FRAGMENT_DEFERRED;
      }
      const tracker = getDeferredTrackerSync(client);
      if (tracker !== null) {
        return tracker.statusForFragment(client.cache, artifact, reference);
      }
      const deferred: Record<string, DeferredStatus> = {};
      let hasNext = false;
      for (const spec of specs) {
        if (
          spec.client === true &&
          (spec.if === undefined || evaluateValue(spec.if, reference.variables) !== false)
        ) {
          deferred[spec.label] = 'pending';
          hasNext = true;
        } else {
          deferred[spec.label] = 'ready';
        }
      }
      return Object.freeze({
        deferred: Object.freeze(deferred),
        hasNext,
        errors: null,
      });
    },
    subscribeFragmentDeferred: (
      client: Client,
      artifact: Artifact<'fragment'>,
      reference: FragmentReference,
      listener: (snapshot: FragmentDeferredSnapshot) => void,
    ): (() => void) =>
      subscribeWhenReady(stateFor(client), (tracker) =>
        tracker.subscribe(reference.parent, () => {
          listener(tracker.statusForFragment(client.cache, artifact, reference));
        }),
      ),
    fetchFragmentDeferred: async (
      client: Client,
      artifact: Artifact<'fragment'>,
      reference: FragmentReference,
    ): Promise<void> => {
      const hasClientSpecs = artifact.deferred?.some(
        (spec) =>
          spec.client === true &&
          spec.fragment !== undefined &&
          artifact.clientDeferredArtifacts?.[spec.fragment] !== undefined,
      );
      if (hasClientSpecs !== true) {
        return;
      }
      const missing = getMissingModuleSync() ?? (await loadMissingModule());
      if (isClientDisposed(client)) {
        return;
      }
      await missing.fetchFragmentDeferredForClient(client, artifact, reference);
    },
    canRetryFragmentDeferred: (
      client: Client,
      artifact: Artifact<'fragment'>,
      reference: FragmentReference | null | undefined,
      label: string,
    ): boolean => {
      if (reference === null || reference === undefined) {
        return false;
      }
      const missing = getMissingModuleSync();
      if (missing === null) {
        return false;
      }
      return (
        missing.resolveRetryableDeferredTarget(
          client.cache,
          artifact,
          reference.parent,
          reference.variables,
          label,
        ) !== null
      );
    },
    retryFragmentDeferred: async (
      client: Client,
      artifact: Artifact<'fragment'>,
      reference: FragmentReference,
      label: string,
      options?: { readonly signal?: AbortSignal },
    ): Promise<void> => {
      if (options?.signal?.aborted === true) {
        return;
      }
      const missing = getMissingModuleSync() ?? (await loadMissingModule());
      if (isClientDisposed(client)) {
        return;
      }
      await missing.retryFragmentDeferredForClient(client, artifact, reference, label, options);
    },
    canRetryQueryDeferred: (
      client: Client,
      artifact: Artifact<'query'>,
      variables: Variables,
      label: string,
    ): boolean => {
      const missing = getMissingModuleSync();
      if (missing === null) {
        return false;
      }
      return missing.canRetryQueryDeferredForClient(client, artifact, variables, label);
    },
    retryQueryDeferred: async <TData>(
      client: Client,
      store: DocumentStore<TData>,
      artifact: Artifact<'query', TData>,
      variables: Variables,
      label: string,
      options?: { readonly signal?: AbortSignal },
    ): Promise<void> => {
      if (options?.signal?.aborted === true) {
        return;
      }
      const missing = getMissingModuleSync() ?? (await loadMissingModule());
      if (isClientDisposed(client)) {
        return;
      }
      await missing.retryQueryDeferredForClient(client, store, artifact, variables, label, options);
    },
    serializePendingDeferred: (client: Client): readonly SerializedDeferredOccurrence[] =>
      deferStateByClient.get(client)?.tracker?.serializePending() ?? [],
    hydratePendingDeferred: (
      client: Client,
      entries: readonly SerializedDeferredOccurrence[] | undefined,
    ): void => {
      if (entries === undefined || entries.length === 0) {
        return;
      }
      for (const entry of entries) {
        if (
          typeof entry === 'object' &&
          entry !== null &&
          entry.kind === 'list' &&
          typeof entry.recordId === 'string' &&
          typeof entry.fieldKey === 'string'
        ) {
          client.cache.trackSsrStreamList(entry.recordId, entry.fieldKey);
        }
      }
      const tracker = getDeferredTrackerSync(client);
      if (tracker !== null) {
        tracker.hydratePending(entries);
        return;
      }
      stateFor(client).pendingHydrate.push(entries);
      void ensureClientDeferredTracker(client).catch(() => undefined);
    },
    createSsrStream: (client: Client, options?: SsrStreamOptions): SsrDeferredStream => {
      if (BROWSER_PROD) {
        throw new Error('Client.createSsrStream() is only available during server-side rendering.');
      }
      const tracker = getDeferredTrackerSync(client);
      if (tracker === null) {
        throw new Error('Client.createSsrStream() requires DeferredOccurrenceTracker.');
      }
      return syncCreateSsrDeferredStream(client, tracker, options);
    },
    applyStreamPatch: (
      client: Client,
      patch: SerializedStreamPatch,
      options?: Omit<HydrateOptions, 'merge'>,
    ): void => {
      if (typeof patch !== 'object' || patch === null || patch.v !== 2) {
        return;
      }
      const tracker = getDeferredTrackerSync(client);
      if (tracker === null) {
        stateFor(client).pendingStreamPatches.push({ patch, options });
        void ensureClientDeferredTracker(client).catch(() => undefined);
        return;
      }
      tracker.applyStreamPatch(client, patch, options);
    },
    runIncremental: async ({
      ctx,
      response,
      clientDeferred,
      queryKey,
      effectiveErrors,
      commitInitial,
      finishFragment,
    }): Promise<void> => {
      if (!CAP_DEFER) {
        return;
      }
      const runner: typeof IncrementalRunner = !BROWSER_PROD
        ? syncIncrementalRunner()
        : await import('./incremental-runner.js');
      if (isStaleRequest(ctx) || ctx.signal.aborted) {
        return;
      }
      const prepared = await runner.prepareIncrementalTracking(ctx, response.data, queryKey);
      if (prepared === null) {
        return;
      }
      if (isStaleRequest(ctx) || ctx.signal.aborted) {
        clientDeferredTrackerIfActive(ctx.client)?.cancel(prepared.deferredRequestId);
        return;
      }
      commitInitial(prepared.deferredRequestId);
      if (response.hasNext === true && response.patches !== undefined) {
        const patchErrors = await runner.consumePatches(
          ctx,
          response.patches,
          prepared.targets,
          prepared.deferredRequestId,
        );
        const settledErrors =
          patchErrors.length === 0 ? effectiveErrors : [...(effectiveErrors ?? []), ...patchErrors];
        finishFragment({
          aborted: ctx.signal.aborted || isStaleRequest(ctx),
          errors: settledErrors,
          hasData: true,
        });
      } else if (clientDeferred.length > 0) {
        await runner.consumeClientDeferred(
          ctx,
          clientDeferred,
          prepared.targets,
          prepared.deferredRequestId,
        );
        finishFragment({
          aborted: ctx.signal.aborted || isStaleRequest(ctx),
          errors: ctx.result.errors,
          hasData: true,
        });
      }
    },
    clear: (client: Client): void => {
      const state = deferStateByClient.get(client);
      if (state === undefined) {
        return;
      }
      state.tracker?.clear();
      state.pendingHydrate.length = 0;
      state.pendingStreamPatches.length = 0;
    },
    dispose: (client: Client): void => {
      const state = deferStateByClient.get(client);
      if (state === undefined) {
        return;
      }
      state.tracker?.clear();
      state.pendingAttachers.clear();
      state.pendingHydrate.length = 0;
      state.pendingStreamPatches.length = 0;
      deferStateByClient.delete(client);
    },
  });
