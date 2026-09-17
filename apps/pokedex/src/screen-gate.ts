/**
 * The species screen's **ready gate**: the pending screen is held until every read the screen paints
 * from has settled, and then the whole screen is swapped in by one render pass.
 *
 * ## Why this exists
 *
 * One read is not the same thing as one paint. The screen paints from more than one handle (the
 * `[[id]]` record's `Info` and the `(types)` route group's `SpeciesTypes`), and even a single handle
 * can settle a frame after the payload it waits for. A screen that renders each part as soon as *its*
 * handle answers therefore assembles itself in front of the reader: the nameplate lands, a frame
 * later the flavour, a frame later the types. The owner's rule is that the species screen appears at
 * once, so the page renders the **pending** screen (the skeletons the panels already reserve their
 * boxes with, which is why the swap moves nothing) until the gate is open, and then renders the
 * loaded screen.
 *
 * ## The mechanism
 *
 * `provideScreenGate()` is called once, by the page, and provides the gate to its subtree. Every read
 * the screen paints from registers itself with {@link useScreenQuery} (the record's own page query,
 * read through this module instead of `@flamme/router/auto`) and the gate counts how many registered
 * reads have not settled yet. `ready` is `pending === 0`.
 *
 * The count and the readiness checks are reactive, and each registration stops watching as soon as it
 * settles, so a gate is never held open by a read that already answered. There is **no timer and no
 * artificial wait**: a read that answers from the cache on the first tick settles on the first tick,
 * and a gate over nothing is open ({@link useScreenReady} answers `true` outside a gated screen, so a
 * component that is rendered on its own - a test, a story - is not held pending by a gate that does
 * not exist).
 *
 * ## Where the two handles are
 *
 * The page (`src/pages/[[id]].vue`) provides the gate and reads `Info` through it; the route group
 * (`src/pages/[[id]]/(types)/+page.vue`) renders inside the page's `<RouterView />` and reads its own
 * `SpeciesTypes` through the same gate, so the chips are the one part of the screen that cannot
 * arrive early. Both reads compose into one request per navigation, so the gate is normally open in
 * the frame the payload lands, and the reader sees one swap.
 *
 * The sprite is the one part that is painted **before** the gate opens, deliberately: the hero plate
 * carries the bitmap the move handed over (`src/sprite-slot.ts`) so the view transition has something
 * to fly, and that bitmap is the destination's own when the move came from a row or a chain entry.
 * Everything the payload answers is held.
 */
import { computed, inject, provide, shallowReactive, type ComputedRef, type InjectionKey } from 'vue';

import { usePageQuery } from '@flamme/router/auto';
import type { FlammeGeneratedRoutes, RouteQueryHandle } from '@flamme/router/auto';

/**
 * The data of one of the app's own generated records, which is the constraint `usePageQuery()` puts
 * on its type argument (`packages/router/src/auto.ts`): a type argument that names one record's data
 * is a compile error otherwise. `FlammeGeneratedRoutes` is the generated app's registry (filled in
 * by `$flamme/routes`'s module augmentation), so the constraint is the same union.
 */
type GeneratedData = FlammeGeneratedRoutes[keyof FlammeGeneratedRoutes];

/** The screen's readiness, as the page provides it and the components that paint read it. */
export interface ScreenGate {
  /**
   * `true` once every registered read has settled.
   *
   * It is a computed over the registered predicates, so it closes again when a read the screen paints
   * from becomes unsettled: a species → species move re-reads, and the destination is held exactly
   * the way the first load was.
   */
  readonly ready: ComputedRef<boolean>;
  /**
   * Registers one thing the screen paints; `settled` answers `true` once it can be painted, and is
   * evaluated again whenever anything it reads changes.
   */
  register(settled: () => boolean): void;
}

/** The gate's injection key: one gate per screen, provided by the page that owns the screen. */
const SCREEN_GATE: InjectionKey<ScreenGate> = Symbol('flamme.pokedex.screen-gate');

/**
 * Creates the screen's gate and provides it to the page's subtree. Called by the page's `setup`.
 *
 * The registered predicates are held in a **reactive map** and the gate is a computed over them, so
 * there is no counter to keep in step and no `watch` to stop: a predicate that reads reactive state
 * (the read's `fetching`, the bitmaps' decode state) is re-evaluated by Vue exactly when that state
 * changes, on the same tick and before the render that would paint it. Registration is for the life
 * of the screen, because the reads behind these predicates change hands on every move.
 */
export function provideScreenGate(): ScreenGate {
  const sources = shallowReactive(new Map<symbol, () => boolean>());
  const gate: ScreenGate = {
    ready: computed(() => {
      for (const settled of sources.values()) {
        if (!settled()) {
          return false;
        }
      }
      return true;
    }),
    register(settled: () => boolean): void {
      sources.set(Symbol('screen-read'), settled);
    },
  };
  provide(SCREEN_GATE, gate);
  return gate;
}

/**
 * The gate of the screen this component renders in, or an always-open one when there is none.
 *
 * A component that is mounted outside a gated screen (a test rendering one panel, the docs) gets
 * `true`, because a gate that does not exist must not hold anything pending.
 */
export function useScreenReady(): ComputedRef<boolean> {
  const gate = inject(SCREEN_GATE, null);
  return gate === null ? computed(() => true) : gate.ready;
}

/**
 * `usePageQuery()`, registered with the screen's gate.
 *
 * The handle is the record's own (`@flamme/router/auto` reads the loader of the record that renders
 * the calling component), so the page and the group each read their own document and neither can read
 * the other's; what this adds is the registration.
 *
 * A read is **settled** when it is no longer in flight and it has something to paint: readable data,
 * or a failure the screen reports. `fetching` stays `true` for a background composed read until its
 * payload lands (`packages/router/src/auto.ts`), which is exactly the window the gate holds.
 */
export function useScreenQuery<TData extends GeneratedData = GeneratedData>(): RouteQueryHandle<TData> {
  const handle = usePageQuery<TData>();
  const gate = inject(SCREEN_GATE, null);
  gate?.register(
    () =>
      !handle.fetching.value &&
      (handle.data.value !== null || (handle.errors.value?.length ?? 0) > 0),
  );
  return handle;
}
