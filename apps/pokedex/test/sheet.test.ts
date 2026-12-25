/** The URL-backed dialogs, when the router fails to follow. */
import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import { defineComponent, h } from 'vue';
import { createWebHistory, createRouter } from 'vue-router';

import { installSheets, useSheets, type Sheets } from '../src/sheet.js';

async function mountSheets(path: string) {
  let sheets: Sheets | undefined;
  const Screen = defineComponent(() => {
    sheets = useSheets();
    return () => h('div');
  });
  const router = createRouter({
    history: createWebHistory(),
    routes: [{ path: '/party', component: Screen }],
  });
  installSheets(router);
  let failures = 0;
  router.beforeEach(() => {
    if (failures === 0) return;
    failures -= 1;
    throw new Error('the page could not load');
  });
  router.onError(() => undefined);
  await router.push(path);
  const wrapper = mount(
    defineComponent(() => () => h(Screen)),
    { global: { plugins: [router] } },
  );
  if (sheets === undefined) throw new Error('the screen did not mount');
  return {
    wrapper,
    router,
    sheets,
    failNext: () => {
      failures = 1;
    },
  };
}

it('shows what the URL says after a dialog fails to open, and opens the next one', async () => {
  const { sheets, failNext, wrapper } = await mountSheets('/party');
  failNext();
  await sheets.open('card');
  expect(sheets.sheet.value).toBeNull();
  await sheets.open('filters');
  expect(sheets.sheet.value).toBe('filters');
  wrapper.unmount();
});

it('keeps the dialog open after a step back fails, and closes it when asked again', async () => {
  const { sheets, failNext, wrapper } = await mountSheets('/party');
  await sheets.open('card');
  failNext();
  await sheets.close();
  expect(sheets.sheet.value).toBe('card');
  await sheets.close();
  expect(sheets.sheet.value).toBeNull();
  wrapper.unmount();
});
