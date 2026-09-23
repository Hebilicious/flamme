/**
 * The two fixture endpoints, driven over a real socket.
 *
 * These tests are what keeps `server/**` honest: the SDL the endpoints serve is the SDL the compiler
 * read, so a product the shop document can select has to come back, a field that belongs to the
 * *other* schema has to be rejected, and a body that is not a GraphQL request has to be a 400.
 */
import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { cmsHandler } from '../cms.js';
import type { GraphqlHandler } from '../handler.js';
import { shopHandler } from '../shop.js';

/** One HTTP answer, as JSON. */
interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

const servers: Server[] = [];
let shop = '';
let cms = '';

/** Narrows an unknown JSON value to a plain object, without a type assertion. */
function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Runs one handler behind a throwaway server and answers its base URL. */
async function listen(handler: GraphqlHandler): Promise<string> {
  const server = createServer((request, response) => {
    void handler(request, response);
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the fixture endpoint did not bind to a port');
  }
  return `http://127.0.0.1:${String(address.port)}`;
}

beforeAll(async () => {
  shop = await listen(shopHandler);
  cms = await listen(cmsHandler);
});

afterAll(async () => {
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => {
            if (error === undefined) {
              resolve();
            } else {
              reject(error);
            }
          });
        }),
    ),
  );
});

/** POSTs one body and reads the JSON answer. */
async function post(endpoint: string, body: unknown): Promise<Answer> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const parsed: unknown = await response.json();
  return { status: response.status, body: isJsonObject(parsed) ? parsed : {} };
}

/** The `data` of an answer, or `{}` when the answer carried none. */
function dataOf(answer: Answer): Record<string, unknown> {
  return isJsonObject(answer.body['data']) ? answer.body['data'] : {};
}

/** The `errors` of an answer, as messages. */
function errorsOf(answer: Answer): readonly string[] {
  const errors = answer.body['errors'];
  if (!Array.isArray(errors)) {
    return [];
  }
  return errors.flatMap((entry) => {
    const message = isJsonObject(entry) ? entry['message'] : undefined;
    return typeof message === 'string' ? [message] : [];
  });
}

describe('the shop endpoint', () => {
  it('answers a product and the catalogue', async () => {
    const one = await post(shop, {
      query: 'query One { product(id: "1") { id name price inStock } }',
    });
    expect(one.status).toBe(200);
    expect(dataOf(one)['product']).toEqual({
      id: '1',
      name: 'Desk lamp',
      price: 4500,
      inStock: true,
    });

    const all = await post(shop, { query: '{ products { id } }' });
    expect(dataOf(all)['products']).toEqual([{ id: '1' }, { id: '2' }, { id: '3' }]);
  });

  it('answers `null` for a product the catalogue does not hold', async () => {
    const answer = await post(shop, { query: '{ product(id: "nope") { id } }' });
    expect(answer.status).toBe(200);
    expect(dataOf(answer)['product']).toBeNull();
  });

  it('runs the stock mutation and the read that follows it', async () => {
    const set = await post(shop, {
      query: 'mutation { setStock(id: "2", inStock: true) { id inStock } }',
    });
    expect(dataOf(set)['setStock']).toEqual({ id: '2', inStock: true });
    const read = await post(shop, { query: '{ product(id: "2") { inStock } }' });
    expect(dataOf(read)['product']).toEqual({ inStock: true });
    // an id the catalogue does not hold: the non-null field reports the null it was given
    const missing = await post(shop, {
      query: 'mutation { setStock(id: "nope", inStock: true) { id } }',
    });
    expect(errorsOf(missing).join(' ')).toContain('setStock');
  });

  it('rejects a document written against the other schema', async () => {
    // `page` is the CMS's field, and the shop schema has never heard of it.
    const answer = await post(shop, { query: '{ page(slug: "home") { title } }' });
    expect(answer.status).toBe(200);
    expect(errorsOf(answer).join(' ')).toContain('page');
  });

  it('answers 400 for a body that is not a GraphQL request', async () => {
    const notJson = await post(shop, 'this is not json');
    expect(notJson.status).toBe(400);
    expect(errorsOf(notJson).join(' ')).toContain('not valid JSON');

    const noQuery = await post(shop, { variables: {} });
    expect(noQuery.status).toBe(400);
    expect(errorsOf(noQuery).join(' ')).toContain('"query" string');

    const badVariables = await post(shop, { query: '{ products { id } }', variables: 'nope' });
    expect(badVariables.status).toBe(400);
    expect(errorsOf(badVariables).join(' ')).toContain('"variables" must be a JSON object');

    const badOperationName = await post(shop, { query: '{ products { id } }', operationName: 7 });
    expect(badOperationName.status).toBe(400);
    expect(errorsOf(badOperationName).join(' ')).toContain('"operationName" must be a string');
  });
});

describe('the cms endpoint', () => {
  it('answers one page by slug, with variables and an operation name', async () => {
    const answer = await post(cms, {
      query: 'query Page($slug: String!) { page(slug: $slug) { slug title intro } }',
      variables: { slug: 'home' },
      operationName: 'Page',
    });
    expect(answer.status).toBe(200);
    expect(dataOf(answer)['page']).toEqual({
      slug: 'home',
      title: 'Flamme Storefront',
      intro: 'A shop endpoint and a CMS endpoint, read by one screen.',
    });
  });

  it('answers `null` for a page the CMS does not hold', async () => {
    const answer = await post(cms, { query: '{ page(slug: "nope") { slug } }' });
    expect(dataOf(answer)['page']).toBeNull();
  });

  it('rejects a document written against the other schema', async () => {
    const answer = await post(cms, { query: '{ product(id: "1") { name } }' });
    expect(answer.status).toBe(200);
    expect(errorsOf(answer).join(' ')).toContain('product');
  });
});
