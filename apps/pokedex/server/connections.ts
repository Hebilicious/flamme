/**
 * Relay-style cursor pagination over arrays.
 *
 * Independent implementation written for this fixture from the Relay cursor
 * connections specification (opaque cursors, `first`/`after`, `last`/`before`,
 * `hasNextPage`/`hasPreviousPage`); no third-party source was copied. A cursor
 * is the base64 encoding of `offset:<zero-based index>`, which is opaque to
 * clients and round-trips through `first: 1` paging.
 */
import { Buffer } from 'node:buffer';

export interface ConnectionArgs {
  after?: string | null;
  before?: string | null;
  first?: number | null;
  last?: number | null;
}

export interface Edge<TNode> {
  cursor: string;
  node: TNode;
}

export interface Connection<TNode> {
  edges: Edge<TNode>[];
  pageInfo: {
    startCursor: string | null;
    endCursor: string | null;
    hasPreviousPage: boolean;
    hasNextPage: boolean;
  };
}

const CURSOR_PREFIX = 'offset:';

export function encodeCursor(offset: number): string {
  return Buffer.from(`${CURSOR_PREFIX}${offset}`, 'utf8').toString('base64');
}

/** Returns the offset a cursor points at, or `undefined` for a malformed cursor. */
export function decodeCursor(cursor: string): number | undefined {
  const decoded = Buffer.from(cursor, 'base64').toString('utf8');
  if (!decoded.startsWith(CURSOR_PREFIX)) {
    return undefined;
  }
  const offset = Number.parseInt(decoded.slice(CURSOR_PREFIX.length), 10);
  return Number.isInteger(offset) && offset >= 0 ? offset : undefined;
}

/**
 * Slices `items` into a connection. An unknown or malformed cursor is treated
 * as "no cursor", which keeps `first`-only paging working.
 */
export function connectionFromArray<TNode>(
  items: readonly TNode[],
  args: ConnectionArgs,
): Connection<TNode> {
  const { first, last } = args;
  if (typeof first === 'number' && first < 0) {
    throw new Error('Argument "first" must be a non-negative integer');
  }
  if (typeof last === 'number' && last < 0) {
    throw new Error('Argument "last" must be a non-negative integer');
  }

  const length = items.length;
  const afterOffset = typeof args.after === 'string' ? decodeCursor(args.after) : undefined;
  const beforeOffset = typeof args.before === 'string' ? decodeCursor(args.before) : undefined;

  let start = afterOffset === undefined ? 0 : afterOffset + 1;
  let end = beforeOffset === undefined ? length : beforeOffset;
  start = Math.min(Math.max(start, 0), length);
  end = Math.min(Math.max(end, start), length);

  if (typeof first === 'number') {
    end = Math.min(end, start + first);
  }
  if (typeof last === 'number') {
    start = Math.max(start, end - last);
  }

  const edges = items
    .slice(start, end)
    .map((node, index) => ({ cursor: encodeCursor(start + index), node }));
  const firstEdge = edges[0];
  const lastEdge = edges.at(-1);

  return {
    edges,
    pageInfo: {
      startCursor: firstEdge?.cursor ?? null,
      endCursor: lastEdge?.cursor ?? null,
      hasPreviousPage: start > 0,
      hasNextPage: end < length,
    },
  };
}
