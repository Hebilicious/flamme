/**
 * Client-mode and server-mode `@defer` occurrence retry control (`useDeferred` / `<Deferred>`).
 *
 * Kept separate from `fragment.ts` and `query.ts` so apps that never import `useDeferred` or
 * `<Deferred>` bundle 0 bytes of `DEFERRED_RETRY_CONTROL` and retry controller management.
 */
import { toRaw } from 'vue';
import { DEFERRED_RETRY_TARGETS, type DeferredRetryTarget } from './keys.js';

/** Internal well-known symbol linking query/fragment handles to per-label `@defer` retry control. */
export const DEFERRED_RETRY_CONTROL: symbol = /* @__PURE__ */ Symbol.for(
  'flamme.deferredRetryControl',
);

/** Internal per-label retry control attached to `useFragment` and `useQuery` handles. */
export interface DeferredRetryControl {
  readonly canRetry: (label: string) => boolean;
  readonly retry: (label: string) => Promise<void>;
}

const resolvedControls = /* @__PURE__ */ new WeakMap<DeferredRetryTarget, DeferredRetryControl>();

function isDeferredRetryControl(value: unknown): value is DeferredRetryControl {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'canRetry') === 'function' &&
    typeof Reflect.get(value, 'retry') === 'function'
  );
}

function createControlForTarget(target: DeferredRetryTarget): DeferredRetryControl {
  const controllers = new Map<string, AbortController>();

  target.onReset = () => {
    for (const controller of controllers.values()) {
      controller.abort();
    }
    controllers.clear();
  };

  async function runWithAbort(
    label: string,
    execute: (signal: AbortSignal) => Promise<void>,
  ): Promise<void> {
    controllers.get(label)?.abort();
    const controller = new AbortController();
    controllers.set(label, controller);
    try {
      await execute(controller.signal);
    } finally {
      if (controllers.get(label) === controller) {
        controllers.delete(label);
      }
    }
  }

  if (target.kind === 'fragment') {
    return {
      canRetry(label: string): boolean {
        const ref = target.activeRef();
        if (ref === null || !target.canCheck(label)) {
          return false;
        }
        return target.client.canRetryFragmentDeferred(target.artifact, ref, label);
      },
      async retry(label: string): Promise<void> {
        const ref = target.activeRef();
        if (ref === null || !target.client.canRetryFragmentDeferred(target.artifact, ref, label)) {
          return;
        }
        await runWithAbort(label, (signal) =>
          target.client.retryFragmentDeferred(target.artifact, ref, label, { signal }),
        );
      },
    };
  }

  return {
    canRetry(label: string): boolean {
      if (!target.hasData()) {
        return false;
      }
      return target.client.canRetryQueryDeferred(target.artifact, target.variables(), label);
    },
    async retry(label: string): Promise<void> {
      const store = target.store();
      const vars = target.variables();
      if (!target.client.canRetryQueryDeferred(target.artifact, vars, label)) {
        return;
      }
      await runWithAbort(label, (signal) =>
        target.client.retryQueryDeferred(store, target.artifact, vars, label, { signal }),
      );
    },
  };
}

/**
 * Resolves the per-label `@defer` retry control for a query/fragment handle or custom source.
 */
export function resolveDeferredRetryControl(source: object): DeferredRetryControl | undefined {
  const raw = toRaw(source);
  const direct: unknown = Reflect.get(raw, DEFERRED_RETRY_CONTROL);
  if (isDeferredRetryControl(direct)) {
    return direct;
  }
  const target = DEFERRED_RETRY_TARGETS.get(raw);
  if (target === undefined) {
    return undefined;
  }
  const existing = resolvedControls.get(target);
  if (existing !== undefined) {
    return existing;
  }
  const created = createControlForTarget(target);
  resolvedControls.set(target, created);
  return created;
}
