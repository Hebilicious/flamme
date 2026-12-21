import { expect, it } from 'vitest';
import { createClient, createSSRClient } from '../../src/core.js';
import {
  Cache,
  SnapshotScopeMismatchError,
  type Artifact,
  type FragmentReference,
} from '../../src/index.js';
import { createMockTransport } from '../helpers/mockTransport.js';
import { favoritesArtifact, toggleFavoriteArtifact } from './fixture.js';

const nameField = { type: 'String', modifiers: 'String!', keyRaw: 'name' };
const species = {
  type: 'Species',
  modifiers: 'Species!',
  keyRaw: 'species(id: $id)',
  visible: true,
  selection: {
    fields: { id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id' }, name: nameField },
    fragments: { Label: { arguments: {} } },
  },
};
const label: Artifact<'fragment', { name: string }> = {
  name: 'Label',
  kind: 'fragment',
  hash: 'label',
  rootType: 'Species',
  raw: 'fragment Label on Species { name }',
  selection: { fields: { name: { ...nameField, visible: true } } },
  pluginData: {},
  stripVariables: [],
};
const query: Artifact<'query', { species: { ' $fragments': { Label: FragmentReference } } }> = {
  name: 'Get',
  kind: 'query',
  hash: 'get',
  rootType: 'Query',
  raw: 'query Get($id: ID!) { species(id: $id) { id ...Label } } fragment Label on Species { name }',
  selection: { fields: { species } },
  pluginData: {},
  stripVariables: [],
};
const mutation: Artifact<'mutation'> = {
  name: 'Edit',
  kind: 'mutation',
  hash: 'edit',
  rootType: 'Mutation',
  raw: 'mutation Edit($id: ID!, $name: String!) { edit(id: $id, name: $name) { id name } }',
  selection: {
    fields: {
      edit: {
        ...species,
        keyRaw: 'edit(id: $id, name: $name)',
        selection: {
          fields: { ...species.selection.fields, name: { ...nameField, visible: true } },
        },
      },
    },
  },
  pluginData: {},
  stripVariables: [],
};
const reference = { parent: 'Species:1', variables: {} };

it('restores masked queries across both clients and leaves the transport idle on a cache hit', async () => {
  const mock = createMockTransport();
  const config = { fetch: mock.fetch, scope: 'garden' };
  const server = createSSRClient(config);
  mock.respond('Get', ({ variables }) => ({
    data: { species: { id: variables['id'], name: 'Fern' } },
  }));
  await server.query(query, { variables: { id: 1 } });
  await server.query(query, { variables: { id: 2 } });
  const full = new Cache({ scope: 'garden' });
  full.hydrateJSON(server.serializeJSON());
  expect(full.serialize()).toEqual(server.serialize());
  const browser = createSSRClient(config, JSON.stringify(full.serialize()));
  const { data } = await browser.query(query, { variables: { id: 1 } });
  expect(data?.species).toEqual({ ' $fragments': { Label: reference } });
  expect(browser.readFragment(label, data?.species[' $fragments'].Label).data).toEqual({
    name: 'Fern',
  });
  expect((await browser.query(query, { variables: { id: 3 }, policy: 'CacheOnly' })).partial).toBe(
    true,
  );
  expect(mock.requests.map((r) => r.variables)).toEqual([{ id: 1 }, { id: 2 }]);
  expect(() => createSSRClient({ ...config, scope: 'sea' }, server.serializeJSON())).toThrow(
    SnapshotScopeMismatchError,
  );
});

it('keeps the later optimistic edit visible when an earlier confirmation arrives and restores confirmed values on rejection', async () => {
  const mock = createMockTransport();
  const client = createSSRClient({ fetch: mock.fetch });
  const updates: unknown[] = [];
  const stop = client.subscribeFragment(label, reference, (message) => {
    if (message.kind === 'update') updates.push(message.data);
  });
  const edit = (name: string) =>
    client.mutate(mutation, {
      variables: { id: 1, name },
      optimistic: { edit: { id: 1, name } },
    });
  const first = edit('Draft');
  const second = edit('Revised');
  expect(client.readFragment(label, reference).data).toEqual({ name: 'Revised' });
  expect(client.serialize().records).toEqual({});
  mock.respond('Edit', { data: { edit: { id: 1, name: 'Confirmed' } } });
  await first;
  expect(client.readFragment(label, reference).data).toEqual({ name: 'Revised' });
  expect(client.serialize().records['Species:1']).toEqual({ id: 1, name: 'Confirmed' });
  mock.respond('Edit', { errors: [{ message: 'Rejected' }] });
  expect((await second).errors).toEqual([{ message: 'Rejected' }]);
  expect(client.readFragment(label, reference)).toMatchObject({
    data: { name: 'Confirmed' },
    stale: true,
  });
  stop();
  mock.respond('Edit', { fail: 'network' });
  expect((await edit('Offline')).errors?.[0]).toBeInstanceOf(Error);
  expect(client.readFragment(label, reference).data).toEqual({ name: 'Confirmed' });
  expect(updates).toEqual([{ name: 'Revised' }, { name: 'Confirmed' }]);
});

it('rejects unsupported list metadata before dispatch or a speculative cache write', async () => {
  const mock = createMockTransport();
  const client = createClient({ fetch: mock.fetch });
  await expect(client.query(favoritesArtifact())).rejects.toThrow('@flamme-graphql/runtime');
  await expect(
    client.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: {} }),
  ).rejects.toThrow('@flamme-graphql/runtime');
  expect(mock.requests).toEqual([]);
});

it('rejects snapshots carrying @list metadata on hydration', () => {
  const mock = createMockTransport();
  const base = createSSRClient({ fetch: mock.fetch }).serialize();
  const withList = JSON.stringify({
    ...base,
    lists: { 'Favorites|{}': ['Species:1'] },
  });
  expect(() => createSSRClient({ fetch: mock.fetch }, withList)).toThrow(/list/i);
});
