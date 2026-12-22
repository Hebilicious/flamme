import { memoryAdapter } from '@flamme-graphql/local';
import type { TransportFn } from '@flamme-graphql/runtime';
import { graphql } from 'graphql';
import { afterEach, expect, it, vi } from 'vitest';

import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { createContext } from '../server/context.js';
import { createSchema } from '../server/schema.js';
import { buildFullTypeChart, formatMultiplier } from '../shared/type-chart.js';
import { createAppClient } from '../src/client.js';
import TypeChart from '../src/documents/TypeChart.gql';
import PartyRoster from '../src/documents/PartyRoster.gql';
import { executeOfflineGraphQL } from '../src/offline-graphql.js';
import { resetPartyStore, usePartyStore } from '../src/party-store.js';
import { warmToolIndexes } from '../src/tool-warm.js';
import {
  instrumentTransport,
  recordLocalRead,
  resetTelemetry,
  useFlammeTelemetry,
} from '../src/telemetry.js';

function fixture() {
  const context = createContext();
  const schema = createSchema(context);
  const transport: TransportFn = async ({ query, variables }) => {
    const { data, errors } = await graphql({ schema, source: query, variableValues: variables });
    if (errors) throw errors[0];
    return { data: data ?? null };
  };
  return { context, transport };
}

afterEach(() => {
  resetTelemetry();
  resetPartyStore();
});

it('counts fresh cache completions independently of wire calls, setup and local filtering', async ({
  onTestFinished,
}) => {
  const app = createAppClient({ fetch: fixture().transport, adapter: memoryAdapter() });
  onTestFinished(() => app.dispose());
  await app.ready;
  const hud = useFlammeTelemetry();
  await app.client.query(TypeChart);
  expect(hud.totalRequests.value).toBe(1);
  expect(hud.cacheHits.value).toBe(0);
  await app.client.query(TypeChart, { setup: true });
  await app.client.query(PartyRoster, { policy: 'CacheOnly' });
  recordLocalRead();
  expect(hud.cacheHits.value).toBe(0);
  await app.client.query(TypeChart);
  await app.client.query(TypeChart, { policy: 'CacheOnly' });
  expect(hud.cacheHits.value).toBe(2);
  expect(hud.totalRequests.value).toBe(1);
  expect(hud.localCacheReads.value).toBe(1);
});

function button({ wrapper }: MountedApp, text: string, scope = '.power-tool') {
  const match = wrapper.findAll(scope + ' button').find((b) => b.text() === text);
  if (!match) throw new Error('Missing button ' + text);
  return match;
}

async function pick({ wrapper }: MountedApp, label: string, choice: string) {
  const trigger = wrapper.find('button[aria-label="' + label + '"]');
  await trigger.trigger('click');
  const list = wrapper.find('[role="listbox"][aria-label="' + label + '"]');
  const option = list.findAll('[role="option"]').find((item) => item.text() === choice);
  if (!option) throw new Error('Missing ' + label + ' option ' + choice);
  await option.trigger('click');
}

it('manages saved teams, syncs the active roster and switches teams from the dock', async ({
  onTestFinished,
}) => {
  const { context, transport } = fixture();
  context.party = [6];
  const app = await mountApp({ transport, path: '/party' });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('[aria-label="Replace Charizard"]').exists(), client);
  expect(button(app, 'Delete').attributes('disabled')).toBeDefined();
  await button(app, 'Rename').trigger('click');
  await wrapper.find('[aria-label="Team name"]').setValue('Sun');
  await button(app, 'Save name', 'dialog').trigger('click');
  await button(app, 'New team').trigger('click');
  await waitFor(() => !context.party.length && !app.local.status.pending, client);
  expect(wrapper.findAll('.slot[data-member]')).toHaveLength(0);
  await wrapper.find('[aria-label="Switch to Sun"]').trigger('click');
  await waitFor(() => context.party[0] === 6, client);
  await button(app, 'Duplicate').trigger('click');
  expect(wrapper.find('.team-choice[aria-pressed=true]').text()).toContain('Sun Copy');
  await wrapper.find('[aria-label="Remove Charizard"]').trigger('click');
  await waitFor(() => !context.party.length && !app.local.status.pending, client);
  await button(app, 'Delete').trigger('click');
  await button(app, 'Delete team', 'dialog').trigger('click');
  await waitFor(() => context.party[0] === 6, client);
  expect(wrapper.findAll('.team-choice')).toHaveLength(2);
  expect(wrapper.find('[aria-label="Replace Charizard"]').exists()).toBe(true);
  await wrapper.find('.party-label').trigger('click');
  await wrapper.find('dialog [aria-label="Switch to Team 2"]').trigger('click');
  await waitFor(() => !context.party.length && !app.local.status.pending, client);
  expect(wrapper.find('.party-label').text()).toContain('0 / 6');
  await wrapper.find('dialog [aria-label="Switch to Sun"]').trigger('click');
  await waitFor(() => context.party[0] === 6 && !app.local.status.pending, client);
  expect(wrapper.find('.party-label').text()).toContain('1 / 6');
  await waitFor(() => wrapper.find('[aria-label="Search species"]').exists(), client);
  await wrapper.find('[aria-label="Search species"]').setValue('Pikachu');
  await wrapper.find('[aria-label="Choose Pikachu"]').trigger('click');
  await waitFor(() => context.party.length === 2 && !app.local.status.pending, client);
  expect(context.party).toEqual([6, 25]);
  await wrapper.find('dialog [aria-label="Remove #0025"]').trigger('click');
  await waitFor(() => context.party.length === 1 && !app.local.status.pending, client);
  expect(context.party).toEqual([6]);
});

it('builds four unique moves from a real learnset and covers attacks per member', async ({
  onTestFinished,
}) => {
  const { context, transport } = fixture();
  context.party = [6, 9];
  const app = await mountApp({ transport, path: '/party' });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  const open = async () => {
    await wrapper.find('[aria-label="Edit Charizard loadout"]').trigger('click');
    await waitFor(() => wrapper.find('dialog .move-choice').exists(), client);
  };
  const find = async (name: string) => {
    await wrapper.find('[aria-label="Search moves"]').setValue(name);
    return wrapper.find('dialog .move-choice');
  };
  await waitFor(() => wrapper.find('[aria-label="Replace Charizard"]').exists(), client);
  await button(app, 'Offense').trigger('click');
  expect(wrapper.find('.coverage').text()).toContain('STAB fallback');
  expect(wrapper.find('.attack').text()).toContain('grass');
  await open();
  expect(wrapper.find('[aria-label="Solar Power"]').text()).toContain('Hidden');
  await wrapper.find('[aria-label="Solar Power"]').trigger('click');
  await pick(app, 'Tera type', 'Dragon');
  await pick(app, 'Move type', 'Fire');
  expect((await find('Flamethrower')).text()).toContain('STAB');
  expect(wrapper.findAll('dialog .move-choice')).toHaveLength(1);
  expect((await find('Earthquake')).exists()).toBe(false);
  await pick(app, 'Move type', 'All types');
  await (await find('Growl')).trigger('click');
  await waitFor(() => wrapper.find('.attack').exists(), client);
  expect(wrapper.find('.coverage').text()).toContain('STAB fallback');
  await (await find('Earthquake')).trigger('click');
  await (await find('Dragon Claw')).trigger('click');
  await (await find('Crunch')).trigger('click');
  expect((await find('Flamethrower')).attributes('disabled')).toBeDefined();
  await button(app, 'Done', 'dialog').trigger('click');
  await waitFor(() => wrapper.find('.coverage').text().includes('Moves (3)'), client);
  const effective = wrapper.find('.attack').text();
  expect(effective).toContain('electric');
  expect(effective).toContain('ground');
  expect(effective).not.toContain('grass');
  const member = wrapper.find('.slot[data-member="6"]');
  expect(member.text()).toContain('Earthquake');
  expect(member.text()).toContain('Solar Power');
  expect(member.text()).toContain('Dragon');
  expect(JSON.parse(localStorage.getItem('flamme.pokedex.teams.v2') ?? '{}')).toMatchObject({
    teams: [
      {
        members: [
          {
            id: 6,
            moves: ['growl', 'earthquake', 'dragon-claw', 'crunch'],
            ability: 'solar-power',
            teraType: 'dragon',
          },
          { id: 9, moves: [] },
        ],
      },
    ],
  });
  await button(app, 'Duplicate').trigger('click');
  await open();
  await wrapper.find('[aria-label="Remove Earthquake"]').trigger('click');
  await pick(app, 'Tera type', 'None');
  await button(app, 'Done', 'dialog').trigger('click');
  expect(wrapper.find('.slot[data-member="6"] .badges').text()).not.toContain('Dragon');
  expect(wrapper.find('.attack').text()).not.toContain('electric');
  await wrapper.find('[aria-label="Switch to Team 1"]').trigger('click');
  expect(wrapper.find('.attack').text()).toContain('electric');
  expect(wrapper.find('.slot[data-member="6"] .badges').text()).toContain('Dragon');
  await wrapper.find('.party-label').trigger('click');
  expect(wrapper.find('dialog').text()).toContain('Earthquake');
});

it('loads an unvisited learnset and calculates move coverage with the offline engine', async ({
  onTestFinished,
}) => {
  const store = usePartyStore();
  store.setParty([448]);
  const app = await mountApp({
    path: '/party',
    online: () => false,
    transport: executeOfflineGraphQL,
  });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('[aria-label="Edit Lucario loadout"]').exists(), client);
  await wrapper.find('[aria-label="Edit Lucario loadout"]').trigger('click');
  await wrapper.find('[aria-label="Search moves"]').setValue('Aura Sphere');
  await waitFor(() => wrapper.find('dialog .move-choice').exists(), client);
  const move = wrapper.find('dialog .move-choice');
  expect(move.text()).toContain('STAB');
  await move.trigger('click');
  expect(store.memberOf(448)?.moves).toEqual(['aura-sphere']);
  await button(app, 'Done', 'dialog').trigger('click');
  await button(app, 'Offense').trigger('click');
  await waitFor(() => wrapper.find('.coverage').text().includes('Moves (1)'), client);
  expect(wrapper.find('.coverage').text()).not.toContain('STAB fallback');
  expect(wrapper.find('.attack').text()).toContain('normal');
  expect(wrapper.find('.attack').text()).not.toContain('fairy');
});

it('previews a replacement without writing, preserves order offline and drains on reconnect', async ({
  onTestFinished,
}) => {
  const { context, transport } = fixture();
  context.party = [6, 9];
  let online = true;
  const app = await mountApp({ transport, path: '/party', online: () => online });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('.counts[data-type="rock"]').exists(), client);
  expect(wrapper.findAll('button.counts')).toHaveLength(18);
  await wrapper.find('.counts[data-type="rock"]').trigger('click');
  expect(wrapper.find('.breakdown').text()).toMatch(/Charizard 4×.*Blastoise 1×/);
  expect(wrapper.findAll('.slot[data-affected=true]')).toHaveLength(1);
  await button(app, 'Offense').trigger('click');
  expect(wrapper.find('.attack').text()).toContain('grass');
  await wrapper.find('[aria-label="Replace Charizard"]').trigger('click');
  await waitFor(() => wrapper.find('[aria-label="Choose Blastoise"]').exists(), client);
  expect(wrapper.find('[aria-label="Choose Blastoise"]').attributes('disabled')).toBeDefined();
  const hud = useFlammeTelemetry();
  const wire = hud.totalRequests.value;
  await wrapper.find('dialog input').setValue('#0025');
  await wrapper.find('[aria-label="Choose Pikachu"]').trigger('click');
  expect(wrapper.find('.coverage-preview').text()).toContain('rock');
  expect(context.party).toEqual([6, 9]);
  expect(hud.totalRequests.value).toBe(wire);
  await button(app, 'Replace', 'dialog').trigger('click');
  await waitFor(() => context.party[0] === 25 && app.local.status.pending === 0, client);
  online = false;
  window.dispatchEvent(new Event('offline'));
  await wrapper.find('[aria-label="Move down Pikachu"]').trigger('click');
  await waitFor(() => app.local.status.pending === 1, client);
  expect(context.party).toEqual([25, 9]);
  expect(wrapper.findAll('.slot[data-member]').map((n) => n.attributes('data-member'))).toEqual([
    '9',
    '25',
  ]);
  expect(localStorage.getItem('flamme.pokedex.party.v1')).toBe('[9,25]');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Replace Pikachu');
  online = true;
  window.dispatchEvent(new Event('online'));
  await waitFor(() => app.local.status.pending === 0, client);
  expect(context.party).toEqual([9, 25]);
  await wrapper.find('[aria-label="Remove Blastoise"]').trigger('click');
  await waitFor(() => context.party.length === 1, client);
  await button(app, 'Clear party').trigger('click');
  await button(app, 'Cancel', 'dialog').trigger('click');
  expect(context.party).toEqual([25]);
  await button(app, 'Clear party').trigger('click');
  await button(app, 'Clear party', 'dialog').trigger('click');
  await waitFor(() => context.party.length === 0, client);
  expect(wrapper.findAll('.slot[data-member]')).toHaveLength(0);
});

it('checks the 324 delivered matchups, pins a keyboard choice and composes dual defenses', async ({
  onTestFinished,
}) => {
  const app = await mountApp({
    transport: fixture().transport,
    path: '/types?attack=rock&type=fire&type2=flying',
  });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('.chart .tool-head').text().includes('324 / 324'), client);
  const labels = wrapper.findAll('.type-grid .cell').map((b) => b.attributes('aria-label'));
  expect(labels).toEqual(
    buildFullTypeChart().map(
      ({ attack, defense, multiplier }) =>
        attack + ' against ' + defense + ' ' + formatMultiplier(multiplier),
    ),
  );
  expect(wrapper.find('.reading').text()).toContain('Total 4×');
  expect(wrapper.find('.cell[aria-label="normal against fire 1×"]').text()).toBe('');
  expect(wrapper.find('.cell[aria-label="water against fire 2×"]').text()).toBe('2×');
  expect(
    wrapper.find('.sandbox-results [aria-label="normal against fire / flying 1×"]').text(),
  ).toBe('normal');
  expect(wrapper.find('.sandbox a').attributes('href')).toBe('/dex?type=fire&type2=flying');
  expect(wrapper.find('.sandbox-results [data-type="ground"]').text()).toContain('0×');
  const cursor = wrapper.find('.cell[tabindex="0"]');
  await cursor.trigger('keydown', { key: 'ArrowDown' });
  expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^steel against fire/);
  await wrapper.find('.cell[tabindex="0"]').trigger('keydown', { key: 'Enter' });
  await waitFor(() => app.router.currentRoute.value.query['attack'] === 'steel', client);
  expect(wrapper.find('.reading').text()).toContain('Total ½×');
  await wrapper.find('.cell[tabindex="0"]').trigger('keydown', { key: 'Escape' });
  await waitFor(() => !app.router.currentRoute.value.query['attack'], client);
  expect(wrapper.find('.cell[aria-pressed=true]').exists()).toBe(false);
  await wrapper.find('[aria-label="water against fire 2×"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['attack'] === 'water', client);
  await pick(app, 'First defending type', 'Ground');
  await waitFor(() => wrapper.find('.reading').text().includes('ground'), client);
  await pick(app, 'Second defending type', 'Rock');
  await waitFor(() => wrapper.find('.reading').text().includes('Total 4×'), client);
  expect(wrapper.find('.sandbox a').attributes('href')).toBe('/dex?type=ground&type2=rock');
});

it('keeps single attacks and independent chart pages available without a saved query', async ({
  onTestFinished,
}) => {
  const oldWidth = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
  onTestFinished(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: oldWidth });
  });
  const app = await mountApp({
    transport: async () => ({ errors: [{ message: 'unavailable' }] }),
    path: '/types?attack=electric&type=ground',
  });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.findAll('.single button').length === 18, client);
  expect(wrapper.find('.single [data-type=ground]').text()).toContain('0×');
  expect(wrapper.find('.single [aria-label="electric against normal 1×"]').text()).toBe('normal');
  await pick(app, 'Attacking type', 'Ice');
  await waitFor(() => app.router.currentRoute.value.query['attack'] === 'ice', client);
  expect(wrapper.find('.single [data-type=ground]').text()).toContain('2×');
  await button(app, 'Full chart').trigger('click');
  expect(wrapper.findAll('.cell')).toHaveLength(30);
  await wrapper.find('[aria-label="Previous rows"]').trigger('click');
  await wrapper.find('[aria-label="Next columns"]').trigger('click');
  expect(wrapper.find('.cell[tabindex="0"]').attributes('aria-label')).toMatch(
    /^normal against fighting/,
  );
});

it('searches effects and filters power, priority, class and type locally, then pages learners by 24', async ({
  onTestFinished,
}) => {
  const app = await mountApp({ transport: fixture().transport, path: '/moves' });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  const hud = useFlammeTelemetry();
  await waitFor(() => wrapper.find('.tool-head').text().includes('797 of 797'), client);
  const initial = hud.totalRequests.value;
  async function filter(label: string, key: string, input: string) {
    if (key === 'type' || key === 'class' || key === 'priority') {
      await pick(app, label, key === 'type' ? 'Electric' : input);
    } else {
      await wrapper.find('[aria-label="' + label + '"]').setValue(input);
    }
    await waitFor(() => app.router.currentRoute.value.query[key] === input, client);
  }
  await filter('Move type', 'type', 'electric');
  await filter('Damage class', 'class', 'Special');
  await filter('Minimum power', 'min', '90');
  await filter('Maximum power', 'max', '90');
  await filter('Move priority', 'priority', '0');
  await filter('Search moves', 'q', 'paralyze the target');
  await wrapper.find('[aria-label="Sort by PP"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['sort'] === 'pp', client);
  const row = wrapper.find('[data-slug="thunderbolt"]');
  await row.trigger('focus');
  expect(wrapper.find('.inspector').text()).toContain('Has a chance to paralyze the target.');
  expect(hud.totalRequests.value).toBe(initial);
  await row.trigger('keydown', { key: 'Enter' });
  await waitFor(() => wrapper.findAll('.holders a').length === 24, client);
  expect(app.router.currentRoute.value.query['move']).toBe('thunderbolt');
  expect(wrapper.find('.parameters').text()).toContain('10%');
  expect(wrapper.find('.parameters').text()).toContain('selected pokemon');
  const first = wrapper.find('.holders a').attributes('href');
  expect(first).toMatch(/^\/\d+\?move=thunderbolt#moves$/);
  await wrapper.find('[aria-label="Next learners"]').trigger('click');
  await waitFor(() => wrapper.find('.holders a').attributes('href') !== first, client);
  expect(wrapper.findAll('.holders a')).toHaveLength(24);
  await wrapper.find('[aria-label="Previous learners"]').trigger('click');
  await waitFor(() => wrapper.find('.holders a').attributes('href') === first, client);
  await wrapper.find('.holders a').trigger('click');
  await waitFor(() => wrapper.find('.learnset .effect a').exists(), client);
  expect(wrapper.find('.learnset .effect a').attributes('href')).toBe('/moves?move=thunderbolt');
});

it('groups regular and hidden ability slots, filters holders and sorts the local index', async ({
  onTestFinished,
}) => {
  const app = await mountApp({
    transport: fixture().transport,
    path: '/abilities?ability=lightning-rod&gen=3&q=absorbs',
  });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('[aria-label="Hidden"] a').exists(), client);
  expect(wrapper.find('.tool-head').text()).toContain('of 284');
  expect(wrapper.find('[aria-label="Regular"] a[href="/104"]').text()).toContain('Cubone');
  expect(wrapper.find('[aria-label="Hidden"] a[href="/25"]').text()).toContain('Pikachu');
  const initial = useFlammeTelemetry().totalRequests.value;
  await wrapper.find('[aria-label="Search holders"]').setValue('Pika');
  expect(wrapper.findAll('.holders a')).toHaveLength(1);
  await wrapper.find('[aria-label="Close details"]').trigger('click');
  await waitFor(() => !app.router.currentRoute.value.query['ability'], client);
  await button(app, 'Reset').trigger('click');
  await waitFor(() => wrapper.find('.tool-head').text().includes('284 of 284'), client);
  await wrapper.find('[aria-label="Sort by Species"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['sort'] === 'speciesCount', client);
  const low = wrapper.find('.item').attributes('data-slug');
  await wrapper.find('[aria-label="Sort by Species"]').trigger('click');
  await waitFor(() => wrapper.find('.item').attributes('data-slug') !== low, client);
  await pick(app, 'Generation', 'Gen IX');
  await waitFor(() => app.router.currentRoute.value.query['gen'] === '9', client);
  expect(wrapper.findAll('.item').every((n) => n.text().includes('IX'))).toBe(true);
  expect(useFlammeTelemetry().totalRequests.value).toBe(initial);
});

it('shows real query completions in the Lens and pauses only its display', async ({
  onTestFinished,
}) => {
  const app = await mountApp({ transport: fixture().transport, path: '/types' });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('.chart').text().includes('324 / 324'), client);
  const hud = useFlammeTelemetry();
  const before = hud.totalRequests.value;
  await wrapper.find('.sensor').trigger('click');
  const readings = () => wrapper.findAll('.metrics b').map((item) => Number(item.text()));
  expect(wrapper.find('.runtime').text()).toMatch(/Vue 3\.6.*Vapor.*\/types/);
  expect(readings()[0]).toBe(before);
  expect(readings()[3]).toBeGreaterThan(0);
  const initial = hud.cacheHits.value;
  await button(app, 'Pause display', '.telemetry').trigger('click');
  await client.query(TypeChart);
  recordLocalRead();
  expect(readings()[1]).toBe(initial);
  expect(hud.cacheHits.value).toBe(initial + 1);
  await button(app, 'Resume', '.telemetry').trigger('click');
  expect(readings().slice(0, 3)).toEqual([before, initial + 1, 1]);
  await button(app, 'Clear history', '.telemetry').trigger('click');
  expect(wrapper.findAll('.event')).toHaveLength(0);
  await client.query(TypeChart);
  expect(readings()[0]).toBe(before);
  expect(hud.cacheHits.value).toBe(initial + 2);
  await button(app, 'Pin', '.telemetry').trigger('click');
  expect(wrapper.find('.pin').attributes('aria-pressed')).toBe('true');
  await wrapper.find('dialog').trigger('keydown', { key: 'Escape' });
  expect(wrapper.find('.telemetry').exists()).toBe(false);
});

it('adds a member optimistically and permits undo or retry after rejection', async ({
  onTestFinished,
}) => {
  const { context, transport } = fixture();
  let reject = true;
  const app = await mountApp({
    path: '/party',
    transport: (request, signal) =>
      reject && request.operationName === 'SetParty'
        ? Promise.resolve({ data: null, errors: [{ message: 'Refused' }] })
        : transport(request, signal),
  });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('.tool-empty').text().includes('Add a member'), client);
  expect(wrapper.findAll('.slot')).toHaveLength(6);
  const add = async () => {
    await button(app, 'Add a member').trigger('click');
    await waitFor(() => wrapper.find('[aria-label="Choose Charizard"]').exists(), client);
    await wrapper.find('[aria-label="Choose Charizard"]').trigger('click');
    await button(app, 'Add to party', 'dialog').trigger('click');
    await waitFor(() => wrapper.find('.sync').text().includes('Save failed'), client);
    expect(wrapper.find('.slot[data-member="6"]').exists()).toBe(true);
    expect(wrapper.find('.party-label').text()).toContain('1 / 6');
    expect(context.party).toEqual([]);
    expect(useFlammeTelemetry().syncEvent.value).toBe('SetParty · parked');
  };
  await add();
  await button(app, 'Undo change').trigger('click');
  await waitFor(() => wrapper.findAll('.slot[data-member]').length === 0, client);
  expect(app.local.queue).toHaveLength(0);
  await add();
  reject = false;
  await button(app, 'Retry save').trigger('click');
  await waitFor(() => app.local.queue.length === 0, client);
  expect(context.party).toEqual([6]);
  expect(useFlammeTelemetry().syncEvent.value).toBe('SetParty · confirmed');
});

for (const sheet of ['Battle Box', 'Add a member']) {
  it('scrolls through the whole roster in ' + sheet, async ({ onTestFinished }) => {
    const app = await mountApp({ transport: fixture().transport, path: '/party' });
    onTestFinished(() => app.dispose());
    const { wrapper, client } = app;
    await waitFor(() => wrapper.find('.slot').exists(), client);
    let intersect: (() => void) | undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(
          readonly callback: (entries: { isIntersecting: boolean }[]) => void,
          readonly options: IntersectionObserverInit,
        ) {}
        observe(target: Element) {
          if (
            this.options.root === wrapper.find('dialog .sheet-content').element &&
            this.options.root.contains(target)
          ) {
            intersect = () => this.callback([{ isIntersecting: true }]);
          }
        }
        disconnect() {}
      },
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    if (sheet === 'Battle Box') await wrapper.find('.party-label').trigger('click');
    else await button(app, 'Add a member').trigger('click');
    const options = () => wrapper.findAll('dialog button[aria-label^="Choose "]');
    await waitFor(() => wrapper.find('dialog .option').exists(), client);
    expect(options()).toHaveLength(40);
    expect(intersect).toBeDefined();
    intersect?.();
    await waitFor(() => options().length === 80, client);
    expect(options().at(-1)?.text()).toContain('Slowbro');
    await wrapper.find('dialog input').setValue('#1025');
    expect(options().map((item) => item.attributes('aria-label'))).toEqual(['Choose Pecharunt']);
    await wrapper.find('dialog [aria-label="Favorite Pecharunt"]').trigger('click');
    await wrapper.find('dialog input').setValue('');
    expect(options()).toHaveLength(40);
    await button(app, 'Favorites', 'dialog').trigger('click');
    expect(wrapper.find('dialog [aria-label="Choose Pecharunt"]').exists()).toBe(true);
  });
}

it('extends the member picker locally and resets its window on search or favorites', async ({
  onTestFinished,
}) => {
  const app = await mountApp({ transport: fixture().transport, path: '/party' });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('.slot').exists(), client);
  await button(app, 'Add a member').trigger('click');
  const options = () => wrapper.findAll('button[aria-label^="Choose "]');
  await waitFor(() => options().length > 0, client);
  const wire = useFlammeTelemetry().totalRequests.value;
  expect(options()).toHaveLength(40);
  await button(app, 'Load more', 'dialog').trigger('click');
  expect(options()).toHaveLength(80);
  const viewport = wrapper.find('dialog .sheet-content');
  Object.defineProperties(viewport.element, {
    scrollHeight: { value: 4800 },
    clientHeight: { value: 400 },
  });
  viewport.element.scrollTop = 4400;
  await viewport.trigger('scroll');
  expect(options()).toHaveLength(120);
  await wrapper.find('dialog input').setValue('Pikachu');
  expect(options()).toHaveLength(1);
  expect(viewport.element.scrollTop).toBe(0);
  await wrapper.find('dialog input').setValue('');
  expect(options()).toHaveLength(40);
  await button(app, 'Load more', 'dialog').trigger('click');
  await button(app, 'Favorites', 'dialog').trigger('click');
  await button(app, 'Favorites', 'dialog').trigger('click');
  expect(options()).toHaveLength(40);
  expect(useFlammeTelemetry().totalRequests.value).toBe(wire);
});

it('keeps move details readable when a learner request fails and retries just that list', async ({
  onTestFinished,
}) => {
  const { transport } = fixture();
  let refused = true;
  const app = await mountApp({
    path: '/moves?move=thunderbolt&type=electric&class=special&q=thunderbolt',
    transport: (request, signal) =>
      refused && request.operationName === 'MoveLearners'
        ? Promise.resolve({ data: null, errors: [{ message: 'Unavailable' }] })
        : transport(request, signal),
  });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('.details [role="alert"]').exists(), client);
  expect(wrapper.find('.details').text()).toContain('paralyze');
  expect(wrapper.find('[data-slug="thunderbolt"]').attributes('aria-pressed')).toBe('true');
  const wire = useFlammeTelemetry().totalRequests.value;
  refused = false;
  await button(app, 'Retry', '.details').trigger('click');
  await waitFor(() => wrapper.findAll('.holders a').length === 24, client);
  expect(useFlammeTelemetry().totalRequests.value).toBe(wire + 1);
});

it('restores the ability index and holders offline without fetching or refiltering remotely', async ({
  onTestFinished,
}) => {
  const adapter = memoryAdapter();
  const path = '/abilities?ability=lightning-rod';
  const first = await mountApp({ adapter, restore: true, path, transport: fixture().transport });
  await waitFor(() => first.wrapper.find('[aria-label="Hidden"] a').exists(), first.client);
  await first.local.persist();
  first.dispose();
  resetTelemetry();
  const second = await mountApp({
    adapter,
    restore: true,
    path,
    online: () => false,
    transport: fixture().transport,
  });
  onTestFinished(() => second.dispose());
  const { wrapper, client } = second;
  await waitFor(() => wrapper.find('[aria-label="Hidden"] a').exists(), client);
  await wrapper.find('[aria-label="Search holders"]').setValue('#0025');
  expect(wrapper.findAll('.holders a')).toHaveLength(1);
  expect(wrapper.find('.holders a').text()).toContain('Pikachu');
  expect(useFlammeTelemetry().totalRequests.value).toBe(0);
  expect(useFlammeTelemetry().cacheHits.value).toBeGreaterThanOrEqual(2);
});

it('warms missing tool indexes once and leaves secondary data on demand', async ({
  onTestFinished,
}) => {
  const { transport } = fixture();
  const app = createAppClient({ fetch: transport, adapter: memoryAdapter() });
  onTestFinished(() => app.dispose());
  await app.ready;
  await app.client.query(TypeChart);
  const prefetch = instrumentTransport(transport, true);
  await warmToolIndexes(app.client, prefetch);
  const hud = useFlammeTelemetry();
  expect(
    hud.events.value
      .filter((e) => e.prefetch)
      .map((e) => e.operationName)
      .toSorted(),
  ).toEqual(['AbilitiesIndex', 'MovesIndex', 'PartyRoster']);
  expect(hud.totalRequests.value).toBe(4);
  await warmToolIndexes(app.client, prefetch);
  expect(hud.totalRequests.value).toBe(4);
  expect(hud.cacheHits.value).toBe(0);
});

it('rejects one incorrect cell even when the server returns 324 matchups', async ({
  onTestFinished,
}) => {
  const { transport } = fixture();
  const app = await mountApp({
    path: '/types?attack=rock&type=fire',
    transport: async (request, signal) => {
      const result = await transport(request, signal);
      if (request.operationName !== 'TypeChart') return result;
      const typeChart = buildFullTypeChart().map((cell) =>
        cell.attack === 'rock' && cell.defense === 'fire'
          ? { attack: cell.attack, defense: cell.defense, multiplier: 1 }
          : cell,
      );
      return { data: { ...result.data, typeChart } };
    },
  });
  onTestFinished(() => app.dispose());
  await waitFor(
    () => app.wrapper.find('.chart .tool-head').text().includes('mismatch'),
    app.client,
  );
  expect(app.wrapper.find('.reading').text()).toContain('Total 2×');
  expect(app.wrapper.findAll('.cell')).toHaveLength(324);
});
