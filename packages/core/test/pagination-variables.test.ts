/**
 * Item 2: a `@paginate` connection must advance against a real endpoint.
 *
 * The compiled `raw` used to freeze the cursor arguments as literals
 * (`moves(first: 1, after: null, last: null, before: null)`), so every page request
 * sent page one. The compiler now binds them to the variables the runtime sends
 * (`cursorHandlers` → `pageRequestVariables`: `{ first, after, last, before }`), so the
 * same document is sent with the page's cursors. This test drives the compiled artifact
 * through the real `cursorHandlers` with a fake transport and asserts the second
 * request carries a non-null `after` in the document it sends.
 *
 * The deleted `src/paginate.ts` helper's own return shape is gone with it; every fact
 * those unit tests pinned is asserted here through the compiled document (`raw`, the
 * evaluated `keyRaw`, `input.fields`/`input.defaults`) and the compiler's `FLM1024`
 * diagnostics, which is where a project can still see it.
 */
import { describe, expect, it } from 'vitest';

import { Client, cursorHandlers, type Artifact, type TransportRequest } from '@flamme/runtime';

import type { IrDocument } from '../src/ir.js';
import { readFixtureSchema } from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';

const PAGED = `query Paged($id: Int!) {
	species(id: $id) {
		id
		moves(first: 1) @paginate(mode: SinglePage, name: "Paged_pagination_variables_test") {
			edges { node { learned_at } }
			pageInfo { hasNextPage hasPreviousPage }
		}
	}
}
`;

/** A field with no arguments at all: every cursor argument has to be injected. */
const BARE = `query Paged($id: Int!) {
	species(id: $id) {
		moves @paginate(mode: SinglePage, name: "Paged_pagination_variables_test") {
			edges { node { learned_at } }
			pageInfo { hasNextPage }
		}
	}
}
`;

/** A schema whose paginated field also takes a non-cursor argument. */
const FILTERED_SCHEMA = `type Query {
	moves(filter: String, first: Int, after: String, last: Int, before: String): MoveConnection!
}
type MoveConnection { edges: [MoveEdge!]! pageInfo: PageInfo! }
type MoveEdge { cursor: String node: Move! }
type Move { id: ID! learned_at: Int }
type PageInfo { endCursor: String hasNextPage: Boolean! hasPreviousPage: Boolean! startCursor: String }
`;

/** Compiles one query against `schema`, through the one compiler there is. */
async function compile(schema: string, text: string): Promise<CompiledFixture> {
  return compileFixture(
    { 'schema.graphql': schema, 'src/Paged.gql': text },
    { include: ['src/**/*.gql'] },
  );
}

/** The same, against the PoC schema. */
async function compilePaged(text = PAGED): Promise<CompiledFixture> {
  return compile(await readFixtureSchema(), text);
}

/** The compiled query `name`, failing with the run's diagnostics when it did not compile. */
function query(compiled: CompiledFixture, name = 'Paged'): IrDocument {
  const document = compiled.documents.find((entry) => entry.name === name);
  if (document === undefined) {
    const reported = compiled.diagnostics
      .map((entry) => `${entry.code}: ${entry.message}`)
      .join('; ');
    throw new Error(`the "${name}" document did not compile (diagnostics: ${reported})`);
  }
  if (document.kind !== 'query') {
    throw new Error(`the "${name}" document compiled as a ${document.kind}, not a query`);
  }
  return document;
}

/** The runtime artifact the emitter would write for `document`, as plain data. */
function runtimeArtifact(document: IrDocument): Artifact<'query', Record<string, unknown>> {
  return {
    name: document.name,
    kind: 'query',
    hash: document.hash,
    raw: document.raw,
    rootType: document.rootType,
    selection: document.selection,
    input: document.input,
    stripVariables: [],
    pluginData: document.pluginData,
    ...(document.refetch === undefined ? {} : { refetch: document.refetch }),
    ...(document.policy === undefined ? {} : { policy: document.policy }),
    ...(document.partial === undefined ? {} : { partial: document.partial }),
  };
}

/** One connection page: one move edge plus the cursors the page cache reads. */
function pagePayload(move: number, cursor: string, hasNextPage: boolean): Record<string, unknown> {
  return {
    species: {
      __typename: 'Species',
      id: 1,
      moves: {
        __typename: 'SpeciesMoveConnection',
        edges: [
          {
            __typename: 'SpeciesMoveEdge',
            cursor,
            node: { __typename: 'SpeciesMove', learned_at: move },
          },
        ],
        pageInfo: {
          __typename: 'PageInfo',
          startCursor: cursor,
          endCursor: cursor,
          hasNextPage,
          hasPreviousPage: false,
        },
      },
    },
  };
}

const declaredQuery = (type: string): string => `query Paged($id: Int!, $after: ${type}) {
	species(id: $id) {
		moves @paginate(mode: SinglePage, name: "Paged_pagination_variables_test") {
			edges { node { learned_at } }
			pageInfo { hasNextPage }
		}
	}
	pokemon(first: 1, after: $after) {
		edges { node { id } }
	}
}
`;

describe('item 2 — @paginate cursors are per-request variables', () => {
  it('binds all four cursor arguments for a field with no arguments at all', async () => {
    const compiled = await compilePaged(BARE);
    try {
      expect(compiled.diagnostics).toEqual([]);
      const document = query(compiled);
      // every cursor argument is bound to the variable of the same name, in canonical order
      expect(document.raw).toContain('moves(first: $first, after: $after, last: $last, before: $before)');
      expect(document.raw).toContain(
        'query Paged($id: Int!, $first: Int, $after: String, $last: Int, $before: String)',
      );
      // the evaluated cache key carries the same binding
      expect(document.selection.fields?.['species']?.selection?.fields?.['moves']?.keyRaw).toBe(
        'moves(first: $first, after: $after, last: $last, before: $before)',
      );
      // nothing was written as a literal, so no injected variable has a default
      expect(document.raw).not.toContain('$first: Int =');
      expect(document.input.defaults).toEqual({});
      expect(document.input.fields).toMatchObject({
        id: 'Int!',
        first: 'Int',
        after: 'String',
        last: 'Int',
        before: 'String',
      });
    } finally {
      await compiled.dispose();
    }
  });

  it('keeps a user-written binding and a literal, and binds only the missing arguments', async () => {
    const compiled = await compile(
      FILTERED_SCHEMA,
      `query Paged($limit: Int) {
	moves(filter: "x", first: $limit) @paginate(mode: SinglePage, name: "Filtered_pagination_variables_test") {
		edges { node { id } }
		pageInfo { hasNextPage }
	}
}
`,
    );
    try {
      expect(compiled.diagnostics).toEqual([]);
      const document = query(compiled);
      // the user's unrelated literal and own `$limit` binding are kept; only the absent
      // cursor arguments are bound
      expect(document.raw).toContain(
        'moves(filter: "x", first: $limit, after: $after, last: $last, before: $before)',
      );
      expect(document.raw).toContain(
        'query Paged($limit: Int, $after: String, $last: Int, $before: String)',
      );
      expect(document.raw).not.toContain('$first');
      expect(document.input.defaults).toEqual({});
    } finally {
      await compiled.dispose();
    }
  });

  it('reuses a declared cursor variable of a compatible type and rejects an incompatible one', async () => {
    // `$after` is used by another field, so the document itself is legal and the only
    // question left is whether the cursor binding may reuse the declared type. `String`
    // and the non-null `String!` are both what `after: String` accepts.
    for (const type of ['String', 'String!']) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one fixture per declared type
      const compatible = await compilePaged(declaredQuery(type));
      try {
        expect(compatible.diagnostics).toEqual([]);
        // the user's declaration is reused rather than shadowed by an injected one
        expect(query(compatible).raw).toContain(`query Paged($id: Int!, $after: ${type},`);
        expect(query(compatible).raw).toContain(
          'moves(first: $first, after: $after, last: $last, before: $before)',
        );
      } finally {
        // oxlint-disable-next-line eslint/no-await-in-loop -- one fixture per declared type
        await compatible.dispose();
      }
    }

    // `Int` where the cursor sends a `String` is an error, not a silently rebound variable
    const conflict = await compilePaged(`query Paged($after: Int) {
	species(id: 1) {
		moves @paginate(mode: SinglePage, name: "Paged_pagination_variables_test") {
			edges { node { learned_at } }
			pageInfo { hasNextPage }
		}
	}
	speciesList(limit: $after) { id }
}
`);
    try {
      const found = conflict.diagnostics.filter((entry) => entry.code === 'FLM1024');
      expect(found).toHaveLength(1);
      expect(found[0]?.severity).toBe('error');
      expect(found[0]?.message).toContain('Cannot bind the cursor variable "$after"');
      expect(found[0]?.message).toContain('declares it as Int');
      expect(found[0]?.message).toContain('@paginate sends String');
      expect(found[0]?.location.file).toBe('src/Paged.gql');
    } finally {
      await conflict.dispose();
    }
  });

  it('compiles the cursor arguments as variables with the literals as their defaults', async () => {
    const compiled = await compilePaged();
    try {
      expect(query(compiled).raw).toContain(
        'query Paged($id: Int!, $first: Int = 1, $after: String, $last: Int, $before: String)',
      );
      expect(query(compiled).raw).toContain(
        'moves(first: $first, after: $after, last: $last, before: $before)',
      );
      expect(query(compiled).raw).not.toContain('after: null');
      expect(
        query(compiled).selection.fields?.['species']?.selection?.fields?.['moves']?.keyRaw,
      ).toBe('moves(first: $first, after: $after, last: $last, before: $before)');
      // the evaluated cache key is unchanged: the literal survives as `$first`'s default
      expect(query(compiled).input.defaults).toEqual({ first: 1 });
      expect(query(compiled).input.fields).toMatchObject({
        id: 'Int!',
        first: 'Int',
        after: 'String',
        last: 'Int',
        before: 'String',
      });
    } finally {
      await compiled.dispose();
    }
  });

  it('leaves a user-written cursor variable alone and binds the missing arguments', async () => {
    const compiled = await compilePaged(`query Paged($id: Int!, $limit: Int) {
	species(id: $id) {
		moves(first: $limit) @paginate(mode: SinglePage, name: "Paged_pagination_variables_test") {
			edges { node { learned_at } }
			pageInfo { hasNextPage }
		}
	}
}
`);
    try {
      // `$limit` stays the user's binding; `after`/`last`/`before` are injected, so the
      // evaluated key still carries all four cursor arguments in canonical order (§7.3)
      expect(query(compiled).raw).toContain(
        'moves(first: $limit, after: $after, last: $last, before: $before)',
      );
      expect(query(compiled).raw).toContain('query Paged($id: Int!, $limit: Int, $after: String');
      expect(query(compiled).input.defaults).toEqual({});
    } finally {
      await compiled.dispose();
    }
  });

  it('sends page two with a non-null `after` through cursorHandlers', async () => {
    const compiled = await compilePaged();
    const requests: TransportRequest[] = [];
    const client = new Client({
      fetch: async (request) => {
        requests.push(request);
        const after = request.variables['after'];
        return {
          data:
            typeof after === 'string'
              ? pagePayload(2, 'cursor-2', false)
              : pagePayload(1, 'cursor-1', true),
        };
      },
    });
    try {
      const handle = runtimeArtifact(query(compiled));
      // page one: the document's own request, cursors absent so `$after`/`$last`/`$before` are null
      const first = await client.query(handle, { variables: { id: 1 }, policy: 'NetworkOnly' });
      expect(requests).toHaveLength(1);
      expect(requests[0]?.query).toContain('moves(first: $first, after: $after');
      expect(requests[0]?.variables).not.toHaveProperty('after');

      // page two: cursorHandlers merges the page's cursors into the variables
      await cursorHandlers(handle, client).loadNextPage(first.variables ?? { id: 1 });
      expect(requests).toHaveLength(2);
      expect(requests[1]?.variables).toMatchObject({
        id: 1,
        first: 1,
        after: 'cursor-1',
        last: null,
        before: null,
      });
      // the same document text goes over the wire; only the variables differ
      expect(requests[1]?.query).toBe(requests[0]?.query);
      expect(requests[1]?.variables['after']).toBe('cursor-1');
    } finally {
      await compiled.dispose();
      client.dispose();
    }
  });
});
