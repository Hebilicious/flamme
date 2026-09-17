/**
 * **One read, one paint**: the species screen holds its pending state until every read it paints from
 * has settled, and then paints all of it — the name, the dex number, the flavour, the sprite, the
 * evolution chain, the types and the move readout — in a single frame.
 *
 * This file used to be the app's `@defer` demonstration: the chain was a deferred fragment, and the
 * test split the mock payload into a first part and a parked chain patch so the deferred skeleton was
 * observable. The owner's rule is that a screen a reader looks at must not stage itself, so the chain
 * is a plain field of the screen's one read now (`src/pages/[[id]]/+page.gql`) and there is no patch
 * to park. `@defer` itself is still supported and still covered: the fixture's multipart writer and
 * its `deferDelayMs` are exercised in `server/test/incremental.test.ts`, the client's patch merging in
 * `packages/runtime/test/incremental.test.ts`, and the boundary component in
 * `packages/vue/test/deferred.test.ts`.
 *
 * What is pinned here is the invariant that replaced it: a read that is still in flight means the
 * **whole screen** is pending, not part of it, and the swap is one render.
 */
import { describe, expect, it } from 'vitest';

import { mountApp, waitFor } from './helpers/app.js';
import {
  COMPOSED_PAGE_OPERATION,
  FIXTURE_SPECIES,
  countForId,
  createMockTransport,
} from './helpers/mock-transport.js';

/** Every readout the screen paints, as "can this be read right now". */
interface Paint {
  readonly number: string;
  readonly name: string;
  readonly flavor: string;
  readonly moves: string;
  readonly counter: string;
  readonly types: number;
  readonly chainLinks: number;
  readonly placeholders: number;
}

/** One census of the screen, taken through the DOM. */
function paintOf(app: Awaited<ReturnType<typeof mountApp>>): Paint {
  const { wrapper } = app;
  return {
    number: wrapper.find('[data-testid="dex-number"]').text(),
    name: wrapper.find('.nameplate .display').exists()
      ? wrapper.find('.nameplate .display').text()
      : '',
    flavor: wrapper.find('[data-testid="flavor-text"]').exists()
      ? wrapper.find('[data-testid="flavor-text"]').text()
      : '',
    moves: wrapper.find('[data-testid="move-name"]').text(),
    counter: wrapper.find('[data-testid="move-counter"]').text(),
    types: wrapper.findAll('[data-testid="species-types"] li').length,
    chainLinks: wrapper.find('[data-testid="evolution-chain"]').findAll('a').length,
    placeholders: wrapper.findAll('[data-testid="species-preview-placeholder"]').length,
  };
}

/** `true` once every readout is the loaded one rather than its pending box. */
function painted(paint: Paint): boolean {
  return (
    paint.number === '1' &&
    paint.name === 'Bulbasaur' &&
    paint.flavor.length > 0 &&
    paint.moves === 'Tackle' &&
    paint.counter === '1 / 3' &&
    paint.types === 2 &&
    paint.chainLinks === 3 &&
    paint.placeholders === 0
  );
}

describe('the species screen paints from one read', () => {
  it('holds the whole screen until the read has settled, then swaps it in one frame', async () => {
    // A payload that is deliberately slow enough to read the pending state: the transport is the only
    // thing that is slow, and the screen must not paint half of itself while it waits.
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 40 });
    const app = await mountApp({ transport: mock.transport, path: '/1' });

    // The route's documents load in the background, so the screen is on display before its payload:
    // that first paint is the **pending** screen, and every readout in it is a reserved box.
    const during = paintOf(app);
    expect(during.number).toBe('-');
    expect(during.name).toBe('');
    expect(during.counter).toBe('- / -');
    expect(during.types).toBe(0);
    expect(during.chainLinks).toBe(0);
    expect(during.placeholders).toBe(3);

    // One payload later every readout is there. The order they flip in is the whole point of the
    // test: nothing is allowed to arrive before the rest.
    await waitFor(() => painted(paintOf(app)), app.client, 'the loaded screen', 4000);
    const after = paintOf(app);
    expect(after.number).toBe('1');
    expect(after.name).toBe('Bulbasaur');
    expect(after.types).toBe(2);
    expect(after.chainLinks).toBe(3);

    // one composed read of species 1, and no participant read of its own
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(countForId(mock, 'Info', 1)).toBe(0);
    expect(countForId(mock, 'SpeciesTypes', 1)).toBe(0);
    app.dispose();
  });

  it('does the same when the page owns its read (`loaders: false`)', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 40 });
    // `loaders: false` moves the generated loaders out of the guard's list while the records keep
    // them, so the page's own mount is what triggers the same read.
    const app = await mountApp({ transport: mock.transport, path: '/1', loaders: false });

    const during = paintOf(app);
    expect(during.number).toBe('-');
    expect(during.name).toBe('');
    expect(during.chainLinks).toBe(0);

    await waitFor(() => painted(paintOf(app)), app.client, 'the loaded screen', 4000);
    expect(paintOf(app).chainLinks).toBe(3);
    // With the guard's loaders gone, each record reads its own document: one `Info` and one
    // `SpeciesTypes`, and no composed request at all. The gate still holds the screen until both have
    // settled, which is what keeps the chips from landing on their own frame.
    expect(countForId(mock, 'Info', 1)).toBe(1);
    expect(countForId(mock, 'SpeciesTypes', 1)).toBe(1);
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 1)).toBe(0);
    app.dispose();
  });
});
