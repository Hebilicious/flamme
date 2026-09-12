/**
 * `cachePlugin` (§5.2): the policy decision and the cache read.
 *
 * `beforeNetwork` resolves what the cache can answer, commits it (plus the loading frame of §7.1 and
 * the `CacheMiss` marker of §5.5) and records whether this request needs the network at all;
 * `afterNetwork` writes the payload, captures the document's page and commits the network result.
 * A page request (`cacheParams.disableSubscriptions`) never commits cache data: it exists to load a
 * page into the cache, and the waiting document store hears about it through its subscription.
 */
import type { Artifact, CachePolicy, DataSource } from '../artifact.js';
import { isLoadingFrame } from '../loading.js';
import { NetworkError } from '../errors.js';
import type { ClientPlugin, RequestContext } from '../pipeline.js';
import { requestStateOf } from '../pipeline.js';
import { readDocument, reportPartial, writeDocument } from '../reader.js';
import type { GraphQLResponseError } from '../client.js';
import type { DocumentRead } from '../reader.js';

/**
 * The one exception to "a GraphQL error payload is data, not an exception" (§12.1): a `CacheOnly`
 * read that cannot answer reports this plain, frozen marker rather than an error class.
 */
export const CACHE_MISS: GraphQLResponseError = Object.freeze({ message: 'CacheMiss' });

/** `true` when this error is the `CacheMiss` marker rather than a real failure. */
export function isCacheMiss(error: GraphQLResponseError): boolean {
  return error === CACHE_MISS;
}

/** `true` when the policy needs a transport call, given what the cache just answered (§5.5). */
export function requiresNetwork(policy: CachePolicy, read: DocumentRead<unknown> | null): boolean {
  if (policy === 'CacheOnly') {
    return false;
  }
  if (policy === 'CacheOrNetwork') {
    return read === null || !read.hasData || read.partial || read.stale;
  }
  // NetworkOnly and CacheAndNetwork both always fetch
  return true;
}

/** The `source` a cache read reports: `partial` when fields are missing, `cache` otherwise. */
function cacheSource(partial: boolean): DataSource {
  return partial ? 'partial' : 'cache';
}

/** The cache plugin: masked reads, policy, partial/stale, loading frames and the payload write. */
export function cachePlugin(): ClientPlugin {
  return {
    name: 'cachePlugin',
    beforeNetwork: (ctx: RequestContext) => {
      const state = requestStateOf(ctx);
      const client = ctx.client;
      const enabled = client.config.enabled;
      const partialOk = ctx.artifact.partial ?? client.config.partial;
      const layer = state.layer ?? undefined;

      if (state.pageRequest) {
        // a page request writes the page and leaves the document state alone
        const shouldFetch = enabled && ctx.policy !== 'CacheOnly';
        state.shouldFetch = shouldFetch;
        ctx.commit({ fetching: shouldFetch, variables: state.storeVariables, errors: null });
        return;
      }

      if (state.optimistic !== undefined) {
        // the mutation plugin already committed the layer's read; the cache read would clobber it
        state.shouldFetch = enabled && requiresNetwork(ctx.policy, null);
        ctx.commit({ fetching: state.shouldFetch, variables: ctx.variables, errors: null });
        return;
      }

      if (ctx.policy === 'NetworkOnly') {
        // the read is skipped for the result but the write below still uses the selection
        state.shouldFetch = enabled;
        ctx.commit({ fetching: enabled, variables: ctx.variables, errors: null });
        return;
      }

      const read = readDocument<unknown>(client.cache, ctx.artifact, ctx.variables, {
        previous: ctx.result.data,
        ...(layer === undefined ? {} : { layer }),
      });
      state.read = read;
      state.shouldFetch = enabled && requiresNetwork(ctx.policy, read);
      const missing = !read.hasData || read.partial;

      if (read.hasData) {
        // the stored value graph; for a `@loading` artifact it already carries the frame's
        // placeholders for every field the cache could not answer (§7.1)
        ctx.commit({
          data: read.data,
          partial: reportPartial(read.partial, partialOk),
          stale: read.stale,
          source: cacheSource(read.partial),
          variables: ctx.variables,
        });
      } else if (state.shouldFetch && read.data !== null) {
        // nothing is stored and a request is on the way: the whole read is the loading frame
        ctx.commit({ data: read.data, partial: false });
      } else {
        // nothing is stored and nothing will arrive: the store is partial, with no frame
        ctx.commit({ partial: reportPartial(true, partialOk), variables: ctx.variables });
      }

      if (ctx.policy === 'CacheOnly' && missing) {
        ctx.commit({
          partial: true,
          source: 'cache',
          errors: [CACHE_MISS],
          fetching: false,
          variables: ctx.variables,
        });
        return;
      }

      ctx.commit({
        fetching: state.shouldFetch,
        variables: ctx.variables,
        errors: null,
      });
    },
    afterNetwork: (ctx: RequestContext) => {
      const state = requestStateOf(ctx);
      if (!state.fetched || state.aborted) {
        return;
      }
      if (state.error !== undefined) {
        const failure =
          state.error instanceof Error
            ? state.error
            : new NetworkError('The transport rejected before a response existed.', {
                cause: state.error,
              });
        ctx.commit({
          errors: [failure],
          fetching: false,
          ...frameCleared(ctx.result.data),
        });
        return;
      }
      const response = state.response;
      if (response === null) {
        return;
      }
      const errors = response.errors ?? null;
      if (response.data === undefined || response.data === null) {
        // an errors-only response is data: the store keeps the data it already had (§12.1), except
        // for a loading frame, which stands for a request that has now failed
        ctx.commit({ errors, fetching: false, ...frameCleared(ctx.result.data) });
        return;
      }

      const partialOk = ctx.artifact.partial ?? ctx.client.config.partial;
      const layer = state.layer ?? undefined;
      writeDocument(ctx.client.cache, ctx.artifact, response.data, ctx.variables, {
        ...(layer === undefined ? {} : { layer }),
        ...(state.pageUpdates.length === 0 ? {} : { applyUpdates: state.pageUpdates }),
      });

      if (!state.pageRequest) {
        // the document's own write owns the current page of the page cache (§6.10)
        ctx.client.cache.capturePage(ctx.artifact, ctx.variables);
      }

      const read = readDocument<unknown>(
        ctx.client.cache,
        ctx.artifact,
        state.pageRequest ? state.storeVariables : ctx.variables,
        {
          previous: state.pageRequest ? ctx.result.data : undefined,
          ...(layer === undefined ? {} : { layer }),
        },
      );
      ctx.commit({
        data: read.data,
        partial: reportPartial(read.partial, partialOk),
        stale: read.stale,
        source: 'network',
        errors,
        extensions: response.extensions ?? null,
        fetching: false,
        variables: state.pageRequest ? state.storeVariables : ctx.variables,
      });
    },
  };
}

/** The patch that replaces a loading frame with `null` once its request has failed. */
function frameCleared(data: unknown): Partial<{ data: null; partial: boolean }> {
  return isLoadingFrame(data) ? { data: null, partial: true } : {};
}

/** The artifact-level `@cache(partial:)` / `config.partial` a caller can read without a request. */
export function partialAllowed(artifact: Artifact, configured: boolean): boolean {
  return artifact.partial ?? configured;
}
