/**
 * The open dialog, kept in the URL as `?sheet=<name>`: a link opens it, Back closes it, and a reload
 * keeps it. One sheet is open at a time, so opening another takes its place in the history.
 *
 * Confirmations (delete a team, clear the party) and the telemetry lens stay out of the URL: they
 * are an action and an instrument, not a place.
 */
import { computed, shallowRef, type ComputedRef, type ShallowRef } from 'vue';
import { useRoute, useRouter, type LocationQuery, type Router } from 'vue-router';

import { queryValue } from './query-value.js';

export const SHEET_QUERY_KEY = 'sheet';

/** One router's sheet changes, run one after the other. */
interface Changes {
  /** What the reader asked for while the router is still confirming it; `undefined` when settled. */
  readonly intent: ShallowRef<string | null | undefined>;
  last: Promise<void>;
}

const changes = new WeakMap<Router, Changes>();

function changesOf(router: Router): Changes {
  const known = changes.get(router);
  if (known !== undefined) return known;
  const created: Changes = { intent: shallowRef(), last: Promise.resolve() };
  changes.set(router, created);
  return created;
}

/** Following a link out of a sheet takes the sheet's place, so Back returns to the screen under it. */
export function installSheets(router: Router): void {
  let popping = false;
  router.options.history.listen(() => {
    popping = true;
  });
  router.beforeEach((to, from) => {
    const leaves = SHEET_QUERY_KEY in from.query && !(SHEET_QUERY_KEY in to.query);
    if (!leaves || popping || to.redirectedFrom !== undefined) return undefined;
    return { path: to.path, query: to.query, hash: to.hash, replace: true };
  });
  const settle = () => {
    popping = false;
  };
  router.afterEach(settle);
  router.onError(settle);
}

/** The same query without its sheet, for a link that returns to the screen under it. */
export function withoutSheet(query: LocationQuery): LocationQuery {
  return Object.fromEntries(Object.entries(query).filter(([key]) => key !== SHEET_QUERY_KEY));
}

export interface Sheets {
  /** The open sheet's name, or `null`. */
  readonly sheet: ComputedRef<string | null>;
  open(name: string): Promise<void>;
  /** Closes the open sheet: a step back when the reader opened it here, a replacement otherwise. */
  close(): Promise<void>;
  /** The number after `prefix` in the open sheet's name (`loadout-6`), or `null`. */
  numbered(prefix: string): number | null;
}

export function useSheets(): Sheets {
  const route = useRoute();
  const router = useRouter();
  const pending = changesOf(router);
  const { intent } = pending;
  const sheet = computed(() =>
    intent.value === undefined ? queryValue(route.query[SHEET_QUERY_KEY]) : intent.value,
  );

  /** When the router fails to follow it reports the error itself, and the URL decides again. */
  function change(name: string | null, navigate: () => Promise<unknown>): Promise<void> {
    intent.value = name;
    const settle = () => {
      if (pending.last === settled) intent.value = undefined;
    };
    const settled: Promise<void> = pending.last.then(navigate).then(settle, settle);
    pending.last = settled;
    return settled;
  }

  function show(name: string): Promise<unknown> {
    const location = { query: { ...route.query, [SHEET_QUERY_KEY]: name }, hash: route.hash };
    return SHEET_QUERY_KEY in route.query ? router.replace(location) : router.push(location);
  }

  function leave(): Promise<unknown> {
    if (!(SHEET_QUERY_KEY in route.query)) return Promise.resolve();
    const under = { query: withoutSheet(route.query), hash: route.hash };
    if (router.options.history.state['back'] !== router.resolve(under).fullPath)
      return router.replace(under);
    return new Promise<void>((resolve) => {
      const settle = () => {
        for (const stop of stops) stop();
        resolve();
      };
      const stops = [router.afterEach(settle), router.onError(settle)];
      router.back();
    });
  }

  return {
    sheet,
    open: (name) => change(name, () => show(name)),
    close: () => change(null, leave),
    numbered(prefix) {
      const name = sheet.value;
      const value = name?.startsWith(prefix + '-') ? Number(name.slice(prefix.length + 1)) : NaN;
      return Number.isInteger(value) ? value : null;
    },
  };
}
