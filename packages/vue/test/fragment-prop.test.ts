import { defineComponent, h } from 'vue';
import { mount } from '@vue/test-utils';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { fragmentKey, type Artifact, type FragmentRef } from '@flamme-graphql/runtime';

import { fragmentProp } from '../src/fragment-prop.js';

interface SampleKey {
  readonly ' $fragments': {
    readonly Sample: FragmentRef;
  };
}

const sampleArtifact: Artifact<'fragment', { readonly id: string }, never, SampleKey> = {
  name: 'Sample',
  kind: 'fragment',
  hash: 'abc123',
  raw: 'fragment Sample on Item { id }',
  rootType: 'Item',
  selection: { fields: { id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true } } },
  stripVariables: [],
  pluginData: {},
};

describe('fragmentProp()', () => {
  it('validates a masked fragment reference and rejects raw objects or missing markers', () => {
    const descriptor = fragmentProp(sampleArtifact);
    expect(descriptor.required).toBe(true);
    expect(descriptor.type).toBe(Object);

    const validRef: SampleKey = {
      [fragmentKey]: { Sample: { parent: 'Item:1', variables: {} } },
    };
    expect(descriptor.validator(validRef)).toBe(true);
    expect(descriptor.validator(null)).toBe(false);
    expect(descriptor.validator(undefined)).toBe(false);
    expect(descriptor.validator({})).toBe(false);
    expect(descriptor.validator({ [fragmentKey]: {} })).toBe(false);
    expect(descriptor.validator({ [fragmentKey]: { Sample: 'bad' } })).toBe(false);
    expect(descriptor.validator({ [fragmentKey]: { Sample: undefined } })).toBe(true);
    expect(descriptor.validator('not-an-object')).toBe(false);
  });

  it('supports nullable and optional prop descriptors with matching runtime validation', () => {
    const nullable = fragmentProp(sampleArtifact, { nullable: true });
    expect(nullable.required).toBe(true);
    expect(nullable.type).toEqual([Object, null]);
    expect(nullable.validator(null)).toBe(true);
    expect(nullable.validator(undefined)).toBe(false);

    const optional = fragmentProp(sampleArtifact, { required: false });
    expect(optional.required).toBe(false);
    expect(optional.validator(undefined)).toBe(true);
    expect(optional.validator(null)).toBe(false);

    const both = fragmentProp(sampleArtifact, { nullable: true, required: false });
    expect(both.required).toBe(false);
    expect(both.validator(null)).toBe(true);
    expect(both.validator(undefined)).toBe(true);
  });

  it('infers exact prop types inside defineComponent / defineProps', () => {
    const Child = defineComponent({
      props: {
        item: fragmentProp(sampleArtifact),
        maybeItem: fragmentProp(sampleArtifact, { nullable: true }),
        optItem: fragmentProp(sampleArtifact, { required: false }),
      },
      setup(props) {
        expectTypeOf(props.item).toEqualTypeOf<SampleKey>();
        expectTypeOf(props.maybeItem).toEqualTypeOf<SampleKey | null>();
        expectTypeOf(props.optItem).toEqualTypeOf<SampleKey | undefined>();
        return () => h('div', props.item[fragmentKey].Sample.parent);
      },
    });
    const validRef: SampleKey = {
      [fragmentKey]: { Sample: { parent: 'Item:42', variables: {} } },
    };
    const wrapper = mount(Child, { props: { item: validRef, maybeItem: null } });
    expect(wrapper.text()).toBe('Item:42');
  });
});
