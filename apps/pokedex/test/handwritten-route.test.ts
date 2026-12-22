/**
 * A hand-written route beside the generated table (`src/routes.ts`).
 *
 * `src/pages/**` is this app's route table, and the one route it cannot express is the legacy URL
 * `/pokemon/:id`: there is no `src/pages/pokemon/[id].vue`, and a redirect needs no page, no
 * document and no component. It is a hand-written {@link FlammeRoute} record passed to
 * `createFlammeRouter` in the `handwritten` option, and it **nests under the generated `+layout`
 * record**, so the composition rules are exercised through the app's own wiring:
 *
 *   - the redirect resolves onto the generated `[[id]]` page, whose loader then issues the request;
 *   - the composed table still carries every generated record, at its generated path;
 *   - the filesystem route beside it (`/1`) renders exactly as it did.
 */
import { describe, expect, it } from 'vitest';

import { mountApp, waitFor } from './helpers/app.js';
import {
  COMPOSED_PAGE_OPERATION,
  FIXTURE_SPECIES,
  countForId,
  createMockTransport,
} from './helpers/mock-transport.js';

/** The species page's dex number, as rendered. */
function dexOf(app: Awaited<ReturnType<typeof mountApp>>): string {
  return app.wrapper.find('[data-testid="dex-number"]').text();
}

describe('a hand-written route beside the generated table', () => {
  it('redirects a path the file tree does not have onto the generated page', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const app = await mountApp({ transport: mock.transport, path: '/pokemon/2' });

    await waitFor(() => dexOf(app) === '2', app.client);
    expect(app.router.currentRoute.value.path).toBe('/2');
    expect(app.router.currentRoute.value.name).toBe('[[id]]');
    expect(app.router.currentRoute.value.matched.map((record) => record.name)).toEqual([
      '+layout',
      '[[id]]',
    ]);
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 2)).toBe(1);
    expect(countForId(mock, 'Info', 2)).toBe(0);

    app.dispose();
  });

  it('opens the National Dex for a URL no page owns', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const app = await mountApp({ transport: mock.transport, path: '/stats/6' });
    expect(app.router.currentRoute.value.fullPath).toBe('/dex');
    expect(app.wrapper.find('[data-testid="dex-filters"]').exists()).toBe(true);
    app.dispose();
  });

  it('composes the hand-written record with the generated table, under the generated layout', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const app = await mountApp({ transport: mock.transport, path: '/1' });

    expect(app.routes.map((route) => route.name)).toEqual([
      '+layout',
      '[[id]]',
      'abilities',
      'dex',
      'items',
      'moves',
      'party',
      'types',
      'legacy-species',
      'unknown',
    ]);
    const legacy = app.routes.find((route) => route.name === 'legacy-species');
    expect(legacy?.path).toBe('/pokemon/:id');
    expect(legacy?.parent).toBe('+layout');
    expect(legacy?.component).toBeUndefined();

    await waitFor(() => dexOf(app) === '1', app.client);
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(countForId(mock, 'Info', 1)).toBe(0);

    app.dispose();
  });
});
