/**
 * The compiled proof project: the artifacts the list and pagination proofs drive, and the server
 * answers they are read against.
 *
 * The documents under `apps/docs/fixtures/proof-project/` are compiled by the **real compiler** with
 * the Rust backend (`scripts/proof-fixtures.ts`), and the modules the compiler emitted are what this
 * module imports. Nothing here re-declares a document, and nothing here builds a selection by hand:
 * the two checks read the same artifact a project would ship.
 *
 * The transport below is the server half, and it is deliberately small: each request is answered with
 * a fixed payload written out in the check that needs it, so the claim is about what the client does
 * with a response rather than about how a response was produced.
 */

import type { TransportFn, TransportRequest, TransportResponse } from '@flamme-graphql/runtime';

import FixtureAddItem from './fixtures/artifacts/AddItem.js';
import FixtureItems from './fixtures/artifacts/Items.js';
import FixtureUserFriends from './fixtures/artifacts/UserFriends.js';
import FixtureUserFriendsPagination from './fixtures/artifacts/UserFriends_Pagination_Query.js';
import FixtureViewer from './fixtures/artifacts/Viewer.js';

export {
  FixtureAddItem,
  FixtureItems,
  FixtureUserFriends,
  FixtureUserFriendsPagination,
  FixtureViewer,
};

/** One request the fixture transport answered, for a check that counts them. */
export interface FixtureRequest {
  readonly operationName: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

/** A transport built from a fixed answer per operation, with every request it saw. */
export interface FixtureTransport {
  readonly transport: TransportFn;
  /** Every request, oldest first. */
  requests(): readonly FixtureRequest[];
}

/**
 * A transport that answers each operation from `answers` and records what it was asked.
 *
 * An answer may be a promise, which is how a check holds a request open: an operation with no answer
 * is a mistake in the check rather than a server error, so it rejects with a message naming the
 * operation. A silent `null` would make a failed request look like an empty payload.
 */
export function fixtureTransport(
  answers: Readonly<
    Record<
      string,
      (
        variables: Readonly<Record<string, unknown>>,
      ) => Readonly<Record<string, unknown>> | Promise<Readonly<Record<string, unknown>>>
    >
  >,
): FixtureTransport {
  const requests: FixtureRequest[] = [];
  const transport: TransportFn = async (request: TransportRequest): Promise<TransportResponse> => {
    requests.push({ operationName: request.operationName, variables: request.variables });
    const answer = answers[request.operationName];
    if (answer === undefined) {
      throw new Error(
        `the fixture transport has no answer for ${JSON.stringify(request.operationName)}`,
      );
    }
    return { data: await answer(request.variables) };
  };
  return { transport, requests: () => requests };
}

/** One user as the fixture server sends it: the node shape of a connection page. */
export function fixtureUser(id: string, name: string): Readonly<Record<string, unknown>> {
  return { __typename: 'User', id, name };
}

/** One connection edge, with the cursor a server sends and a node the cache can key. */
export function fixtureEdge(
  cursor: string,
  node: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return { __typename: 'UserEdge', cursor, node };
}

/** A connection page: its edges and the `pageInfo` a page request reads its cursor from. */
export function fixtureConnection(
  edges: readonly Readonly<Record<string, unknown>>[],
  pageInfo: {
    readonly startCursor: string | null;
    readonly endCursor: string | null;
    readonly hasNextPage: boolean;
    readonly hasPreviousPage: boolean;
  },
): Readonly<Record<string, unknown>> {
  return { __typename: 'UserConnection', edges, pageInfo: { __typename: 'PageInfo', ...pageInfo } };
}
