/**
 * The app's **real** transport, against the **real** endpoints.
 *
 * Every other suite replaces the transports with recording ones, which leaves `createTransport`
 * itself untested; these tests close that loop. They also pin the two failure shapes the transport
 * has to report: a non-2xx answer and a body that is not an object are both `HttpError`s carrying the
 * endpoint's status.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { HttpError, type Artifact, type TransportRequest } from '@flamme-graphql/runtime';

import { Chrome } from '$flamme/cms';
import { Product } from '$flamme/shop';

import { createTransport } from '../../src/client.js';
import { cmsHandler } from '../cms.js';
import { shopHandler } from '../shop.js';

const servers: Server[] = [];
let shop = '';
let cms = '';
let failure = '';
let notObject = '';

/** One request as the runtime builds it, from a generated artifact. */
function requestFor(
  artifact: Artifact<'query'> & { readonly name: string; readonly hash: string },
  variables: Record<string, unknown>,
): TransportRequest {
  return {
    query: artifact.raw,
    variables,
    operationName: artifact.name,
    hash: artifact.hash,
    artifact,
  };
}

/** The one request every test sends: the shop page's own document, for product 1. */
const REQUEST = requestFor(Product, { id: '1' });

/** One signal for every call: no test aborts a request. */
const SIGNAL = new AbortController().signal;

/** A promise's rejection, with the reason typed `unknown`: the assertion is the test's. */
async function rejected(work: () => Promise<unknown>): Promise<unknown> {
  try {
    await work();
    return undefined;
  } catch (error) {
    return error;
  }
}

/** Runs one handler (or any middleware) behind a throwaway server and answers its base URL. */
async function listen(
  handler: (request: IncomingMessage, response: ServerResponse) => void | Promise<void>,
): Promise<string> {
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
  failure = await listen((_request, response) => {
    response.statusCode = 503;
    response.end('the shop is closed');
  });
  notObject = await listen((_request, response) => {
    response.statusCode = 200;
    response.setHeader('content-type', 'application/json');
    response.end('"not an object"');
  });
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

describe('the app transport', () => {
  it('posts a shop document to the shop endpoint and answers its data', async () => {
    const response = await createTransport(shop)(REQUEST, SIGNAL);
    expect(response.errors).toBeUndefined();
    expect(response.data).toEqual({
      product: { __typename: 'Product', id: '1', name: 'Desk lamp', price: 4500, inStock: true },
    });
  });

  it('posts a cms document to the cms endpoint and answers its data', async () => {
    const response = await createTransport(cms)(requestFor(Chrome, {}), SIGNAL);
    expect(response.data?.['page']).toEqual({
      __typename: 'Page',
      slug: 'home',
      title: 'Flamme Storefront',
      intro: 'A shop endpoint and a CMS endpoint, read by one screen.',
    });
  });

  it('reports a non-2xx answer as an HttpError carrying the status and the body', async () => {
    const error = await rejected(() => createTransport(failure)(REQUEST, SIGNAL));
    expect(error).toBeInstanceOf(HttpError);
    expect(String(error)).toContain('503');
    expect(error instanceof HttpError ? error.body : undefined).toBe('the shop is closed');
  });

  it('reports a body that is not an object as an HttpError', async () => {
    const error = await rejected(() => createTransport(notObject)(REQUEST, SIGNAL));
    expect(error).toBeInstanceOf(HttpError);
    expect(String(error)).toContain('non-object body');
  });
});
