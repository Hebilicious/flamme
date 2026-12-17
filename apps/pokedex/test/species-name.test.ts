/**
 * The species nameplate reads **one fragment under two bindings on the same record**: the page's
 * document spreads `SpeciesName` twice, `@as(name: "displayName")` with the default `Display` and
 * `...SpeciesName(format: Slug) @as(name: "slug")`, against the real fixture handler over HTTP.
 *
 * Pinned here: the request sends the two bindings as two aliased clones of the fragment, the screen
 * paints the display name with the slug as its tooltip, and the two readers are independent: a
 * write under the slug binding changes the tooltip and leaves the display name alone.
 */
import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { TransportFn, TransportRequest } from '@flamme-graphql/runtime';
import SpeciesNameDocument from '$flamme/artifacts/SpeciesName';

import { createTransport } from '../src/client.js';
import { createGraphqlHandler } from '../server/handler.js';
import { mountApp, waitFor } from './helpers/app.js';
import { COMPOSED_PAGE_OPERATION } from './helpers/mock-transport.js';

let server: Server;
let endpoint: string;

beforeAll(async () => {
  const handler = createGraphqlHandler();
  server = createServer((request, response) => {
    void handler(request, response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the fixture server did not report a port');
  }
  endpoint = `http://127.0.0.1:${address.port}/graphql`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
});

/** The app's real transport, recording the documents it sends. */
function recordingTransport(): { readonly transport: TransportFn; readonly documents: string[] } {
  const inner = createTransport(endpoint);
  const documents: string[] = [];
  const transport: TransportFn = async (request: TransportRequest, signal) => {
    if (request.operationName === COMPOSED_PAGE_OPERATION) {
      documents.push(request.query);
    }
    return inner(request, signal);
  };
  return { transport, documents };
}

describe('the species nameplate', () => {
  it('paints the display name with the slug as its tooltip, from one fragment bound twice', async () => {
    const fixture = recordingTransport();
    const app = await mountApp({ transport: fixture.transport, path: '/122' });
    const plate = (): string => app.wrapper.find('.nameplate .display').text();
    const slug = (): string | undefined =>
      app.wrapper.find('.nameplate [data-testid="species-name"]').attributes('title');

    await waitFor(() => slug() === 'mr-mime', app.client, 'the slug', 8000);
    expect(plate()).toBe('Mr. Mime');

    const [document] = fixture.documents;
    expect(document?.match(/^fragment SpeciesName_\w{6} on Species/gm)).toHaveLength(2);
    expect(document).toMatch(/name_\w{6}: name\(format: Slug\)/);
    expect(document).toMatch(/name_\w{6}: name\(format: Display\)/);

    app.client.cache.write({
      selection: SpeciesNameDocument.selection,
      parent: 'Species:122',
      data: { __typename: 'Species', name: 'mister-mime' },
      variables: { format: 'Slug' },
    });
    await waitFor(() => slug() === 'mister-mime', app.client, 'the written slug', 8000);
    expect(plate()).toBe('Mr. Mime');
    app.dispose();
  });
});
