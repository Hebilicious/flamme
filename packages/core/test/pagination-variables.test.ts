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
 */
import { Kind } from 'graphql';
import { describe, expect, it } from 'vitest';

import { Client, cursorHandlers, type Artifact, type TransportRequest } from '@flamme/runtime';

import { resolveConfig } from '../src/config.js';
import { extractProject } from '../src/extract.js';
import { buildIr, type IrDocument } from '../src/ir.js';
import { CURSOR_ARGUMENTS, cursorArgumentPlan, cursorTypeCompatible } from '../src/paginate.js';
import { loadSchema } from '../src/schema.js';
import { prepareProject } from '../src/validate.js';
import { createFixtureProject, readFixtureSchema } from './fixtures.js';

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

/** Compiles one document against the PoC schema and returns its IR. */
async function compilePaged(
  text = PAGED,
  name = 'Paged',
): Promise<{ readonly artifact: IrDocument; dispose(): Promise<void> }> {
  const project = await createFixtureProject({
    'schema.graphql': await readFixtureSchema(),
    'src/Paged.gql': text,
  });
  const config = resolveConfig(
    { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
    project.root,
  );
  const schema = await loadSchema(config, {
    scalars: config.scalars,
    types: config.types,
    defaultKeys: config.defaultKeys,
  });
  const extracted = await extractProject(config);
  const index = prepareProject({ config, schema, documents: extracted.documents }).index;
  const artifact = extracted.documents
    .map((document) => buildIr(document, index, schema, config))
    .find((entry) => entry.name === name);
  if (artifact === undefined || artifact.kind !== 'query') {
    throw new Error(`the ${name} query did not compile`);
  }
  return { artifact, dispose: () => project.dispose() };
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

describe('item 2 — @paginate cursors are per-request variables', () => {
  it('plans all four cursor arguments for a field with no arguments at all', () => {
    const plan = cursorArgumentPlan({ kind: Kind.FIELD, name: { kind: Kind.NAME, value: 'moves' } });
    expect(plan.args).toEqual(['first: $first', 'after: $after', 'last: $last', 'before: $before']);
    expect(plan.variables.map((entry) => entry.name)).toEqual([...CURSOR_ARGUMENTS]);
    expect(plan.variables.every((entry) => entry.defaultValue === undefined)).toBe(true);
  });

  it('keeps a user-written cursor variable and binds only the missing arguments', () => {
    const plan = cursorArgumentPlan({
      kind: Kind.FIELD,
      name: { kind: Kind.NAME, value: 'moves' },
      arguments: [
        {
          kind: Kind.ARGUMENT,
          name: { kind: Kind.NAME, value: 'filter' },
          value: { kind: Kind.STRING, value: 'x' },
        },
        {
          kind: Kind.ARGUMENT,
          name: { kind: Kind.NAME, value: 'first' },
          value: { kind: Kind.VARIABLE, name: { kind: Kind.NAME, value: 'limit' } },
        },
      ],
    });
    expect(plan.args).toEqual([
      'filter: "x"',
      'first: $limit',
      'after: $after',
      'last: $last',
      'before: $before',
    ]);
    expect(plan.variables.map((entry) => entry.name)).toEqual(['after', 'last', 'before']);
    expect(cursorTypeCompatible('String', 'String')).toBe(true);
    expect(cursorTypeCompatible('String!', 'String')).toBe(true);
    expect(cursorTypeCompatible('Int', 'String')).toBe(false);
  });

  it('compiles the cursor arguments as variables with the literals as their defaults', async () => {
    const compiled = await compilePaged();
    try {
      expect(compiled.artifact.raw).toContain(
        'query Paged($id: Int!, $first: Int = 1, $after: String, $last: Int, $before: String)',
      );
      expect(compiled.artifact.raw).toContain(
        'moves(first: $first, after: $after, last: $last, before: $before)',
      );
      expect(compiled.artifact.raw).not.toContain('after: null');
      expect(
        compiled.artifact.selection.fields?.['species']?.selection?.fields?.['moves']?.keyRaw,
      ).toBe('moves(first: $first, after: $after, last: $last, before: $before)');
      // the evaluated cache key is unchanged: the literal survives as `$first`'s default
      expect(compiled.artifact.input.defaults).toEqual({ first: 1 });
      expect(compiled.artifact.input.fields).toMatchObject({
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
      expect(compiled.artifact.raw).toContain(
        'moves(first: $limit, after: $after, last: $last, before: $before)',
      );
      expect(compiled.artifact.raw).toContain('query Paged($id: Int!, $limit: Int, $after: String');
      expect(compiled.artifact.input.defaults).toEqual({});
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
      const handle = runtimeArtifact(compiled.artifact);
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
