/**
 * The reported defect, as tests: **the star is untoggled while the Pokémon sits in the favourites
 * drawer**.
 *
 * The old model read `species.favorite` (a boolean in the cache) and sent `!current.favorite` to a
 * server that *flipped* its own set, so any divergence between the client's boolean and the server's
 * set left the star showing the opposite of reality — and the drawer's membership came from a third
 * source. The fix is `setFavorite(id, favorite)` (idempotent) plus one explicit state machine per
 * species (`src/favorite-machine.ts`), and these are the four ways the divergence used to appear:
 *
 * - a stale read (the server holds the species, the record says it does not);
 * - a double click;
 * - an offline write replayed when the connection returns;
 * - an offline write replayed **after a reload**;
 *
 * plus the invariant that has to hold in all of them: a star must never render untoggled for a
 * species the drawer is showing.
 */
import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import { memoryAdapter } from '@flamme-graphql/local';
import { HttpError, type TransportFn } from '@flamme-graphql/runtime';

import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import {
  createMockTransport,
  FIXTURE_SPECIES,
  type MockTransport,
} from './helpers/mock-transport.js';

/** A transport with a switch: while `online` is false, every request fails like a dead network. */
interface Gated {
  readonly mock: MockTransport;
  readonly transport: TransportFn;
  online: boolean;
}

/** The switchable network, with the mock's own answers behind it (a 503 while the gate is shut). */
function gated(options: Parameters<typeof createMockTransport>[0]): Gated {
  const mock = createMockTransport(options);
  const gate: Gated = {
    mock,
    online: true,
    transport: async (request, signal) => {
      if (!gate.online) {
        throw new HttpError('the network is down', 503, 'offline');
      }
      return mock.transport(request, signal);
    },
  };
  return gate;
}

/** Flips the gate and dispatches the browser event the local store listens for. */
function setOnline(gate: Gated, online: boolean): void {
  gate.online = online;
  globalThis.window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}

/**
 * The apps this test file mounted. The favourite machine is module-level state on purpose (the star,
 * the rows and the drawer read one object), so an app left mounted would keep writing into it after
 * the test's own resets; the file disposes every app it opened, pass or fail.
 */
const mounted: MountedApp[] = [];

/** Opens species 1 and waits for its readouts. */
async function openSpecies(
  transport: TransportFn,
  adapter = memoryAdapter(),
  restore = false,
): Promise<MountedApp> {
  const app = await mountApp({ transport, adapter, restore, path: '/1' });
  mounted.push(app);
  await waitFor(
    () => app.wrapper.find('[data-testid="flavor-text"]').exists(),
    app.client,
    'the species screen',
  );
  return app;
}

/** The star's rendered value. */
function starred(app: MountedApp): boolean {
  return app.wrapper.find('#favorite svg').attributes('fill') === 'goldenrod';
}

/** The drawer's rendered membership, for the species on screen. */
function inDrawer(app: MountedApp): boolean {
  return app.wrapper.find('[data-testid="favorites-list"] .favorite-entry').exists();
}

afterEach(() => {
  for (const app of mounted.splice(0)) {
    try {
      app.dispose();
    } catch {}
  }
});

describe('a stale read cannot untoggle a favourite the drawer shows', () => {
  it('renders the star filled while the server holds the species, whatever the record says', async () => {
    const gate = gated({ species: FIXTURE_SPECIES, favorites: [1], staleFavoriteIds: [1] });
    const app = await openSpecies(gate.transport);
    await waitFor(() => inDrawer(app), app.client, 'the drawer entry');

    expect(starred(app)).toBe(true);

    await app.wrapper.find('#favorite').trigger('click');
    await waitFor(() => !starred(app), app.client, 'the cleared star');
    expect(gate.mock.count('SetFavoriteOff')).toBe(1);
    expect(gate.mock.count('SetFavoriteOn')).toBe(0);
    expect(gate.mock.favoriteIds()).toEqual([]);
    expect(inDrawer(app)).toBe(false);
    app.dispose();
  });

  it('adopts the server’s answer when the write and the client disagree', async () => {
    const gate = gated({ species: FIXTURE_SPECIES });
    const app = await openSpecies(gate.transport);
    expect(starred(app)).toBe(false);

    gate.mock.writeFavorite(1, true);
    expect(gate.mock.favoriteIds()).toEqual([1]);
    expect(starred(app)).toBe(false);
    expect(inDrawer(app)).toBe(false);

    await app.wrapper.find('#favorite').trigger('click');
    await waitFor(() => gate.mock.count('SetFavoriteOn') === 1, app.client, 'the write');
    await waitFor(() => app.local.status.pending === 0, app.client, 'the settled queue');
    await flushPromises();

    expect(gate.mock.favoriteIds()).toEqual([1]);
    expect(starred(app)).toBe(true);
    expect(inDrawer(app)).toBe(true);
    app.dispose();
  });
});

describe('a double click', () => {
  it('sends one write while the first is in flight, and the star and the server agree', async () => {
    const gate = gated({ species: FIXTURE_SPECIES, toggleDelayMs: 80 });
    const app = await openSpecies(gate.transport);
    const star = app.wrapper.find('#favorite');

    await star.trigger('click');
    await flushPromises();
    expect(star.attributes('disabled')).toBeDefined();
    await star.trigger('click');
    await flushPromises();
    expect(gate.mock.count('SetFavoriteOff')).toBe(0);

    await waitFor(() => gate.mock.favoriteIds().length === 1, app.client, 'the delivered write');
    await waitFor(() => app.local.status.pending === 0, app.client, 'the settled queue');
    await flushPromises();

    expect(gate.mock.count('SetFavoriteOn')).toBe(1);
    expect(starred(app)).toBe(true);
    expect(inDrawer(app)).toBe(true);
    app.dispose();
  });

  it('turns two same-tick clicks into two idempotent writes whose last one wins', async () => {
    const gate = gated({ species: FIXTURE_SPECIES });
    const app = await openSpecies(gate.transport);
    const element = app.wrapper.find('#favorite').element;
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    await waitFor(
      () => gate.mock.count('SetFavoriteOn') === 1 && gate.mock.count('SetFavoriteOff') === 1,
      app.client,
      'the two writes',
    );
    await waitFor(
      () => !starred(app) && gate.mock.favoriteIds().length === 0,
      app.client,
      'the settled state',
    );
    await flushPromises();

    expect(gate.mock.favoriteIds()).toEqual([]);
    expect(starred(app)).toBe(false);
    expect(inDrawer(app)).toBe(false);
    app.dispose();
  });
});

describe('an offline replay', () => {
  it('keeps the reader’s value through the queue and reconciles when it lands', async () => {
    const adapter = memoryAdapter();
    const gate = gated({ species: FIXTURE_SPECIES });
    const app = await openSpecies(gate.transport, adapter);
    expect(starred(app)).toBe(false);

    setOnline(gate, false);
    await app.wrapper.find('#favorite').trigger('click');
    await flushPromises();

    expect(starred(app)).toBe(true);
    expect(inDrawer(app)).toBe(true);
    expect(gate.mock.favoriteIds()).toEqual([]);
    await waitFor(() => app.local.status.pending === 1, app.client, 'the queued write');

    setOnline(gate, true);
    await waitFor(() => app.local.status.pending === 0, app.client, 'the drained queue');
    await flushPromises();

    expect(gate.mock.count('SetFavoriteOn')).toBe(1);
    expect(gate.mock.favoriteIds()).toEqual([1]);
    expect(starred(app)).toBe(true);
    expect(inDrawer(app)).toBe(true);
    app.dispose();
  });

  it('replays after a reload without inverting, and the reloaded star agrees with the drawer', async () => {
    const adapter = memoryAdapter();
    const first = gated({ species: FIXTURE_SPECIES });
    const app = await openSpecies(first.transport, adapter);
    setOnline(first, false);
    await app.wrapper.find('#favorite').trigger('click');
    await waitFor(() => app.local.status.pending === 1, app.client, 'the queued write');
    app.dispose();

    const second = gated({ species: FIXTURE_SPECIES });
    setOnline(second, false);
    const reloaded = await openSpecies(second.transport, adapter, true);
    await flushPromises();

    expect(starred(reloaded)).toBe(true);
    expect(inDrawer(reloaded)).toBe(true);
    expect(second.mock.count('SetFavoriteOn')).toBe(0);

    setOnline(second, true);
    await waitFor(() => reloaded.local.status.pending === 0, reloaded.client, 'the drained queue');
    await flushPromises();

    expect(second.mock.count('SetFavoriteOn')).toBe(1);
    expect(second.mock.favoriteIds()).toEqual([1]);
    expect(starred(reloaded)).toBe(true);
    expect(inDrawer(reloaded)).toBe(true);
    reloaded.dispose();
  });
});
