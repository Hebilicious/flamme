/**
 * C7 (adversarial review §1.1): fields are keyed by **schema field name**, not response key.
 *
 * With `keyRaw` taken from the response key, `title: name` wrote a slot named `title`, so a reader
 * of `name` saw the old value and was never notified, and two documents aliasing *different* fields
 * to the same response key shared one slot. `keyRaw` is now the field name (§3.2), so an aliased
 * write updates and notifies the unaliased reader and the two documents never collide.
 */
import { describe, expect, it } from 'vitest';

import {
  Cache,
  type FieldSpec,
  type SubscriptionSelection,
  type Variables,
} from '../../src/index.js';
import { asRecord } from './assert.js';
import { CONFIG, infoSelection, speciesPayload } from './fixture.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES = 'Species:1';

/** `{ <responseKey>: <schemaField> }`, the selection an aliased document writes to one record. */
function aliasOf(responseKey: string, spec: FieldSpec): SubscriptionSelection {
  return { fields: { [responseKey]: spec } };
}

const NAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true };
const ID: FieldSpec = { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true };

function seeded(): Cache {
  const cache = new Cache(CONFIG);
  cache.write({
    selection: infoSelection,
    data: { species: speciesPayload() },
    variables: VARIABLES,
  });
  return cache;
}

describe('C7 — an alias writes the schema field’s slot (§3.2)', () => {
  it('an aliased write updates and notifies an unaliased reader', () => {
    const cache = seeded();
    const hits: unknown[] = [];
    cache.subscribe({
      key: `${SPECIES}::name`,
      rootType: 'Species',
      selection: { fields: { name: NAME } },
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: (message) => {
        if (message.kind === 'update') {
          hits.push(message.data);
        }
      },
    });
    cache.flush();

    cache.write({
      selection: aliasOf('title', NAME),
      parent: SPECIES,
      data: { __typename: 'Species', id: 1, title: 'Aliased' },
      variables: VARIABLES,
    });
    cache.flush();

    expect(hits).toEqual([{ name: 'Aliased' }]);
    const read = cache.read<Record<string, unknown>>({
      selection: { fields: { name: NAME } },
      parent: SPECIES,
      variables: VARIABLES,
      mask: false,
    });
    expect(asRecord(read.data)['name']).toBe('Aliased');
  });

  it('two documents aliasing different fields to one response key do not collide', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: aliasOf('title', NAME),
      parent: SPECIES,
      data: { __typename: 'Species', id: 1, title: 'Aliased' },
      variables: VARIABLES,
    });
    cache.write({
      selection: aliasOf('title', ID),
      parent: SPECIES,
      data: { __typename: 'Species', id: 7, title: 7 },
      variables: VARIABLES,
    });
    const stored = asRecord(cache.storage.records().get(SPECIES) ?? {});
    expect(stored['name']).toBe('Aliased');
    expect(stored['id']).toBe(7);
  });
});
