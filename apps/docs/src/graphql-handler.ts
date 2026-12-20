/**
 * Real HTTP GraphQL and GraphQL-over-SSE handler for the documentation server.
 *
 * Served over real HTTP by `scripts/serve.ts` (and reusable directly inside a Cloudflare Worker)
 * so live proofs execute genuine server-side GraphQL queries, mutations, APQ persisted queries,
 * and `text/event-stream` subscriptions with full responses visible in every browser's DevTools
 * Network tab.
 */

import type { Artifact, Variables } from '@flamme-graphql/runtime';
import {
  ApiPackagePage,
  Chrome,
  DocPage,
  ErrorCodePage,
  Home,
  LinkedFrom,
  ProofDefer,
  ProofGated,
  ProofMaskParent,
  ProofParent,
  RecordProofWrite,
} from '$flamme';
import DocRoute_layout_oy84b0 from '$flamme/artifacts/Route_layout_oy84b0';
import DocRoute_slug__zcbseo from '$flamme/artifacts/Route_slug__zcbseo';
import DocRouteapi_reference__pkg__odyb5k from '$flamme/artifacts/Routeapi_reference__pkg__odyb5k';
import DocRouteerrors__code__j3w15z from '$flamme/artifacts/Routeerrors__code__j3w15z';
import DocRouteindex_1pcgrc from '$flamme/artifacts/Routeindex_1pcgrc';

import { createDocsSource, createLocalTransport } from './transport.js';

const OPERATIONS: ReadonlyMap<string, Artifact> = new Map<string, Artifact>([
  ['ApiPackagePage', ApiPackagePage],
  ['Chrome', Chrome],
  ['DocPage', DocPage],
  ['ErrorCodePage', ErrorCodePage],
  ['Home', Home],
  ['LinkedFrom', LinkedFrom],
  ['ProofDefer', ProofDefer],
  ['ProofGated', ProofGated],
  ['ProofMaskParent', ProofMaskParent],
  ['ProofParent', ProofParent],
  ['RecordProofWrite', RecordProofWrite],
  ['Route_layout_oy84b0', DocRoute_layout_oy84b0],
  ['Route_slug__zcbseo', DocRoute_slug__zcbseo],
  ['Routeapi_reference__pkg__odyb5k', DocRouteapi_reference__pkg__odyb5k],
  ['Routeerrors__code__j3w15z', DocRouteerrors__code__j3w15z],
  ['Routeindex_1pcgrc', DocRouteindex_1pcgrc],
]);

const FIXTURE_ITEMS = [
  { __typename: 'Item', id: '1', name: 'Ada', status: 'active' },
  { __typename: 'Item', id: '2', name: 'Bo', status: 'active' },
] as const;

const apqSessions = new Map<string, Map<string, string>>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function jsonResponse(payload: unknown, status = 200): Response {
  const body = JSON.stringify(payload);
  return new Response(body, {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function resolveFixtureOperation(
  operationName: string,
  variables: Variables,
): Record<string, unknown> | null {
  if (operationName === 'Items') {
    return { data: { items: FIXTURE_ITEMS } };
  }
  if (operationName === 'AddItem') {
    const name = typeof variables['name'] === 'string' ? variables['name'] : 'unknown';
    const status = typeof variables['status'] === 'string' ? variables['status'] : 'unknown';
    return {
      data: {
        addItem: {
          __typename: 'ItemPayload',
          item: { __typename: 'Item', id: '3', name, status },
        },
      },
    };
  }
  if (operationName === 'Viewer') {
    return {
      data: {
        viewer: {
          __typename: 'User',
          id: '1',
          name: 'Ada',
          friends: {
            __typename: 'UserConnection',
            edges: [
              {
                __typename: 'UserEdge',
                cursor: 'c1',
                node: { __typename: 'User', id: '2', name: 'Bo' },
              },
              {
                __typename: 'UserEdge',
                cursor: 'c2',
                node: { __typename: 'User', id: '3', name: 'Cy' },
              },
            ],
            pageInfo: {
              __typename: 'PageInfo',
              startCursor: 'c1',
              endCursor: 'c2',
              hasNextPage: true,
              hasPreviousPage: false,
            },
          },
        },
      },
    };
  }
  if (operationName === 'UserFriends_Pagination_Query') {
    return {
      data: {
        node: {
          __typename: 'User',
          id: '1',
          name: 'Ada',
          friends: {
            __typename: 'UserConnection',
            edges: [
              {
                __typename: 'UserEdge',
                cursor: 'c3',
                node: { __typename: 'User', id: '4', name: 'Dev' },
              },
              {
                __typename: 'UserEdge',
                cursor: 'c4',
                node: { __typename: 'User', id: '5', name: 'Eve' },
              },
            ],
            pageInfo: {
              __typename: 'PageInfo',
              startCursor: 'c3',
              endCursor: 'c4',
              hasNextPage: false,
              hasPreviousPage: true,
            },
          },
        },
      },
    };
  }
  return null;
}

/** Handles `GET /api/graphql`, `POST /api/graphql`, and `POST /api/graphql/sse`. */
export async function handleGraphqlRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/api/graphql' && request.method === 'GET') {
    return jsonResponse({ ok: true, endpoint: '/api/graphql' });
  }

  if (url.pathname === '/api/graphql/sse' && request.method === 'POST') {
    let sequence = 11;
    try {
      const parsed: unknown = await request.json();
      if (isRecord(parsed) && isRecord(parsed['variables'])) {
        const raw = parsed['variables']['sequence'];
        if (typeof raw === 'number' && Number.isFinite(raw)) sequence = raw;
      }
    } catch {}
    const events =
      `event: next\ndata: ${JSON.stringify({ data: { proofFrame: { __typename: 'Frame', sequence, title: 'sse frame' } } })}\n\n` +
      'event: complete\ndata: \n\n';
    return new Response(events, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
      },
    });
  }

  if (url.pathname !== '/api/graphql' || request.method !== 'POST') {
    return jsonResponse({ errors: [{ message: 'Method not allowed' }] }, 405);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ errors: [{ message: 'Invalid JSON request body' }] }, 400);
  }
  if (!isRecord(body)) {
    return jsonResponse({ errors: [{ message: 'Request body must be a JSON object' }] }, 400);
  }

  const operationName = typeof body['operationName'] === 'string' ? body['operationName'] : '';
  const queryText = typeof body['query'] === 'string' ? body['query'] : undefined;
  const variables: Variables = isRecord(body['variables']) ? body['variables'] : {};
  const extensions = isRecord(body['extensions']) ? body['extensions'] : undefined;
  const persisted =
    extensions !== undefined && isRecord(extensions['persistedQuery'])
      ? extensions['persistedQuery']
      : undefined;

  if (persisted !== undefined && typeof persisted['sha256Hash'] === 'string') {
    const hash = persisted['sha256Hash'];
    const sessionId = request.headers.get('x-flamme-apq-session') ?? 'default';
    let store = apqSessions.get(sessionId);
    if (store === undefined) {
      if (apqSessions.size > 64) apqSessions.clear();
      store = new Map<string, string>();
      apqSessions.set(sessionId, store);
    }
    if (queryText === undefined) {
      if (!store.has(hash)) {
        return jsonResponse({ errors: [{ message: 'PersistedQueryNotFound' }] });
      }
    } else {
      const actual = await sha256Hex(queryText);
      if (actual !== hash) {
        return jsonResponse({ errors: [{ message: 'PersistedQueryHashMismatch' }] }, 400);
      }
      store.set(hash, queryText);
    }
  }

  const fixturePayload = resolveFixtureOperation(operationName, variables);
  if (fixturePayload !== null) {
    return jsonResponse(fixturePayload);
  }

  const artifact = OPERATIONS.get(operationName);
  if (artifact === undefined) {
    return jsonResponse(
      { errors: [{ message: `Unknown GraphQL operation: ${operationName || '(unnamed)'}` }] },
      400,
    );
  }

  const source = createDocsSource();
  const local = createLocalTransport(source);
  const controller = new AbortController();
  const result = await local(
    {
      operationName: artifact.name,
      query: artifact.raw,
      hash: artifact.hash,
      artifact,
      variables,
    },
    controller.signal,
  );
  const overrideTitle = request.headers.get('x-flamme-override-title');
  if (overrideTitle !== null && operationName === 'ProofParent' && isRecord(result.data)) {
    const page = result.data['page'];
    if (isRecord(page)) {
      return jsonResponse({
        ...result,
        data: {
          ...result.data,
          page: { ...page, title: overrideTitle },
        },
      });
    }
  }
  return jsonResponse(result);
}
