import { memoryAdapter } from '@flamme-graphql/local';
import type { TransportFn } from '@flamme-graphql/runtime';
import { graphql } from 'graphql';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { storedParty, storedTeams, storeParty, teamsOf } from './helpers/teams.js';
import { createContext } from '../server/context.js';
import { createSchema } from '../server/schema.js';
import { buildFullTypeChart, formatMultiplier } from '../shared/type-chart.js';
import { createAppClient } from '../src/client.js';
import MovesIndex from '../src/documents/MovesIndex.gql';
import TypeChart from '../src/documents/TypeChart.gql';
import { executeOfflineGraphQL } from '../src/offline-graphql.js';
import { TEAMS_KEY } from '../src/device-teams.js';
import { warmToolIndexes } from '../src/tool-warm.js';
import {
  instrumentTransport,
  recordLocalRead,
  resetTelemetry,
  useFlammeTelemetry,
} from '../src/telemetry.js';

/** How often the wire was asked for one operation. */
function readsOf(name: string) {
  return useFlammeTelemetry().events.value.filter((event) => event.operationName === name).length;
}

function fixture() {
  const schema = createSchema(createContext());
  const transport: TransportFn = async ({ query, variables }) => {
    const { data, errors } = await graphql({ schema, source: query, variableValues: variables });
    if (errors) throw errors[0];
    return { data: data ?? null };
  };
  return { transport };
}

beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetTelemetry();
  localStorage.clear();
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
  await app.client.query(MovesIndex, { policy: 'CacheOnly' });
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

it('manages saved teams and switches them from the dock', async ({ onTestFinished }) => {
  const { transport } = fixture();
  storeParty(6);
  const app = await mountApp({ transport, path: '/party' });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('[aria-label="Replace Charizard"]').exists(), client);
  expect(button(app, 'Delete').attributes('disabled')).toBeDefined();
  await button(app, 'Rename').trigger('click');
  await wrapper.find('[aria-label="Team name"]').setValue('Sun');
  await button(app, 'Save name', 'dialog').trigger('click');
  await button(app, 'New team').trigger('click');
  await waitFor(() => !storedParty().length, client);
  expect(wrapper.findAll('.slot[data-member]')).toHaveLength(0);
  await wrapper.find('[aria-label="Switch to Sun"]').trigger('click');
  await waitFor(() => storedParty()[0] === 6, client);
  await button(app, 'Duplicate').trigger('click');
  await waitFor(
    () => wrapper.find('.team-choice[aria-pressed=true]').text().includes('Sun Copy'),
    client,
  );
  await wrapper.find('[aria-label="Remove Charizard"]').trigger('click');
  await waitFor(() => !storedParty().length, client);
  await button(app, 'Delete').trigger('click');
  await button(app, 'Delete team', 'dialog').trigger('click');
  await waitFor(() => storedParty()[0] === 6, client);
  expect(wrapper.findAll('.team-choice')).toHaveLength(2);
  expect(wrapper.find('[aria-label="Replace Charizard"]').exists()).toBe(true);
  await wrapper.find('.party-label').trigger('click');
  await wrapper.find('dialog [aria-label="Switch to Team 2"]').trigger('click');
  await waitFor(() => !storedParty().length, client);
  expect(wrapper.find('.party-label').text()).toContain('0 / 6');
  await wrapper.find('dialog [aria-label="Switch to Sun"]').trigger('click');
  await waitFor(() => storedParty()[0] === 6, client);
  expect(wrapper.find('.party-label').text()).toContain('1 / 6');
  await waitFor(() => wrapper.find('[aria-label="Search species"]').exists(), client);
  await wrapper.find('[aria-label="Search species"]').setValue('Pikachu');
  await wrapper.find('[aria-label="Choose Pikachu"]').trigger('click');
  await waitFor(() => storedParty().length === 2, client);
  expect(storedParty()).toEqual([6, 25]);
  await wrapper.find('dialog [aria-label="Remove #0025"]').trigger('click');
  await waitFor(() => storedParty().length === 1, client);
  expect(storedParty()).toEqual([6]);
});

it('builds four unique moves from a real learnset and covers attacks per member', async ({
  onTestFinished,
}) => {
  const { transport } = fixture();
  storeParty(6, 9);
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
  await waitFor(() => app.router.currentRoute.value.query['view'] === 'offense', client);
  expect(wrapper.find('.coverage').text()).toContain('STAB fallback');
  expect(wrapper.find('.attack').text()).toContain('grass');
  await open();
  expect(wrapper.find('[aria-label="Solar Power"]').text()).toContain('Hidden');
  await wrapper.find('[aria-label="Solar Power"]').trigger('click');
  expect(wrapper.find('dialog .notice').exists()).toBe(false);
  await pick(app, 'Held item', 'Charizardite Y');
  await pick(app, 'Stat alignment', 'Jolly+Spe / −SpA');
  const hp = wrapper.find('input[aria-label="HP Stat Points"]');
  expect(wrapper.find('output[aria-label="HP at level 50"]').text()).toBe('153');
  const left = (points: number) =>
    waitFor(
      () =>
        wrapper
          .find('.budget')
          .text()
          .includes(points + ' / 66 left'),
      client,
    );
  await hp.setValue('32');
  await left(34);
  await wrapper.find('input[aria-label="Atk Stat Points"]').setValue('32');
  await left(2);
  await wrapper.find('input[aria-label="Spe Stat Points"]').setValue('32');
  await left(0);
  expect(wrapper.find('output[aria-label="HP at level 50"]').text()).toBe('185');
  expect(wrapper.find('output[aria-label="Spe at level 50"]').text()).toBe('134');
  expect(wrapper.find('[aria-label="Increase Spe"]').attributes('disabled')).toBeDefined();
  expect(wrapper.find('dialog a[href="/items?item=charizardite-y"]').exists()).toBe(true);
  await pick(app, 'Move type', 'Fire');
  expect((await find('Flamethrower')).text()).toContain('STAB');
  expect(wrapper.findAll('dialog .move-choice')).toHaveLength(1);
  expect((await find('Earthquake')).exists()).toBe(false);
  await pick(app, 'Move type', 'All types');
  await (await find('Roost')).trigger('click');
  await waitFor(() => wrapper.find('.attack').exists(), client);
  expect(wrapper.find('.coverage').text()).toContain('STAB fallback');
  await (await find('Earthquake')).trigger('click');
  await (await find('Dragon Claw')).trigger('click');
  await (await find('Crunch')).trigger('click');
  expect((await find('Flamethrower')).attributes('disabled')).toBeDefined();
  await button(app, 'Done', 'dialog').trigger('click');
  await waitFor(() => !app.router.currentRoute.value.query['sheet'], client);
  await waitFor(() => wrapper.find('.coverage').text().includes('Moves (3)'), client);
  const effective = wrapper.find('.attack').text();
  expect(effective).toContain('electric');
  expect(effective).toContain('ground');
  expect(effective).not.toContain('grass');
  const member = wrapper.find('.slot[data-member="6"]');
  expect(member.text()).toContain('Earthquake');
  expect(member.text()).toContain('Solar Power');
  expect(member.text()).toContain('Charizardite Y');
  expect(JSON.parse(localStorage.getItem(TEAMS_KEY) ?? '{}')).toMatchObject({
    teams: [
      {
        members: [
          {
            id: 6,
            moves: ['roost', 'earthquake', 'dragon-claw', 'crunch'],
            ability: 'solar-power',
            item: 'charizardite-y',
            alignment: 'Jolly',
            points: [32, 32, 0, 0, 0, 2],
          },
          { id: 9, moves: [] },
        ],
      },
    ],
  });
  await button(app, 'Duplicate').trigger('click');
  await open();
  await wrapper.find('[aria-label="Remove Earthquake"]').trigger('click');
  await pick(app, 'Held item', 'None');
  await button(app, 'Done', 'dialog').trigger('click');
  await waitFor(() => !app.router.currentRoute.value.query['sheet'], client);
  expect(wrapper.find('.slot[data-member="6"] .badges').text()).not.toContain('Charizardite');
  expect(wrapper.find('.attack').text()).not.toContain('electric');
  await wrapper.find('[aria-label="Switch to Team 1"]').trigger('click');
  await waitFor(() => wrapper.find('.attack').text().includes('electric'), client);
  expect(wrapper.find('.slot[data-member="6"] .badges').text()).toContain('Charizardite Y');
  await wrapper.find('.party-label').trigger('click');
  expect(wrapper.find('dialog').text()).toContain('Earthquake');
});

it('loads an unvisited learnset and calculates move coverage with the offline engine', async ({
  onTestFinished,
}) => {
  storeParty(448);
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
  await waitFor(() => move.attributes('aria-pressed') === 'true', client);
  expect(storedTeams().teams[0]?.members[0]?.moves).toEqual(['aura-sphere']);
  await button(app, 'Done', 'dialog').trigger('click');
  await waitFor(() => !app.router.currentRoute.value.query['sheet'], client);
  await button(app, 'Offense').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['view'] === 'offense', client);
  await waitFor(() => wrapper.find('.coverage').text().includes('Moves (1)'), client);
  expect(wrapper.find('.coverage').text()).not.toContain('STAB fallback');
  expect(wrapper.find('.attack').text()).toContain('normal');
  expect(wrapper.find('.attack').text()).not.toContain('fairy');
});

it('previews a replacement without writing, and arranges the team offline with nothing to sync', async ({
  onTestFinished,
}) => {
  const { transport } = fixture();
  storeParty(6, 9);
  let online = true;
  const app = await mountApp({ transport, path: '/party', online: () => online });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('.counts[data-type="rock"]').exists(), client);
  expect(wrapper.findAll('button.counts')).toHaveLength(18);
  await wrapper.find('.counts[data-type="rock"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['type'] === 'rock', client);
  expect(wrapper.find('.slot[data-member="6"] .hit').text()).toBe('4×');
  expect(wrapper.find('.slot[data-member="9"] .hit').exists()).toBe(false);
  expect(wrapper.findAll('.slot[data-affected=true]')).toHaveLength(1);
  await button(app, 'Offense').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['view'] === 'offense', client);
  expect(wrapper.find('.attack').text()).toContain('grass');
  await wrapper.find('[aria-label="Replace Charizard"]').trigger('click');
  await waitFor(() => wrapper.find('[aria-label="Choose Blastoise"]').exists(), client);
  expect(wrapper.find('[aria-label="Choose Blastoise"]').attributes('disabled')).toBeDefined();
  const hud = useFlammeTelemetry();
  const wire = hud.totalRequests.value;
  await wrapper.find('dialog input').setValue('#0025');
  expect(wrapper.find('.coverage-preview').text()).toContain('rock');
  expect(storedParty()).toEqual([6, 9]);
  expect(hud.totalRequests.value).toBe(wire);
  await wrapper.find('[aria-label="Choose Pikachu"]').trigger('click');
  await waitFor(() => storedParty()[0] === 25, client);
  online = false;
  window.dispatchEvent(new Event('offline'));
  await wrapper.find('[aria-label="Move down Pikachu"]').trigger('click');
  await waitFor(() => wrapper.find('.slot').attributes('data-member') === '9', client);
  expect(storedParty()).toEqual([9, 25]);
  expect(app.local.status.pending).toBe(0);
  expect(wrapper.find('[data-testid="sync-status"]').text()).toBe('Offline');
  expect(wrapper.findAll('.slot[data-member]').map((n) => n.attributes('data-member'))).toEqual([
    '9',
    '25',
  ]);
  await waitFor(() => document.activeElement?.tagName === 'BUTTON', client);
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Replace Pikachu');
  await wrapper.find('[aria-label="Remove Blastoise"]').trigger('click');
  await waitFor(() => storedParty().length === 1, client);
  await button(app, 'Clear party').trigger('click');
  await button(app, 'Cancel', 'dialog').trigger('click');
  expect(storedParty()).toEqual([25]);
  await button(app, 'Clear party').trigger('click');
  await button(app, 'Clear party', 'dialog').trigger('click');
  await waitFor(() => storedParty().length === 0, client);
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
  await waitFor(() => wrapper.find('.chart .tool-meta').text() === '', client);
  expect(wrapper.find('.reading strong').text()).toBe('4×');
  expect(wrapper.findAll('.pair b').map((factor) => factor.text())).toEqual(['2×', '2×']);
  expect(wrapper.find('.match a').attributes('href')).toBe('/dex?type=fire&type2=flying');
  expect(wrapper.find('[aria-label="ground against fire / flying 0×"]').text()).toContain('0×');
  expect(wrapper.find('[aria-label="grass against fire / flying ¼×"]').exists()).toBe(true);
  expect(wrapper.find('[aria-label="fire moves hit steel for 2×"]').exists()).toBe(true);
  expect(wrapper.find('[aria-label="flying moves hit fighting for 2×"]').exists()).toBe(true);
  await app.router.replace('/types?attack=normal&type=fire&type2=flying');
  await waitFor(() => wrapper.find('.reading strong').text() === 'Neutral', client);
  expect(wrapper.find('.pair b').exists()).toBe(false);
  expect(wrapper.find('.chart').text()).not.toContain('1×');
  await wrapper.find('[aria-label="rock against fire / flying 4×"]').trigger('click');
  await waitFor(() => wrapper.find('.reading').text().includes('4×'), client);
  await button(app, 'Full chart').trigger('click');
  await waitFor(() => wrapper.find('#chart .selector').exists(), client);
  const labels: string[] = [];
  const keys = wrapper.findAll('#chart .selector button');
  async function readRow(index: number): Promise<void> {
    const key = keys[index];
    if (!key) return;
    await key.trigger('click');
    await waitFor(() => key.attributes('aria-pressed') === 'true', client);
    labels.push(...wrapper.findAll('#chart .cell').map((b) => b.attributes('aria-label') ?? ''));
    await readRow(index + 1);
  }
  await readRow(0);
  expect(labels.toSorted()).toEqual(
    buildFullTypeChart()
      .map(
        ({ attack, defense, multiplier }) =>
          attack +
          ' against ' +
          defense +
          ' ' +
          (multiplier === 1 ? 'Neutral' : formatMultiplier(multiplier)),
      )
      .toSorted(),
  );
  await wrapper.find('.selector button[data-type="rock"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['attack'] === 'rock', client);
  await wrapper
    .find('.selector button[data-type="rock"]')
    .trigger('keydown', { key: 'ArrowRight' });
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Attack with steel');
  await wrapper.find('.selector button[data-type="steel"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['attack'] === 'steel', client);
  expect(wrapper.find('.cell[aria-label="steel against fire ½×"]').attributes('aria-pressed')).toBe(
    'true',
  );
  await wrapper.find('.selector button[data-type="steel"]').trigger('keydown', { key: 'Escape' });
  await waitFor(() => !app.router.currentRoute.value.query['attack'], client);
  expect(wrapper.find('.cell[aria-pressed=true]').exists()).toBe(false);
  await wrapper.find('.selector button[data-type="water"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['attack'] === 'water', client);
  expect(wrapper.find('.cell[aria-label="water against fire 2×"]').attributes('data-hit')).toBe(
    '2',
  );
  await button(app, 'Matchups').trigger('click');
  await waitFor(() => !app.router.currentRoute.value.query['view'], client);
  expect(wrapper.find('.reading strong').text()).toBe('2×');
  await wrapper.find('.keypad [data-type="ground"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['type'] === 'ground', client);
  await wrapper.find('[aria-label="Add a second type"]').trigger('click');
  await wrapper.find('.keypad [data-type="rock"]').trigger('click');
  await waitFor(() => wrapper.find('.reading').text().includes('4×'), client);
  expect(wrapper.find('.match a').attributes('href')).toBe('/dex?type=ground&type2=rock');
});

it('reads all single attacks and targets on a narrow screen without a saved query', async ({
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
  expect(wrapper.find('.reading').text()).toContain('0×');
  await button(app, 'Full chart').trigger('click');
  await waitFor(() => wrapper.find('#chart .selector').exists(), client);
  expect(wrapper.findAll('.selector button')).toHaveLength(18);
  expect(wrapper.findAll('.cell')).toHaveLength(18);
  expect(wrapper.find('.cell[aria-label="electric against normal Neutral"]').text()).toBe('normal');
  await wrapper.find('.selector button[data-type="ice"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['attack'] === 'ice', client);
  expect(wrapper.find('.cell[aria-label="ice against ground 2×"]').attributes('aria-pressed')).toBe(
    'true',
  );
  await wrapper.find('.cell[data-type="rock"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['type'] === 'rock', client);
  expect(wrapper.find('.cell[aria-pressed=true]').attributes('aria-label')).toBe(
    'ice against rock Neutral',
  );
  await wrapper.find('.selector button[data-type="normal"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['attack'] === 'normal', client);
  expect(wrapper.find('.cell[aria-pressed=true]').attributes('aria-label')).toBe(
    'normal against rock ½×',
  );
  await button(app, 'Defending').trigger('click');
  await waitFor(() => wrapper.find('[aria-label="Defend with steel"]').exists(), client);
  await wrapper.find('[aria-label="Defend with steel"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['type'] === 'steel', client);
  expect(
    wrapper
      .findAll('.cell[data-hit="2"]')
      .map((cell) => cell.text())
      .toSorted(),
  ).toEqual(['fighting', 'fire', 'ground']);
  expect(wrapper.find('.cell[data-hit="0"]').text()).toBe('poison');
});

it('returns a keyboard player to the first type of a pair, whatever the order of the keys', async ({
  onTestFinished,
}) => {
  const app = await mountApp({
    transport: fixture().transport,
    path: '/types?type=steel&type2=fire&view=chart',
  });
  onTestFinished(() => app.dispose());
  await button(app, 'Matchups').trigger('click');
  await waitFor(() => document.activeElement?.closest('.keypad') !== null, app.client);
  expect(document.activeElement?.getAttribute('data-type')).toBe('steel');
});

it('keeps a single type when the second repeats and lets the player test its own moves', async ({
  onTestFinished,
}) => {
  const app = await mountApp({
    transport: fixture().transport,
    path: '/types?type=Water&type2=water&attack=electric',
  });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  expect(wrapper.find('.match a').attributes('href')).toBe('/dex?type=water');
  expect(wrapper.find('.reading strong').text()).toBe('2×');
  await wrapper.find('.keypad button[data-type="fire"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['type'] === 'fire', client);
  expect(app.router.currentRoute.value.query['type2']).toBeUndefined();
  await wrapper.find('.keypad button[data-type="water"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['type'] === 'water', client);
  expect(app.router.currentRoute.value.query['type2']).toBeUndefined();
  await wrapper.find('[aria-label="Add a second type"]').trigger('click');
  await wrapper.find('.keypad button[data-type="ground"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['type2'] === 'ground', client);
  expect(wrapper.find('.reading strong').text()).toBe('0×');
  await wrapper.find('.source[data-type="ground"]').trigger('click');
  await waitFor(() => wrapper.find('.cell[aria-pressed=true]').exists(), client);
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Attack with ground');
  expect(wrapper.find('.cell[aria-pressed=true]').attributes('aria-label')).toBe(
    'ground against water Neutral',
  );
  expect(wrapper.find('.cell[data-type="electric"]').attributes('data-hit')).toBe('2');
  expect(wrapper.find('.match a').attributes('href')).toBe('/dex?type=water&type2=ground');
});

it('looks up a species, then pairs its first type with a type that covers a weakness', async ({
  onTestFinished,
}) => {
  const app = await mountApp({ transport: fixture().transport, path: '/types?type=grass' });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await wrapper.find('[aria-label="Look up Pokémon"]').trigger('click');
  await waitFor(() => wrapper.find('dialog [aria-label="Search species"]').exists(), client);
  await wrapper.find('dialog [aria-label="Search species"]').setValue('Charizard');
  await wrapper.find('[aria-label="Choose Charizard"]').trigger('click');
  await waitFor(
    () => wrapper.find('.match a').attributes('href') === '/dex?type=fire&type2=flying',
    client,
  );
  expect(wrapper.find('.match').text()).toContain('Charizard');
  await wrapper.find('[aria-label="Remove flying"]').trigger('click');
  await waitFor(() => wrapper.find('.match a').attributes('href') === '/dex?type=fire', client);
  const example = wrapper.find('.identify').text();
  expect(example).not.toBe('Charizard');
  await wrapper.find('[aria-label="Show another Pokémon"]').trigger('click');
  expect(wrapper.find('.identify').text()).not.toBe(example);
  await wrapper.find('[aria-label="Choose first type, fire"]').trigger('click');
  await wrapper.find('.keypad [data-type="electric"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['type'] === 'electric', client);
  await wrapper.find('[aria-label="Compare second types"]').trigger('click');
  await waitFor(() => wrapper.find('.partners [data-type="flying"]').exists(), client);
  expect(wrapper.find('.partners [data-type="flying"]').attributes('aria-label')).toContain(
    'ground',
  );
  await wrapper.find('.partners [data-type="flying"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['type2'] === 'flying', client);
  expect(wrapper.find('[aria-label="ground against electric / flying 0×"]').exists()).toBe(true);
});

it('searches effects and filters power, priority, class and type locally, then searches the whole learner list', async ({
  onTestFinished,
}) => {
  const app = await mountApp({ transport: fixture().transport, path: '/moves' });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  const hud = useFlammeTelemetry();
  await waitFor(() => wrapper.find('.tally').text() === '797', client);
  async function filter(label: string, key: string, input: string) {
    if (key === 'type' || key === 'class' || key === 'priority') {
      await button(app, input, '[role="group"][aria-label="' + label + '"]').trigger('click');
    } else {
      await wrapper.find('[aria-label="' + label + '"]').setValue(input);
    }
    await waitFor(() => app.router.currentRoute.value.query[key] === input, client);
  }
  await wrapper.find('.filter-toggle').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['sheet'] === 'filters', client);
  await filter('Move type', 'type', 'electric');
  await filter('Damage class', 'class', 'Special');
  await filter('Minimum power', 'min', '90');
  await filter('Maximum power', 'max', '90');
  await filter('Move priority', 'priority', '0');
  await wrapper.find('[aria-label="Sort by PP"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['sort'] === 'pp', client);
  await wrapper.find('dialog .primary').trigger('click');
  await waitFor(() => !app.router.currentRoute.value.query['sheet'], client);
  await filter('Search moves', 'q', 'paralyze the target');
  const row = wrapper.find('[data-slug="thunderbolt"]');
  await row.trigger('focus');
  expect(wrapper.find('.inspector').text()).toContain('Has a chance to paralyze the target.');
  expect(readsOf('MovesIndex')).toBe(1);
  await row.trigger('keydown', { key: 'Enter' });
  await waitFor(() => wrapper.findAll('.holders a').length === 36, client);
  expect(app.router.currentRoute.value.query['move']).toBe('thunderbolt');
  expect(wrapper.find('.parameters').text()).toContain('10%');
  expect(wrapper.find('.parameters').text()).toContain('selected Pokémon');
  const first = wrapper.find('.holders a').attributes('href');
  expect(first).toMatch(/^\/\d+\?move=thunderbolt#moves$/);
  const reads = hud.totalRequests.value;
  await wrapper.find('[aria-label="Search learners"]').setValue('Terapagos');
  expect(wrapper.findAll('.holders a')).toHaveLength(1);
  expect(wrapper.find('.holders a').attributes('href')).toBe('/1024?move=thunderbolt#moves');
  await wrapper.find('[aria-label="Search learners"]').setValue('');
  expect(wrapper.find('.holders a').attributes('href')).toBe(first);
  expect(hud.totalRequests.value).toBe(reads);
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
  expect(wrapper.find('.tally').text()).toContain('of 284');
  expect(wrapper.find('[aria-label="Regular"] a[href="/104"]').text()).toContain('Cubone');
  expect(wrapper.find('[aria-label="Hidden"] a[href="/25"]').text()).toContain('Pikachu');
  await wrapper.find('[aria-label="Search holders"]').setValue('Pika');
  expect(wrapper.findAll('.holders a')).toHaveLength(1);
  await wrapper.find('[aria-label="Close details"]').trigger('click');
  await waitFor(() => !app.router.currentRoute.value.query['ability'], client);
  await wrapper.find('.filter-toggle').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['sheet'] === 'filters', client);
  await button(app, 'Reset', 'dialog').trigger('click');
  await waitFor(() => wrapper.find('.tally').text() === '284', client);
  await wrapper.find('[aria-label="Sort by Species"]').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['sort'] === 'speciesCount', client);
  const low = wrapper.find('.item').attributes('data-slug');
  await wrapper.find('[aria-label="Sort by Species"]').trigger('click');
  await waitFor(() => wrapper.find('.item').attributes('data-slug') !== low, client);
  await button(app, 'Gen IX', 'dialog').trigger('click');
  await waitFor(() => app.router.currentRoute.value.query['gen'] === '9', client);
  expect(wrapper.findAll('.item').every((n) => n.text().includes('IX'))).toBe(true);
  expect(readsOf('AbilitiesIndex')).toBe(1);
});

it('shows real query completions in the Lens and pauses only its display', async ({
  onTestFinished,
}) => {
  const app = await mountApp({ transport: fixture().transport, path: '/types' });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('.chart .tool-meta').text() === '', client);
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

it('keeps a member the storage refuses for the session, and stores it with the next change', async ({
  onTestFinished,
}) => {
  const app = await mountApp({ transport: fixture().transport, path: '/party' });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('.slot .choose').text().includes('Add a member'), client);
  expect(wrapper.findAll('.slot')).toHaveLength(6);
  const add = async (slot: number, name: string) => {
    await wrapper.find('[aria-label="Add member to slot ' + slot + '"]').trigger('click');
    await waitFor(() => wrapper.find('[aria-label="Choose ' + name + '"]').exists(), client);
    await wrapper.find('[aria-label="Choose ' + name + '"]').trigger('click');
    await waitFor(() => wrapper.find('[aria-label="Replace ' + name + '"]').exists(), client);
  };
  const quota = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  onTestFinished(() => quota.mockRestore());
  await add(1, 'Charizard');
  expect(wrapper.find('.sync').text()).toContain('Session only');
  expect(wrapper.find('.party-label').text()).toContain('1 / 6');
  expect(storedParty()).toEqual([]);
  quota.mockRestore();
  await add(2, 'Bulbasaur');
  expect(wrapper.find('.sync').text()).toContain('On device');
  expect(storedParty()).toEqual([6, 1]);
});

for (const sheet of ['Battle Box', 'Add a member']) {
  it('scrolls through the whole roster in ' + sheet, async ({ onTestFinished }) => {
    const app = await mountApp({ transport: fixture().transport, path: '/party' });
    onTestFinished(() => app.dispose());
    const { wrapper, client } = app;
    await waitFor(() => wrapper.find('.slot').exists(), client);
    if (sheet === 'Battle Box') await wrapper.find('.party-label').trigger('click');
    else await wrapper.find('[aria-label="Add member to slot 1"]').trigger('click');
    const options = () => wrapper.findAll('dialog button[aria-label^="Choose "]');
    await waitFor(() => wrapper.find('dialog .option').exists(), client);
    const initial = options().length;
    const input = wrapper.find('dialog input');
    const panel = wrapper.find('dialog .picker-window');
    expect(initial).toBeLessThan(40);
    expect(panel.attributes('aria-rowcount')).toBe('1025');
    const wire = useFlammeTelemetry().totalRequests.value;
    await input.trigger('keydown', { key: 'End' });
    expect(options().at(-1)?.text()).toContain('Pecharunt');
    expect(panel.element.scrollTop).toBeGreaterThan(70000);
    expect(input.attributes('aria-activedescendant')).toBe(
      wrapper.find('dialog .option[aria-selected=true]').attributes('id'),
    );
    await input.trigger('keydown', { key: 'Home' });
    expect(options()[0]?.text()).toContain('Bulbasaur');
    panel.element.scrollTop = 4400;
    await panel.trigger('scroll');
    expect(options().some((row) => row.text().includes('Poliwrath'))).toBe(true);
    await wrapper.find('dialog input').setValue('ピカチュウ');
    expect(options().map((item) => item.attributes('aria-label'))).toEqual(['Choose Pikachu']);
    expect(panel.element.scrollTop).toBe(0);
    await wrapper.find('dialog input').setValue('#1025');
    expect(options().map((item) => item.attributes('aria-label'))).toEqual(['Choose Pecharunt']);
    expect(useFlammeTelemetry().totalRequests.value).toBe(wire);
    await wrapper.find('dialog [aria-label="Favorite Pecharunt"]').trigger('click');
    await wrapper.find('dialog input').setValue('');
    expect(options()).toHaveLength(initial);
    await button(app, 'Favorites', 'dialog').trigger('click');
    expect(wrapper.find('dialog [aria-label="Choose Pecharunt"]').exists()).toBe(true);
  });
}

it('keeps move details readable when a learner request fails and retries just that list', async ({
  onTestFinished,
}) => {
  const { transport } = fixture();
  let refused = true;
  const app = await mountApp({
    path: '/moves?move=thunderbolt&type=electric&class=special&q=thunderbolt',
    transport: (request, signal) =>
      refused && request.operationName.startsWith('MoveLearners')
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
  await waitFor(() => wrapper.findAll('.holders a').length === 36, client);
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
  ).toEqual(['AbilitiesIndex', 'ChampionsItems', 'ItemsIndex', 'MovesIndex', 'SpeciesList']);
  expect(hud.totalRequests.value).toBe(6);
  await warmToolIndexes(app.client, prefetch);
  expect(hud.totalRequests.value).toBe(6);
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
    () => app.wrapper.find('.chart .tool-meta').text().includes('mismatch'),
    app.client,
  );
  expect(app.wrapper.find('.reading').text()).toContain('2×');
  await button(app, 'Full chart').trigger('click');
  await waitFor(() => app.wrapper.find('.cell[aria-pressed=true]').exists(), app.client);
  expect(app.wrapper.find('.cell[aria-pressed=true]').attributes('aria-label')).toBe(
    'rock against fire 2×',
  );
});

it('finds Mega Stones, Champions items and linked evolution paths in the Bag without a second read', async ({
  onTestFinished,
}) => {
  const app = await mountApp({
    transport: fixture().transport,
    path: '/items?item=charizardite-y',
  });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  await waitFor(() => wrapper.find('.bag-detail [href="/6"]').exists(), client);
  const reads = useFlammeTelemetry().totalRequests.value;
  expect(wrapper.find('.bag-detail').text()).toContain('Mega Charizard Y');
  expect(wrapper.find('.bag-detail .item-facts').text()).not.toContain('Price');
  expect(wrapper.find('.bag-detail .item-facts').text()).toContain('Fling power');
  await wrapper.find('[aria-label="Search items"]').setValue('Water Stone');
  await waitFor(() => wrapper.find('[data-slug="water-stone"]').exists(), client);
  await wrapper.find('[data-slug="water-stone"]').trigger('click');
  await waitFor(() => wrapper.find('.bag-detail [href="/134#evolution"]').exists(), client);
  expect(wrapper.find('.bag-detail [href="/133#evolution"]').text()).toContain('Eevee');
  expect(wrapper.find('.bag-detail .display-case + p').text()).toContain('evolve');
  expect(wrapper.find('.paths h3').text()).toBe('Use Water Stone');
  expect(wrapper.find('.paths + .item-facts').text()).toContain('Price');
  expect(wrapper.findAll('.paths .pair')).toHaveLength(6);
  expect(
    wrapper
      .find('.bag-detail')
      .text()
      .match(/Vaporeon/g),
  ).toHaveLength(1);
  await wrapper.find('[aria-label="Search items"]').setValue('');
  await waitFor(() => !app.router.currentRoute.value.query['q'], client);
  await wrapper.find('[aria-label="Champions only"]').trigger('click');
  await waitFor(() => wrapper.find('.tally').text().includes('178 of'), client);
  expect(useFlammeTelemetry().totalRequests.value).toBe(reads);
});

it('limits Mega Stones by species and marks competing items and Mega Evolutions', async ({
  onTestFinished,
}) => {
  storeParty(6, 9);
  const app = await mountApp({ transport: fixture().transport, path: '/party' });
  onTestFinished(() => app.dispose());
  const { wrapper, client } = app;
  const team = teamsOf(app);
  await waitFor(() => wrapper.find('[aria-label="Edit Charizard loadout"]').exists(), client);
  await wrapper.find('[aria-label="Edit Charizard loadout"]').trigger('click');
  await waitFor(
    () => wrapper.find('dialog [aria-label="Held item"].options').text().includes('Charizardite X'),
    client,
  );
  const stones = wrapper.find('dialog [aria-label="Held item"].options').text();
  expect(stones).toContain('Charizardite Y');
  expect(stones).not.toContain('Blastoisinite');
  await team.train(6, { item: 'charizardite-x' });
  await team.train(9, { item: 'blastoisinite' });
  await waitFor(() => wrapper.find('dialog .warning').exists(), client);
  expect(wrapper.find('dialog .warning').text()).toContain('One Mega Evolution per battle');
  await team.train(6, { item: 'leftovers' });
  await team.train(9, { item: 'leftovers' });
  await waitFor(() => wrapper.findAll('.gear.conflict').length === 2, client);
  expect(wrapper.find('.workbench .warning').text()).toContain('Leftovers');
  expect(wrapper.find('dialog .warning').text()).not.toContain('Mega');
});
