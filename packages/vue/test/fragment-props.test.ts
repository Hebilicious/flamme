/**
 * The runtime half of the §8.9 handoff: the generated prop descriptor actually validates.
 *
 * `defineProps<{ species: SpriteInfo$key }>()` compiles to `{ type: Object }`, because the SFC
 * compiler erases the type argument without evaluating it. The generated `SpriteInfoProp` is a
 * runtime declaration instead, so Vue runs its `validator` on every incoming value. These tests pin
 * the three cases that matter: a real masked value mounts silently, a plain object with the right
 * field names warns, and a value carrying another fragment's marker warns too.
 */
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createFlamme } from '../src/index.js';
import { resetWarnings } from '../src/dev.js';
import { Info, registerFragments, speciesPayload } from './fakes/artifacts.js';
import type { SpriteInfo$key } from './fakes/artifacts.js';
import { isSpriteInfoKey, SpriteInfoProp } from './fakes/props.js';
import { FakeClient, asClient } from './fakes/fake-client.js';
import PropsHandoffChild from './fixtures/PropsHandoffChild.vue';

/** The masked species object a real cache read produces for `species(id: id)`. */
function parentFor(client: FakeClient, id: number): SpriteInfo$key {
  const species = client.readMasked<{ species?: SpriteInfo$key }>(Info.selection, '_ROOT_', { id })
    ?.species;
  if (species === undefined) {
    throw new Error(`no masked species for id ${String(id)}`);
  }
  return species;
}

/** A client with the `Info` payload written, so `parentFor` has something to read. */
function clientWithSpecies(): FakeClient {
  const client = new FakeClient();
  registerFragments(client.cache);
  client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });
  return client;
}

/** The warning Vue's `validateProp` emits when the descriptor's `validator` returns `false`. */
function validatorWarning(warn: { mock: { calls: readonly (readonly unknown[])[] } }): string {
  const call = warn.mock.calls.find(
    (entry) => typeof entry[0] === 'string' && entry[0].includes('custom validator check failed'),
  );
  return typeof call?.[0] === 'string' ? call[0] : '';
}

/**
 * The JavaScript caller's path: `vue-tsc` rejects every value below (proven in `types.test-d.ts`),
 * so the runtime warning is the only signal an untyped caller gets.
 */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberate: this is the untyped caller's boundary, and the compile-time rejection is pinned in `types.test-d.ts`
const untyped = (value: unknown): SpriteInfo$key => value as SpriteInfo$key;

describe('the generated fragment prop descriptor', () => {
  beforeEach(() => {
    resetWarnings();
  });

  it('is a real runtime declaration: `Object` type, required, with the generated validator', () => {
    expect(SpriteInfoProp.species.type).toBe(Object);
    expect(SpriteInfoProp.species.required).toBe(true);
    expect(SpriteInfoProp.species.validator).toBe(isSpriteInfoKey);
  });

  it('mounts without a warning when passed a real masked value read from the cache', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const client = clientWithSpecies();
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const species = parentFor(client, 1);

    // the marker the validator checks is the one the cache read wrote
    expect(species[' $fragments']['SpriteInfo']).toEqual({ parent: 'Species:1', variables: {} });
    expect(isSpriteInfoKey(species)).toBe(true);

    const wrapper = mount(PropsHandoffChild, {
      props: { species },
      global: { plugins: [plugin] },
    });

    expect(wrapper.get('[data-testid="sprite"]').attributes('src')).toBe('/bulbasaur.png');
    expect(warn).not.toHaveBeenCalled();

    warn.mockRestore();
    wrapper.unmount();
  });

  it('warns when passed a plain object with the right field names and no marker', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const client = clientWithSpecies();
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const raw = { id: 1, name: 'Bulbasaur', sprites: { front: '/bulbasaur.png' } };
    const value = untyped(raw);

    expect(isSpriteInfoKey(value)).toBe(false);
    const wrapper = mount(PropsHandoffChild, {
      props: { species: value },
      global: { plugins: [plugin] },
    });

    expect(validatorWarning(warn)).toContain(
      'Invalid prop: custom validator check failed for prop "species"',
    );
    // and the fragment itself reports the missing spread, which is the second signal a parent gets
    expect(warn.mock.calls.some((entry) => String(entry[0]).includes('without a `SpriteInfo` spread'))).toBe(
      true,
    );
    expect(wrapper.get('[data-testid="sprite"]').text()).toBe('-');

    warn.mockRestore();
    wrapper.unmount();
  });

  it('warns when passed a value carrying another fragment’s marker', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const client = clientWithSpecies();
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrongFragment = untyped({
      ' $fragments': { NameOnly: { parent: 'Species:1', variables: {} } },
    });

    expect(isSpriteInfoKey(wrongFragment)).toBe(false);
    const wrapper = mount(PropsHandoffChild, {
      props: { species: wrongFragment },
      global: { plugins: [plugin] },
    });

    expect(validatorWarning(warn)).toContain(
      'Invalid prop: custom validator check failed for prop "species"',
    );

    warn.mockRestore();
    wrapper.unmount();
  });

  it('warns when passed `null` (the descriptor’s prop is required and non-null)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const client = clientWithSpecies();
    const plugin = createFlamme({ client: asClient(client) }).plugin;

    const wrapper = mount(PropsHandoffChild, {
      props: { species: untyped(null) },
      global: { plugins: [plugin] },
    });

    expect(warn.mock.calls.some((entry) => String(entry[0]).includes('Expected Object, got Null'))).toBe(
      true,
    );

    warn.mockRestore();
    wrapper.unmount();
  });
});
