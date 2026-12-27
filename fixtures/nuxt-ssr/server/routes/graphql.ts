/**
 * The catalog, served at `/graphql` as a Nitro route. The route reads the request with h3 because a
 * server render reaches it through Nitro's in-process fetch, which carries the body on the event.
 * The SDL is bundled with the route, so a built server needs no source tree to read it from.
 *
 * When a client sends a `@defer` query with `accept: multipart/mixed`, the route streams the
 * initial product payload immediately and emits the deferred `details` incremental chunk once
 * {@link waitDeferGate} opens (or cancels cleanly on request abort).
 */
import { GraphQLError, buildSchema, execute, parse, validate } from 'graphql';
import { defineEventHandler, getRequestHeader, readBody, setResponseStatus } from 'nitro/h3';

import { catalog } from '../catalog';
import { waitDeferGate } from '../defer-gate';
import schemaFile from 'raw:../schema.graphql';

const typeDefs = typeof schemaFile === 'string' ? schemaFile : new TextDecoder().decode(schemaFile);
const schema = buildSchema(typeDefs);

/** A plain JSON object, as a request body's `variables` must be. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function encodeMultipartChunk(payload: unknown): Uint8Array {
  const json = JSON.stringify(payload);
  return new TextEncoder().encode(`\r\n---\r\nContent-Type: application/json\r\n\r\n${json}`);
}

/**
 * Creates a gated `multipart/mixed` response with explicit `'open' | 'closed'` stream lifecycle so
 * abort/cancel never races `controller.close()`.
 */
function createGatedMultipartResponse(
  initialPayload: unknown,
  followupPayload: (() => unknown) | null,
  signal: AbortSignal | undefined,
): Response {
  const cancelController = new AbortController();
  const forwardAbort = (): void => {
    cancelController.abort(signal?.reason);
  };
  if (signal?.aborted === true) {
    forwardAbort();
  } else {
    signal?.addEventListener('abort', forwardAbort, { once: true });
  }
  const encoder = new TextEncoder();
  let state: 'open' | 'closed' = 'open';
  const isClosed = (): boolean => state === 'closed';
  const closeOnce = (controller?: ReadableStreamDefaultController<Uint8Array>): void => {
    if (isClosed()) {
      return;
    }
    state = 'closed';
    signal?.removeEventListener('abort', forwardAbort);
    controller?.close();
  };
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        if (isClosed() || cancelController.signal.aborted) {
          closeOnce(controller);
          return;
        }
        controller.enqueue(encodeMultipartChunk(initialPayload));
        if (followupPayload === null) {
          controller.enqueue(encoder.encode('\r\n-----\r\n'));
          closeOnce(controller);
          return;
        }
        const proceed = await waitDeferGate(cancelController.signal);
        if (!proceed || isClosed() || cancelController.signal.aborted) {
          closeOnce(controller);
          return;
        }
        controller.enqueue(encodeMultipartChunk(followupPayload()));
        controller.enqueue(encoder.encode('\r\n-----\r\n'));
        closeOnce(controller);
      } finally {
        signal?.removeEventListener('abort', forwardAbort);
      }
    },
    cancel() {
      cancelController.abort();
      closeOnce();
    },
  });
  return new Response(body, {
    headers: { 'content-type': 'multipart/mixed; boundary="-"' },
  });
}

function streamDeferredProduct(
  variables: Readonly<Record<string, unknown>>,
  signal: AbortSignal | undefined,
): Response {
  const rawId = variables['id'];
  const id = typeof rawId === 'number' ? rawId : Number.NaN;
  const product = Number.isInteger(id) ? catalog.product({ id }) : null;
  if (product === null) {
    return createGatedMultipartResponse({ data: { product: null }, hasNext: false }, null, signal);
  }
  return createGatedMultipartResponse(
    {
      data: {
        product: {
          id: product.id,
          name: product.name,
          sku: product.sku,
        },
      },
      hasNext: true,
    },
    () => ({
      incremental: [
        {
          label: 'details',
          path: ['product'],
          data: { description: product.description },
        },
      ],
      hasNext: false,
    }),
    signal,
  );
}

function streamCategoryProducts(
  variables: Readonly<Record<string, unknown>>,
  signal: AbortSignal | undefined,
): Response {
  const rawCategory = variables['category'];
  const category = typeof rawCategory === 'number' ? rawCategory : 1;
  const all = catalog.products({ category });
  const initial = all.slice(0, 1);
  const rest = all.slice(1);
  return createGatedMultipartResponse(
    {
      data: {
        products: initial.map((item) => ({
          __typename: 'Product',
          id: item.id,
          name: item.name,
        })),
      },
      hasNext: rest.length > 0,
    },
    rest.length === 0
      ? null
      : () => ({
          incremental: [
            {
              label: 'items',
              path: ['products', initial.length],
              items: rest.map((item) => ({
                __typename: 'Product',
                id: item.id,
                name: item.name,
              })),
            },
          ],
          hasNext: false,
        }),
    signal,
  );
}

export default defineEventHandler(async (event) => {
  const body: unknown = await readBody(event);
  const query: unknown = isRecord(body) ? body['query'] : undefined;
  if (typeof query !== 'string') {
    setResponseStatus(event, 400);
    return { errors: [new GraphQLError('The request has no query.')] };
  }
  const variables: unknown = isRecord(body) ? body['variables'] : undefined;
  const accept = getRequestHeader(event, 'accept') ?? '';
  if (query.includes('@defer') && accept.includes('multipart/mixed')) {
    return streamDeferredProduct(isRecord(variables) ? variables : {}, event.req.signal);
  }
  if (query.includes('@stream') && accept.includes('multipart/mixed')) {
    return streamCategoryProducts(isRecord(variables) ? variables : {}, event.req.signal);
  }
  const document = parse(query);
  const errors = validate(schema, document);
  if (errors.length > 0) {
    setResponseStatus(event, 400);
    return { errors };
  }
  const operationName: unknown = isRecord(body) ? body['operationName'] : undefined;
  return execute({
    schema,
    document,
    rootValue: catalog,
    ...(typeof operationName === 'string' ? { operationName } : {}),
    ...(isRecord(variables) ? { variableValues: variables } : {}),
  });
});
