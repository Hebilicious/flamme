/**
 * Component tests for the presentational half of the app (no transport involved): the shim, the
 * display row, the panels, the star, the move arrows, the `<Link>` equivalent and the error panel.
 */
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import { createMemoryHistory, createRouter, type Router } from 'vue-router';

import Container from '../src/components/Container.vue';
import Display from '../src/components/Display.vue';
import DownButton from '../src/components/DownButton.vue';
import ErrorPanel from '../src/components/ErrorPanel.vue';
import Icon from '../src/components/Icon.vue';
import NavLink from '../src/components/NavLink.vue';
import Panel from '../src/components/Panel.vue';
import Shimmer from '../src/components/Shimmer.vue';
import SpeciesPreviewNumber from '../src/components/SpeciesPreviewNumber.vue';
import SpeciesPreviewPlaceholder from '../src/components/SpeciesPreviewPlaceholder.vue';
import UpButton from '../src/components/UpButton.vue';

/** A router with the app's route, for the components that render a link. */
function linkRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:id?', name: 'species', component: { render: () => null } }],
  });
}

describe('Shimmer', () => {
  it('renders a placeholder with the requested box', () => {
    const wrapper = mount(Shimmer, {
      props: { width: '90%', height: '90%', radius: '5px', background: 'transparent' },
    });
    const style = wrapper.find('[data-testid="shimmer"]').attributes('style');
    expect(style).toContain('width: 90%');
    expect(style).toContain('height: 90%');
    expect(style).toContain('border-radius: 5px');
  });

  it('falls back to a full-width line', () => {
    const wrapper = mount(Shimmer);
    expect(wrapper.find('[data-testid="shimmer"]').attributes('style')).toContain('width: 100%');
  });
});

describe('Display', () => {
  it('renders the message prop', () => {
    expect(mount(Display, { props: { message: 'Bulbasaur' } }).text()).toBe('Bulbasaur');
  });

  it('prefers the default slot', () => {
    const wrapper = mount(Display, { props: { message: 'ignored' }, slots: { default: 'Ivysaur' } });
    expect(wrapper.text()).toBe('Ivysaur');
  });
});

describe('Container and Panel', () => {
  it('renders the default slot in a panel of the requested side', () => {
    const wrapper = mount(Container, {
      slots: { default: '<section class="child">content</section>' },
    });
    expect(wrapper.find('.child').exists()).toBe(true);
  });

  it('marks the panel side and forwards the id', () => {
    const wrapper = mount(Panel, { props: { side: 'left', id: 'species-panel' } });
    expect(wrapper.attributes('id')).toBe('species-panel');
    expect(wrapper.classes()).toContain('panel-left');
  });
});

describe('SpeciesPreviewNumber', () => {
  it('renders a number and a dash', () => {
    expect(mount(SpeciesPreviewNumber, { props: { value: 1 } }).text()).toBe('1');
    expect(mount(SpeciesPreviewNumber, { props: { value: '-' } }).text()).toBe('-');
  });
});

describe('SpeciesPreviewPlaceholder', () => {
  it('keeps the slot height with a shimmer and the slot numeral', () => {
    const wrapper = mount(SpeciesPreviewPlaceholder, { props: { number: 2, loading: true } });
    // the three slots are numbered in the original's roman literals, filled or empty
    expect(wrapper.find('[data-testid="preview-number"]').text()).toBe('II');
    expect(wrapper.find('[data-testid="shimmer"]').exists()).toBe(true);
  });
});

describe('Icon', () => {
  it('fills the star when the favourite is on', () => {
    const filled = mount(Icon, { props: { name: 'star', filled: true } });
    expect(filled.find('svg').attributes('fill')).toBe('goldenrod');
  });

  it('leaves the star unfilled by default', () => {
    const empty = mount(Icon, { props: { name: 'star' } });
    expect(empty.find('svg').attributes('fill')).toBe('none');
  });
});

describe('UpButton and DownButton', () => {
  it('emits a click when enabled and none when disabled', async () => {
    const up = mount(UpButton, { props: { disabled: false } });
    await up.trigger('click');
    expect(up.emitted('click')).toHaveLength(1);

    const down = mount(DownButton, { props: { disabled: true } });
    await down.trigger('click');
    expect(down.emitted('click')).toBeUndefined();
    expect(down.find('button').attributes('disabled')).toBeDefined();
  });
});

describe('NavLink', () => {
  it('resolves params into an href when enabled', async () => {
    const router = linkRouter();
    const wrapper = mount(NavLink, {
      props: { to: { name: 'species', params: { id: 2 } } },
      slots: { default: 'next' },
      global: { plugins: [router] },
    });
    expect(wrapper.find('a').attributes('href')).toBe('/2');
    expect(wrapper.text()).toBe('next');
  });

  it('suppresses navigation when disabled but still renders', async () => {
    const router = linkRouter();
    await router.push('/1');
    await router.isReady();
    const wrapper = mount(NavLink, {
      props: { to: { name: 'species', params: { id: 2 } }, disabled: true },
      slots: { default: 'previous' },
      global: { plugins: [router] },
    });
    expect(wrapper.find('a').exists()).toBe(false);
    expect(wrapper.find('[data-disabled="true"]').text()).toBe('previous');
    await wrapper.trigger('click');
    expect(router.currentRoute.value.fullPath).toBe('/1');
  });
});

describe('ErrorPanel', () => {
  it('renders every error message and calls retry', async () => {
    const retry = vi.fn<() => void>();
    const wrapper = mount(ErrorPanel, {
      props: { errors: [{ message: 'No Pokémon found with id 152' }], retry },
    });
    expect(wrapper.text()).toContain('Something went wrong.');
    expect(wrapper.text()).toContain('No Pokémon found with id 152');
    await wrapper.find('[data-testid="error-retry"]').trigger('click');
    expect(retry).toHaveBeenCalledOnce();
  });

  it('omits the retry control when no retry is supplied', () => {
    const wrapper = mount(ErrorPanel, { props: { errors: null } });
    expect(wrapper.find('[data-testid="error-retry"]').exists()).toBe(false);
  });
});
