import { describe, expect, it } from 'vitest';

import { createFetchGraphqlHandler } from '../server/worker-handler.js';
import { loadTypeDefs } from '../server/schema.js';
import worker from '../src/worker.js';

describe('pokedex Cloudflare Worker', () => {
  it('answers GraphQL POST and GET queries at /graphql', async () => {
    const post = await worker.fetch(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: 'query ById($id: Int!) { species(id: $id) { id name } }',
          operationName: 'ById',
          variables: { id: 1 },
        }),
      }),
    );

    expect(post.status).toBe(200);
    expect(await post.json()).toEqual({ data: { species: { id: 1, name: 'Bulbasaur' } } });

    const get = await worker.fetch(
      new Request(
        'https://flamme-pokedex.hebilicious.workers.dev/graphql?' +
          new URLSearchParams({
            query: 'query ById($id: Int!) { species(id: $id) { id name } }',
            operationName: 'ById',
            variables: JSON.stringify({ id: 4 }),
          }).toString(),
      ),
    );
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual({ data: { species: { id: 4, name: 'Charmander' } } });
  });

  it('answers OPTIONS preflight and rejects unsupported methods and malformed requests', async () => {
    const preflight = await worker.fetch(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'OPTIONS',
      }),
    );
    expect(preflight.status).toBe(204);

    const unsupported = await worker.fetch(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', { method: 'PUT' }),
    );
    expect(unsupported.status).toBe(405);

    const badJson = await worker.fetch(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'POST',
        body: '{invalid',
      }),
    );
    expect(badJson.status).toBe(400);

    const arrayBody = await worker.fetch(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'POST',
        body: '[]',
      }),
    );
    expect(arrayBody.status).toBe(400);

    const badVars = await worker.fetch(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'POST',
        body: JSON.stringify({ query: '{ speciesCount }', variables: '[]' }),
      }),
    );
    expect(badVars.status).toBe(400);

    const badObjVars = await worker.fetch(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'POST',
        body: JSON.stringify({ query: '{ speciesCount }', variables: [] }),
      }),
    );
    expect(badObjVars.status).toBe(400);

    const missingQuery = await worker.fetch(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    );
    expect(missingQuery.status).toBe(400);

    const badSyntax = await worker.fetch(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'POST',
        body: JSON.stringify({ query: 'query {' }),
      }),
    );
    expect(badSyntax.status).toBe(400);

    const invalidField = await worker.fetch(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'POST',
        body: JSON.stringify({ query: '{ nopeField }' }),
      }),
    );
    expect(invalidField.status).toBe(400);

    const badGetVars = await worker.fetch(
      new Request(
        'https://flamme-pokedex.hebilicious.workers.dev/graphql?query={speciesCount}&variables=not-json',
      ),
    );
    expect(badGetVars.status).toBe(400);
  });

  it('streams @defer and @stream patches over multipart/mixed when requested', async () => {
    const handler = createFetchGraphqlHandler({ typeDefs: loadTypeDefs(), deferDelayMs: 0 });
    const response = await handler(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'multipart/mixed; deferSpec=20220824, application/json',
        },
        body: JSON.stringify({
          query:
            'query DeferredSpecies { species(id: 1) { id ... @defer(label: "evo") { name } evolution_chain @stream(initialCount: 1, label: "chain") { id name } } }',
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('multipart/mixed');
    const text = await response.text();
    expect(text).toContain('"hasNext":true');
    expect(text).toContain('"label":"evo"');
    expect(text).toContain('"name":"Bulbasaur"');
  });

  it('supports idempotent mutation receipts and replayOnly refusals', async () => {
    const handler = createFetchGraphqlHandler({ typeDefs: loadTypeDefs(), deferDelayMs: 0 });
    const mutation =
      'mutation Fav { setFavorite(id: 1, favorite: true) { species { id favorite } } }';

    const first = await handler(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: mutation,
          extensions: { idempotencyKey: 'worker-fav-1' },
        }),
      }),
    );
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      data: { setFavorite: { species: { id: 1, favorite: true } } },
    });

    const replay = await handler(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: mutation,
          extensions: { idempotencyKey: 'worker-fav-1', replayOnly: true },
        }),
      }),
    );
    expect(replay.status).toBe(200);

    const missing = await handler(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: mutation,
          extensions: { idempotencyKey: 'never-seen-key', replayOnly: true },
        }),
      }),
    );
    expect(missing.status).toBe(404);
  });

  it('delegates non-GraphQL requests to ASSETS and returns 404 when unbound', async () => {
    const unbound = await worker.fetch(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/'),
    );
    expect(unbound.status).toBe(404);

    const bound = await worker.fetch(
      new Request('https://flamme-pokedex.hebilicious.workers.dev/25'),
      {
        ASSETS: {
          fetch: async () => new Response('<html>pokedex</html>', { status: 200 }),
        },
      },
    );
    expect(bound.status).toBe(200);
    expect(await bound.text()).toBe('<html>pokedex</html>');
  });
});
