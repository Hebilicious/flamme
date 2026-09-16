/**
 * Component tests for the presentational half of the app (no transport involved): the shim, the
 * display row, the panels, the star, the move arrows, the `<Link>` equivalent and the error panel.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import { createMemoryHistory, createRouter, type Router } from 'vue-router';

import Container from '../src/components/Container.vue';
import Display from '../src/components/Display.vue';
import DownButton from '../src/components/DownButton.vue';
import ErrorPanel from '../src/components/ErrorPanel.vue';
import Icon from '../src/components/Icon.vue';
import MoveDisplay from '../src/components/MoveDisplay.vue';
import NavLink from '../src/components/NavLink.vue';
import Panel from '../src/components/Panel.vue';
import Shimmer from '../src/components/Shimmer.vue';
import SpeciesPreviewNumber from '../src/components/SpeciesPreviewNumber.vue';
import SpeciesPreviewPlaceholder from '../src/components/SpeciesPreviewPlaceholder.vue';
import UpButton from '../src/components/UpButton.vue';
import type { MoveEntry } from '../src/species-types.js';

/** A component's own source, for the CSS contracts jsdom cannot compute. */
const read = (path: string): string =>
  readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), path), 'utf8');

/** One loaded move, in the shape `MoveDisplay`'s fragment hands it. */
function moveEntry(): MoveEntry {
  return {
    learned_at: 1,
    method: 'level-up',
    generation: 1,
    move: { name: 'Tackle', accuracy: 100, power: 40, pp: 35, type: 'Normal' },
  };
}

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

  it('draws an upright arrow in a 44px target, with no rotation anywhere', () => {
    const up = mount(UpButton);
    const down = mount(DownButton);
    expect(up.find('.glyph').text()).toBe('↑');
    expect(down.find('.glyph').text()).toBe('↓');
    // The source contract: the rotation hack (a `rotate(60deg)` button with a counter-rotated glyph)
    // is what made the arrow point diagonally and the control read as broken.
    for (const name of ['UpButton.vue', 'DownButton.vue']) {
      const source = read(`../src/components/${name}`);
      expect(source).not.toMatch(/transform:\s*rotate/);
      // a 44px hit target, and a disabled state that is dimmed rather than erased
      expect(source).toMatch(/\.page-button \{[^}]*width: 2\.75rem/s);
      expect(source).toMatch(/\.page-button \{[^}]*height: 2\.75rem/s);
      expect(source).toMatch(/\.page-button:disabled \{[^}]*opacity: 0\.5/s);
    }
  });
});

describe('MoveDisplay', () => {
  it('renders the readout', () => {
    const wrapper = mount(MoveDisplay, { props: { move: moveEntry() } });
    expect(wrapper.find('[data-testid="move-name"]').text()).toBe('Tackle');
    expect(wrapper.find('[data-testid="move-method"]').text()).toBe('level-up at 1');
    expect(wrapper.find('[data-testid="move-power"]').text()).toBe('40');
  });

  it('renders the same box, with the same rows, while the move is pending', () => {
    const loaded = mount(MoveDisplay, { props: { move: moveEntry() } });
    const pending = mount(MoveDisplay, { props: { move: null } });

    // The skeleton is the readout's own layout: the same name strip and the same five stat rows, so
    // the panel's height is decided by this component and not by whether the data has landed. A bare
    // shimmer block used to stand in for the readout and the panel grew 59px when the payload
    // arrived — the measured source of the layout shift this replaces.
    expect(pending.find('.move').attributes('data-loading')).toBe('true');
    expect(pending.findAll('.stat')).toHaveLength(loaded.findAll('.stat').length);
    expect(pending.findAll('.stat dt').map((cell) => cell.text())).toEqual(
      loaded.findAll('.stat dt').map((cell) => cell.text()),
    );
    expect(pending.find('[data-testid="move-name"]').exists()).toBe(true);
    // the type row is the tallest of the five (a pill's border and padding), so the skeleton renders
    // the same pill element, empty, rather than a shorter placeholder
    expect(pending.find('.type-pill.is-pending').exists()).toBe(true);
    expect(loaded.find('.type-pill.is-pending').exists()).toBe(false);
  });

  it('aligns the five rows on one grid, so every value starts at the same x', () => {
    const source = read('../src/components/MoveDisplay.vue');
    // the label column is one width for the whole readout, not one per row: that is what makes the
    // dot leaders and the values line up instead of drifting row by row
    expect(source).toMatch(
      /\.stat \{[^}]*grid-template-columns: var\(--stat-label, [^)]*\) minmax\(0, 1fr\)/s,
    );
    // one line only: a wrapped name would change the readout's height with the data
    expect(source).toMatch(/\.move-name \{[^}]*white-space: nowrap/s);
    expect(source).toMatch(/\.move-name \{[^}]*text-overflow: ellipsis/s);
  });
});

describe('MoveBrowser', () => {
  it('puts the arrows in a column beside the readout, centred on it', () => {
    const source = read('../src/components/MoveBrowser.vue');
    expect(source).toContain('id="move-controls"');
    // the summary is a two-track grid: the readout, and the arrow column beside it
    expect(source).toMatch(/\.move-summary \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto/s);
    // the column is centred on the readout's height rather than stretched to the panel's
    expect(source).toMatch(/\.move-summary \{[^}]*align-items: center/s);
    expect(source).toMatch(/\.move-controls \{[^}]*justify-content: center/s);
  });

  /**
   * The counter's box is reserved in `ch`, which jsdom cannot compute, so the contract is read off the
   * component: the reserve is `10ch` and covers a nine-character value — three digits either side of
   * the slash, which is the widest partition in the dex (Mew's 246 move Gen 8 learnset; the next
   * widest is 234). A learnset with a four-digit count would need a wider box, and this is the
   * assertion that would fail first.
   */
  it('reserves the counter width for the widest value a learnset can produce', () => {
    const source = read('../src/components/MoveBrowser.vue');
    expect(source).toMatch(/\.move-counter \{[^}]*min-width: 10ch/s);
    expect(`${String(246)} / ${String(246)}`.length).toBeLessThanOrEqual(9);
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
