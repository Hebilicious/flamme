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
import { FIXTURE_SPECIES, createMockTransport } from './helpers/mock-transport.js';

/** The species page's dex number, as rendered. */
function dexOf(app: Awaited<ReturnType<typeof mountApp>>): string {
  return app.wrapper.find('[data-testid="dex-number"]').text();
}

describe('a hand-written route beside the generated table', () => {
  it('redirects a path the file tree does not have onto the generated page', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const app = await mountApp({ transport: mock.transport, path: '/pokemon/2' });

    // the navigation landed on the page record the redirect names, and the page rendered its own
    // loader's read: one `Info` request, issued by the record the redirect resolved onto
    await waitFor(() => dexOf(app) === '2', app.client);
    expect(app.router.currentRoute.value.path).toBe('/2');
    expect(app.router.currentRoute.value.name).toBe('[[id]]');
    expect(mock.count('Info')).toBe(1);

    app.dispose();
  });

  it('composes the hand-written record with the generated table, under the generated layout', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const app = await mountApp({ transport: mock.transport, path: '/1' });

    // every generated record is still there, in generated order, and the hand-written one is last
    expect(app.routes.map((route) => route.name)).toEqual([
      '+layout',
      '[[id]]',
      '[[id]]/(types)',
      'legacy-species',
    ]);
    const legacy = app.routes.find((route) => route.name === 'legacy-species');
    expect(legacy?.path).toBe('/pokemon/:id');
    expect(legacy?.parent).toBe('+layout');
    // a redirect record renders nothing, so it carries no component
    expect(legacy?.component).toBeUndefined();

    // the route it stands beside is untouched: `/1` is still the filesystem page
    await waitFor(() => dexOf(app) === '1', app.client);
    expect(mock.count('Info')).toBe(1);

    app.dispose();
  });
});
