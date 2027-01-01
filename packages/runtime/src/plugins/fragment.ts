/**
 * `fragmentPlugin` (§5.2): no network path at all.
 *
 * A fragment store reads one `{ parent, variables }` reference; `end` registers one
 * `SubscriptionSpec` keyed by that parent and binding (`<parent>::<hash>[::<variables>]`) and resolves `update` messages
 * straight into the store, so a write anywhere in the parent record re-reads the fragment's own
 * masked fields. `client.readFragment` / `client.subscribeFragment` are the reference-based form of
 * the same path; the store form needs the additive `DocumentStoreOptions.reference` (§5.3), because
 * the frozen options carry no parent id.
 */
import type { ClientPlugin, RequestContext } from '../pipeline.js';
import { requestStateOf } from '../pipeline.js';
import { readDocument, reportPartial, resolveExposedData } from '../reader.js';
import type { CacheMessage } from '../cache.js';
import { cacheCapabilitiesOf } from '../capabilities.js';
import { devWarn } from '../dev.js';
import { fragmentSubscriptionKey } from '../mask.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };
declare const FLAMME_CAP_LOADING: boolean | undefined;
declare const FLAMME_CAP_SCALARS: boolean | undefined;
type EnvMeta = ImportMeta & { readonly env?: { readonly DEV?: boolean } };
const DEV: boolean =
  (import.meta as EnvMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');
const CAP_LOADING: boolean = typeof FLAMME_CAP_LOADING === 'undefined' || FLAMME_CAP_LOADING;
const CAP_SCALARS: boolean = typeof FLAMME_CAP_SCALARS === 'undefined' || FLAMME_CAP_SCALARS;

/** The fragment store's cache subscription, keyed by `fragmentSubscriptionKey` (§6.6). */
export function fragmentPlugin(): ClientPlugin {
  return {
    name: 'fragmentPlugin',
    end: (ctx: RequestContext) => {
      const state = requestStateOf(ctx);
      if (ctx.artifact.kind !== 'fragment' || state.aborted) {
        return;
      }
      const reference = state.reference;
      if (reference === null) {
        if (DEV) {
          devWarn(
            `A store for fragment "${ctx.artifact.name}" has no reference to read through (FLM4002).`,
            'pass reference: { parent, variables } to client.observe, or use client.readFragment',
          );
        }
        return;
      }
      const cache = ctx.client.cache;
      const artifact = ctx.artifact;
      const partialAllowed = artifact.partial === true;

      const dispose = cache.subscribe({
        key: fragmentSubscriptionKey(reference, artifact.hash),
        rootType: artifact.rootType,
        selection: artifact.selection,
        parentID: reference.parent,
        variables: () => reference.variables,
        ...(CAP_SCALARS && artifact.scalars !== undefined ? { scalars: artifact.scalars } : {}),
        onMessage: (_message: CacheMessage) => {
          const read = readDocument<unknown>(cache, artifact, reference.variables, {
            parent: reference.parent,
            previous: ctx.result.data,
            ...(state.layer === null ? {} : { layer: state.layer }),
          });
          const loadingCap = CAP_LOADING ? cacheCapabilitiesOf(cache).loading : null;
          const exposed = resolveExposedData({
            read,
            partialAllowed,
            allowLoadingFrame: CAP_LOADING && artifact.enableLoadingState !== undefined,
            retained: state.getRetainedData(),
            optimistic: cache.storage.layers.length > 1,
            artifactName: artifact.name,
            ...(CAP_LOADING && loadingCap !== null
              ? { isLoadingFrame: loadingCap.isLoadingFrame }
              : {}),
          });
          state.setRetainedData(exposed.nextRetained);
          state.commitBackground({
            data: exposed.data,
            partial: reportPartial(read.partial, partialAllowed),
            stale: read.stale,
            source: read.partial ? 'partial' : 'cache',
          });
        },
      });
      state.installSubscription(dispose);
    },
  };
}
