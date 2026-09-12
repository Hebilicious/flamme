import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import Counter from './fixtures/Counter.vue';

describe('@houdini-vue/vue component tests', () => {
  it('mounts an SFC and renders its props', () => {
    const wrapper = mount(Counter, { props: { label: 'Pikachu', start: 3 } });

    expect(wrapper.get('[data-testid="label"]').text()).toBe('Pikachu');
    expect(wrapper.get('[data-testid="count"]').text()).toBe('3');
  });

  it('re-renders when a prop changes', async () => {
    const wrapper = mount(Counter, { props: { label: 'Pikachu', start: 3 } });

    await wrapper.setProps({ start: 10 });

    expect(wrapper.get('[data-testid="count"]').text()).toBe('10');
  });

  it('re-renders when reactive state changes', async () => {
    const wrapper = mount(Counter, { props: { label: 'Pikachu', start: 0 } });

    await wrapper.get('[data-testid="increment"]').trigger('click');
    expect(wrapper.get('[data-testid="count"]').text()).toBe('1');

    await wrapper.get('[data-testid="increment"]').trigger('click');
    expect(wrapper.get('[data-testid="count"]').text()).toBe('2');
  });
});
