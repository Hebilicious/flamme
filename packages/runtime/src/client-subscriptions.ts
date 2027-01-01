/**
 * Modular client-side GraphQL subscription plugin capability (§8.6).
 *
 * Extracted from `client.ts` so SPAs without subscriptions ship 0 bytes of subscription plugin
 * plumbing or dynamic `./plugins/subscription.js` imports.
 */
import type { ClientSubscriptionsCapability } from './capabilities.js';
import type { ClientPlugin } from './pipeline.js';
import { requestStateOf } from './pipeline.js';

declare const FLAMME_CAP_SUBSCRIPTIONS: boolean | undefined;
const CAP_SUBSCRIPTIONS: boolean =
  typeof FLAMME_CAP_SUBSCRIPTIONS === 'undefined' || FLAMME_CAP_SUBSCRIPTIONS;

function lazySubscriptionPlugin(): ClientPlugin {
  let loaded: ClientPlugin | null = null;
  return {
    name: 'subscriptionPlugin',
    start: async (ctx) => {
      if (!CAP_SUBSCRIPTIONS) {
        return;
      }
      const mod = await import('./plugins/subscription.js');
      loaded = mod.subscriptionPlugin();
      await loaded.start?.(ctx);
    },
    network: async (ctx) => {
      if (!CAP_SUBSCRIPTIONS) {
        return;
      }
      const state = requestStateOf(ctx);
      if (state.subscriptionClosed || ctx.signal.aborted) {
        return;
      }
      if (loaded === null) {
        const mod = await import('./plugins/subscription.js');
        loaded = mod.subscriptionPlugin();
      }
      if (state.subscriptionClosed || ctx.signal.aborted) {
        return;
      }
      await loaded.network?.(ctx);
    },
    cleanup: (ctx) => {
      if (loaded !== null) {
        loaded.cleanup?.(ctx);
        return;
      }
      const state = requestStateOf(ctx);
      const close = state.closeSubscription;
      state.closeSubscription = null;
      close?.();
      if (!state.subscriptionClosed) {
        state.subscriptionClosed = true;
        state.onSubscriptionClose?.();
      }
    },
  };
}

/** Standard client subscription plugin capability hook. */
export const clientSubscriptionsCapability: ClientSubscriptionsCapability =
  /* @__PURE__ */ Object.freeze({
    plugin: lazySubscriptionPlugin,
  });
