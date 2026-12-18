/**
 * A queued write is sent and written with the variables the client's own `mutate` would use: the
 * operation's defaults, the synthesized variables of fragment defaults (§7.15) and only the variables
 * the printed operation declares, while the queue keeps the variables as the caller passed them.
 */
import { describe, expect, it } from 'vitest';

import { createClient, type Artifact, type TransportRequest } from '@flamme-graphql/runtime';

import { createLocalFirst, DEFAULT_KEY } from '../src/index.js';
import { recordingAdapter } from './helpers.js';

const STAND_IN = 'fmt__or_SpeciesName_format';

/** `mutation Rename($id: Int! = 1, $fmt: Fmt) { rename(id: $id) { id ...SpeciesName(format: $fmt) } }`, compiled. */
function renameArtifact(): Artifact<'mutation'> {
  return {
    name: 'Rename',
    kind: 'mutation',
    hash: 'rename-hash',
    raw: `mutation Rename($id: Int! = 1, $${STAND_IN}: Fmt = Display) { rename(id: $id) { __typename id ...SpeciesName_x } } fragment SpeciesName_x on Species { __typename name(format: $${STAND_IN}) }`,
    rootType: 'Mutation',
    selection: {
      fields: {
        rename: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'rename(id: $id)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: {
                type: 'String',
                modifiers: 'String!',
                keyRaw: '__typename',
                visible: true,
              },
              id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
              name: { type: 'String', modifiers: 'String!', keyRaw: `name(format: $${STAND_IN})` },
            },
          },
        },
      },
    },
    stripVariables: ['fmt'],
    pluginData: {},
    input: {
      fields: { id: 'Int!', fmt: 'Fmt' },
      types: {},
      defaults: { id: 1, [STAND_IN]: 'Display' },
      runtimeScalars: {},
      derived: { [STAND_IN]: 'fmt' },
    },
  };
}

/** `query Slug { species(id: 1) { id name(format: Slug) } }`, compiled. */
function slugArtifact(): Artifact<'query'> {
  return {
    name: 'Slug',
    kind: 'query',
    hash: 'slug-hash',
    raw: 'query Slug { species(id: 1) { __typename id name(format: Slug) } }',
    rootType: 'Query',
    selection: {
      fields: {
        species: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'species(id: 1)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: {
                type: 'String',
                modifiers: 'String!',
                keyRaw: '__typename',
                visible: true,
              },
              id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
              name: {
                type: 'String',
                modifiers: 'String!',
                keyRaw: 'name(format: "Slug")',
                visible: true,
              },
            },
          },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
    input: { fields: {}, types: {}, defaults: {}, runtimeScalars: {} },
  };
}

describe('a queued write', () => {
  it('is sent and written with the marshalled variables, and stored with the caller’s', async () => {
    const requests: TransportRequest[] = [];
    let online = false;
    const client = createClient({
      defaultKeys: ['id'],
      fetch: async (request: TransportRequest) => {
        requests.push(request);
        if (request.operationName === 'Slug') {
          return { data: { species: { __typename: 'Species', id: 1, name: 'old-slug' } } };
        }
        const format = String(request.variables[STAND_IN]);
        return { data: { rename: { __typename: 'Species', id: 1, name: `new-${format}` } } };
      },
    });
    const adapter = recordingAdapter();
    const local = createLocalFirst({
      client,
      adapter,
      online: () => online,
      schedule: () => () => undefined,
      persist: {
        schedule: (run) => {
          run();
          return () => undefined;
        },
      },
      events: null,
      locks: null,
      channel: null,
    });
    online = true;
    await client.query(slugArtifact(), { variables: {} });
    online = false;
    const slugName = (): unknown => {
      const data: unknown = client.readQuery(slugArtifact(), {}).data;
      const species: unknown =
        typeof data === 'object' && data !== null ? Reflect.get(data, 'species') : null;
      return typeof species === 'object' && species !== null
        ? Reflect.get(species, 'name')
        : undefined;
    };

    await local.mutate(renameArtifact(), {
      variables: { fmt: 'Slug' },
      optimistic: { rename: { __typename: 'Species', id: 1, name: 'optimistic' } },
    });
    expect(slugName()).toBe('optimistic');
    await local.persist();
    const stored: unknown = JSON.parse(adapter.read(DEFAULT_KEY) ?? '{}');
    expect(stored).toMatchObject({ queue: [{ variables: { fmt: 'Slug' } }] });

    online = true;
    await local.flush();

    expect(requests.at(-1)?.variables).toEqual({ id: 1, [STAND_IN]: 'Slug' });
    expect(local.status.pending).toBe(0);
    expect(slugName()).toBe('new-Slug');
    local.dispose();
    client.dispose();
  });
});
