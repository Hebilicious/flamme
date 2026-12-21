import { nextTick } from 'vue';
import { expect, it, vi } from 'vitest';

import DexSelect from '../src/components/DexSelect.vue';
import { mountVapor } from './helpers/vapor-mount.js';

const options = [
  { value: 1, label: 'Grass' },
  { value: 2, label: 'Fire' },
  { value: 3, label: 'Water' },
];

function picker(searchable: boolean) {
  const update = vi.fn<(value: string | number) => void>();
  const view = mountVapor(DexSelect, {
    props: { ariaLabel: 'Type', options, modelValue: 2, searchable, 'onUpdate:modelValue': update },
  });
  return { view, update, trigger: view.find('button') };
}

it('opens at the selection, wraps, and commits only on Enter', async ({ onTestFinished }) => {
  const { view, trigger, update } = picker(false);
  onTestFinished(() => view.unmount());
  const press = (key: string) => trigger.trigger('keydown', { key });
  const active = () =>
    document.getElementById(trigger.attributes('aria-activedescendant') ?? '')?.textContent;
  await press('ArrowDown');
  expect(trigger.attributes('aria-expanded')).toBe('true');
  expect(active()).toBe('Fire');
  await press('Home');
  expect(active()).toBe('Grass');
  await press('ArrowUp');
  expect(active()).toBe('Water');
  await press('ArrowDown');
  expect(active()).toBe('Grass');
  await press('End');
  expect(active()).toBe('Water');
  expect(update).not.toHaveBeenCalled();
  await press('Enter');
  expect(update).toHaveBeenCalledExactlyOnceWith(3);
  expect(trigger.attributes('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger.element);
});

it('filters from the search field and cancels on Escape or outside press', async ({
  onTestFinished,
}) => {
  const { view, trigger, update } = picker(true);
  onTestFinished(() => view.unmount());
  await trigger.trigger('click');
  await nextTick();
  const input = view.find('input');
  expect(document.activeElement).toBe(input.element);
  await input.setValue('none');
  expect(view.findAll('[role="option"]')).toHaveLength(0);
  expect(input.attributes('aria-activedescendant')).toBeUndefined();
  await input.setValue('wat');
  expect(view.findAll('[role="option"]').map((option) => option.text())).toEqual(['Water']);
  await input.trigger('keydown', { key: 'Escape' });
  expect(document.activeElement).toBe(trigger.element);
  await trigger.trigger('click');
  expect(view.findAll('[role="option"]')).toHaveLength(3);
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  await nextTick();
  expect(trigger.attributes('aria-expanded')).toBe('false');
  expect(update).not.toHaveBeenCalled();
});
