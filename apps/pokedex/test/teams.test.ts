/**
 * The promises about teams: they live on the device, no change waits for a network, and nobody loses
 * one to an update, a refused write, an expired snapshot or a second tab.
 *
 * Each app here is the real client over the real schema. Two apps on one `localStorage` are two tabs:
 * jsdom sends no `storage` event to the window that wrote, so {@link tellOtherTabs} sends the one a
 * browser would.
 */
import { memoryAdapter } from '@flamme-graphql/local';
import type { TransportFn, TransportRequest } from '@flamme-graphql/runtime';
import { graphql } from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSchema } from '../server/schema.js';
import { DEFAULT_POKEDEX_MAX_AGE, LOCAL_SNAPSHOT_KEY } from '../src/client.js';
import { FIRST_PARTY_KEY, TEAMS_KEY } from '../src/device-teams.js';
import {
  changeTeams,
  MAX_MEMBER_MOVES,
  MAX_PARTY_SLOTS,
  MAX_TEAMS,
  NEW_TEAMS,
  readSavedTeams,
  UNTRAINED,
  type SavedTeams,
  type TeamChange,
} from '../src/saved-teams.js';
import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { storedParty, storedTeams, storeParty, teamsOf } from './helpers/teams.js';

const schema = createSchema();
const apps: MountedApp[] = [];

afterEach(() => {
  for (const app of apps.splice(0)) app.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** A network over the real schema that remembers what it was asked. */
function network() {
  const requests: TransportRequest[] = [];
  const transport: TransportFn = async (request) => {
    requests.push(request);
    const { query: source, variables: variableValues } = request;
    const { data, errors } = await graphql({ schema, source, variableValues });
    if (errors?.[0]) throw errors[0];
    return { data: data ?? null };
  };
  const asked = (name: string) => requests.filter(({ operationName }) => operationName === name);
  return { transport, requests, asked };
}

async function open(options: Partial<Parameters<typeof mountApp>[0]> = {}): Promise<MountedApp> {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const app = await mountApp({
    path: '/party',
    restore: true,
    transport: network().transport,
    ...options,
  });
  apps.push(app);
  if (options.path === undefined)
    await waitFor(() => app.wrapper.find('.team-choice').exists(), app.client);
  return app;
}

const blocked = async () => {
  throw new DOMException('blocked', 'SecurityError');
};

function tellOtherTabs(): void {
  window.dispatchEvent(new StorageEvent('storage', { key: TEAMS_KEY }));
}

const shows = (app: MountedApp, name: string) =>
  app.wrapper.find(`[aria-label="Replace ${name}"]`).exists();

describe('a change to a team', () => {
  it('is stored at once while offline, never waits to sync and survives a reload', async () => {
    storeParty(6);
    const adapter = memoryAdapter();
    const first = await open({ adapter });
    await waitFor(() => shows(first, 'Charizard'), first.client);
    await first.local.persist();
    first.dispose();
    apps.length = 0;

    const offline = { adapter, online: () => false };
    const second = await open(offline);
    const teams = teamsOf(second);
    await teams.train(6, { item: 'leftovers', points: [32, 0, 0, 0, 0, 32] });
    await teams.toggleMember(25);
    expect(second.local.queue).toEqual([]);
    expect(second.wrapper.find('[data-testid="sync-status"]').text()).toBe('Offline');
    expect(storedTeams().teams[0]?.members).toEqual([
      { ...UNTRAINED, id: 6, item: 'leftovers', points: [32, 0, 0, 0, 0, 32] },
      { ...UNTRAINED, id: 25 },
    ]);
    second.dispose();
    apps.length = 0;

    const third = await open(offline);
    expect(teamsOf(third).partyIds.value).toEqual([6, 25]);
    expect(third.wrapper.find('[data-member="6"] .gear').text()).toMatch(/leftovers/i);
  });

  it('is on screen before the device answers, and gone again when the device refuses it', async () => {
    storeParty(6);
    const gate = new EventTarget();
    const held = new Promise((resolve) => gate.addEventListener('open', resolve));
    let slow = false;
    const app = await open({
      teams: {
        get: async (key) => {
          if (slow) await held;
          return localStorage.getItem(key);
        },
        set: async (key, value) => localStorage.setItem(key, value),
        remove: async (key) => localStorage.removeItem(key),
      },
    });
    slow = true;
    const adding = teamsOf(app).toggleMember(25);
    await waitFor(() => app.wrapper.find('[data-member="25"]').exists(), app.client);
    expect(storedParty()).toEqual([6]);
    storeParty(9);
    gate.dispatchEvent(new Event('open'));
    await adding;
    await waitFor(() => !app.wrapper.find('[data-member="25"]').exists(), app.client);
    expect(app.wrapper.find('.sync').text()).toContain('Save failed');
    expect(storedParty()).toEqual([9]);
  });

  it('never reaches the network, and leaves no trace of teams in what the network is asked', async () => {
    const { transport, requests } = network();
    const app = await open({ transport });
    const teams = teamsOf(app);
    await teams.createTeam();
    await teams.toggleMember(6);
    await teams.renameTeam(teams.activeTeamId.value, 'Secret');
    await teams.createTeam(true);
    expect(teams.teams.value.map(({ name }) => name)).toEqual(['Team 1', 'Secret', 'Secret Copy']);
    expect(teams.partyIds.value).toEqual([6]);
    await teams.deleteTeam(teams.activeTeamId.value);
    expect(teams.activeTeamId.value).toBe('team-1');
    const asked = requests.map(({ query, variables }) => query + JSON.stringify(variables)).join();
    expect(asked).not.toMatch(/teamBox|createTeam|trainMember|Secret/);
  });
});

describe('teams outlive', () => {
  it('a snapshot that expired', async () => {
    storeParty(6);
    let now = 1000;
    const adapter = memoryAdapter();
    const first = await open({ adapter, now: () => now });
    await teamsOf(first).train(6, { alignment: 'Jolly' });
    await first.local.persist();
    first.dispose();
    apps.length = 0;
    now += DEFAULT_POKEDEX_MAX_AGE + 1;
    const second = await open({ adapter, now: () => now });
    expect(teamsOf(second).activeTeam.value?.members[0]?.alignment).toBe('Jolly');
  });

  it('a snapshot that remembers older ones', async () => {
    storeParty(6);
    const adapter = memoryAdapter();
    const first = await open({ adapter });
    await first.local.persist();
    first.dispose();
    apps.length = 0;
    storeParty(9);
    const second = await open({ adapter });
    expect(teamsOf(second).partyIds.value).toEqual([9]);
  });

  it('a browser that blocks storage, for as long as the page lives', async () => {
    const app = await open({ teams: { get: blocked, set: blocked, remove: blocked } });
    const teams = teamsOf(app);
    await teams.toggleMember(6);
    await teams.train(6, { moves: ['roost'] });
    expect(teams.activeTeam.value?.members[0]).toMatchObject({ moves: [{ slug: 'roost' }] });
    expect(app.wrapper.find('.sync').text()).toContain('Session only');
  });

  it('a full disk: what was stored stays, and the changes follow once there is room', async () => {
    storeParty(6);
    const app = await open();
    const quota = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const teams = teamsOf(app);
    await teams.toggleMember(25);
    expect(storedParty()).toEqual([6]);
    expect(teams.partyIds.value).toEqual([6, 25]);
    expect(teams.saved.value).toBe(false);
    quota.mockRestore();
    await teams.train(25, { item: 'light-ball' });
    expect(teams.saved.value).toBe(true);
    expect(storedTeams().teams[0]?.members).toMatchObject([
      { id: 6 },
      { id: 25, item: 'light-ball' },
    ]);
  });
});

describe('two tabs', () => {
  it('add to each other’s teams, and each shows what the other changed', async () => {
    storeParty(6, 25);
    const [left, right] = [await open(), await open()];
    const [a, b] = [teamsOf(left), teamsOf(right)];
    await a.train(6, { item: 'leftovers' });
    await b.train(6, { ability: 'blaze' });
    await b.train(25, { alignment: 'Timid' });
    expect(storedTeams().teams[0]?.members).toMatchObject([
      { id: 6, item: 'leftovers', ability: 'blaze' },
      { id: 25, alignment: 'Timid' },
    ]);
    tellOtherTabs();
    await waitFor(() => left.wrapper.text().includes('Timid'), left.client);
    expect(a.activeTeam.value?.members).toEqual(b.activeTeam.value?.members);
  });

  it('refuse an arrangement made from a team the other tab has changed since', async () => {
    storeParty(6, 25);
    const [left, right] = [await open(), await open()];
    await teamsOf(left).toggleMember(9);
    await teamsOf(right).arrange([25, 6]);
    expect(storedParty()).toEqual([6, 25, 9]);
    expect(right.wrapper.find('.sync').text()).toContain('Save failed');
    tellOtherTabs();
    await waitFor(() => right.wrapper.find('[data-member="9"]').exists(), right.client);
  });

  it('see a team the other tab deleted disappear', async () => {
    const [left, right] = [await open(), await open()];
    await teamsOf(left).createTeam();
    tellOtherTabs();
    await waitFor(() => right.wrapper.findAll('.team-choice').length === 2, right.client);
    await teamsOf(left).deleteTeam('team-1');
    tellOtherTabs();
    await waitFor(() => right.wrapper.findAll('.team-choice').length === 1, right.client);
    expect(teamsOf(right).activeTeamId.value).toBe(teamsOf(left).activeTeamId.value);
  });
});

describe('a team switched in another tab', () => {
  it.each(['Delete', 'Clear party', 'Rename', 'Replace Charizard'])(
    'closes an open %s dialog, which would act on the wrong team',
    async (action) => {
      storeParty(6);
      const [left, right] = [await open(), await open()];
      await teamsOf(right).createTeam();
      await teamsOf(right).toggleMember(9);
      await teamsOf(right).selectTeam('team-1');
      tellOtherTabs();
      await waitFor(() => left.wrapper.findAll('.team-choice').length === 2, left.client);
      const press = left.wrapper
        .findAll('.builder button')
        .find((key) => (key.attributes('aria-label') ?? key.text()).startsWith(action));
      await press?.trigger('click');
      expect(left.wrapper.find('dialog').exists()).toBe(true);
      const other = teamsOf(right).teams.value[1]?.id ?? '';
      await teamsOf(right).selectTeam(other);
      tellOtherTabs();
      await waitFor(() => teamsOf(left).activeTeamId.value === other, left.client);
      await waitFor(() => !left.wrapper.find('dialog').exists(), left.client);
      expect(storedTeams().teams).toHaveLength(2);
      expect(storedParty()).toEqual([9]);
    },
  );
});

it('says so when another tab makes a change impossible that the storage had refused', async () => {
  storeParty(6);
  const app = await open();
  const quota = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  const teams = teamsOf(app);
  await teams.toggleMember(25);
  expect(app.wrapper.find('.sync').text()).toContain('Session only');
  quota.mockRestore();
  storeParty(6, 9);
  tellOtherTabs();
  await waitFor(() => teams.partyIds.value.join() === '6,9', app.client);
  expect(app.wrapper.find('.sync').text()).toContain('Save failed');
  await teams.toggleMember(25);
  expect(app.wrapper.find('.sync').text()).toContain('On device');
  expect(storedParty()).toEqual([6, 9, 25]);
});

describe('what a member links to', () => {
  it('arrives for every team in one request, and only while something is missing', async () => {
    const members = [
      { ...UNTRAINED, id: 6, moves: ['roost'], ability: 'blaze', item: 'leftovers' },
    ];
    const other = [{ ...UNTRAINED, id: 9, moves: ['surf'] }];
    const teams = [
      { id: 'a', name: 'A', members },
      { id: 'b', name: 'B', members: other },
    ];
    localStorage.setItem(TEAMS_KEY, JSON.stringify({ activeTeamId: 'a', teams }));
    const { transport, asked } = network();
    const app = await open({ transport });
    await waitFor(() => shows(app, 'Charizard'), app.client);
    expect(asked('TeamRecords').map(({ variables }) => variables)).toEqual([
      { species: [6, 9], moves: ['roost', 'surf'], abilities: ['blaze'], items: ['leftovers'] },
    ]);
    expect(app.wrapper.find('[data-member="6"]').text()).toMatch(/Leftovers.*Blaze.*Roost/s);
    await teamsOf(app).selectTeam('b');
    await teamsOf(app).train(9, { alignment: 'Bold', moves: ['roost'] });
    await waitFor(() => app.wrapper.find('[data-member="9"]').text().includes('Roost'), app.client);
    expect(shows(app, 'Blastoise')).toBe(true);
    expect(asked('TeamRecords')).toHaveLength(1);
  });
});

it.each([false, true])(
  'never sends the party an earlier version queued, online: %s',
  async (online) => {
    const adapter = memoryAdapter();
    const first = await open({ adapter, online: () => false, path: '/6' });
    await waitFor(() => first.wrapper.find('#favorite').exists(), first.client);
    await first.wrapper.find('#favorite').trigger('click');
    await waitFor(() => first.local.queue.length === 1, first.client);
    await first.local.persist();
    first.dispose();
    apps.length = 0;
    const snapshot = (await adapter.get(LOCAL_SNAPSHOT_KEY)) ?? '';
    await adapter.set(LOCAL_SNAPSHOT_KEY, snapshot.replaceAll('SetFavoriteOn', 'SetParty'));
    const { transport, asked } = network();
    const second = await open({ adapter, transport, online: () => online });
    expect(second.local.queue).toEqual([]);
    expect(asked('SetParty')).toEqual([]);
  },
);

describe('teams an earlier version saved', () => {
  const none = [0, 0, 0, 0, 0, 0];

  it('load with a Tera type, without an item, over the point budget and with corrupt entries', () => {
    const saved = JSON.stringify({
      activeTeamId: 'custom-2',
      teams: [
        null,
        {
          id: '',
          name: '',
          members: [
            0,
            'bad',
            6,
            6,
            {
              id: 25,
              moves: ['thunderbolt', 'thunderbolt', 'volt-switch', 'grass-knot', 'protect', 'surf'],
              ability: ' static ',
              teraType: ' Electric ',
              alignment: 'Timid',
              points: [99, -4, 'x', 32, 20, 32],
            },
            { id: 99999, moves: [] },
          ],
        },
        { id: 'custom-2', name: 'Trick Room', members: [{ id: 143, moves: ['body-slam'] }] },
      ],
    });
    const read = readSavedTeams(saved, null);
    expect(read).toEqual({
      activeTeamId: 'custom-2',
      teams: [
        {
          id: 'saved-1',
          name: 'Team 1',
          members: [
            { id: 6, moves: [], ability: null, item: null, alignment: null, points: none },
            {
              id: 25,
              moves: ['thunderbolt', 'volt-switch', 'grass-knot', 'protect'],
              ability: 'static',
              item: null,
              alignment: 'Timid',
              points: [32, 0, 0, 32, 2, 0],
            },
          ],
        },
        {
          id: 'custom-2',
          name: 'Trick Room',
          members: [{ ...UNTRAINED, id: 143, moves: ['body-slam'] }],
        },
      ],
    });
    expect(readSavedTeams(JSON.stringify(read), null)).toEqual(read);
  });

  it('load from the single party of the first version, and stay after the first change', async () => {
    localStorage.setItem(FIRST_PARTY_KEY, '[6, 6, 0, 1.5, "x", 25, 1, 2, 3, 4, 5]');
    const app = await open();
    expect(teamsOf(app).partyIds.value).toEqual([6, 25, 1, 2, 3, 4]);
    await teamsOf(app).train(6, { item: 'leftovers' });
    expect(storedParty()).toEqual([6, 25, 1, 2, 3, 4]);
  });

  const unusable = ['{}', 'null', 'invalid', '[]', '{"teams":[7]}', '{"teams":[[]]}'];

  it.each(unusable)('start empty from %s', (saved) => {
    expect(readSavedTeams(saved, saved)).toEqual(NEW_TEAMS);
  });

  it.each(unusable)('fall back to the single party when the later teams read %s', async (saved) => {
    localStorage.setItem(TEAMS_KEY, saved);
    localStorage.setItem(FIRST_PARTY_KEY, '[6,25]');
    expect(teamsOf(await open()).partyIds.value).toEqual([6, 25]);
  });

  it('never share an id, whichever of them came without one', () => {
    const teams = [{ id: 'saved-2' }, {}, { id: 'saved-3' }, { id: 'saved-2' }, {}];
    const ids = readSavedTeams(JSON.stringify({ teams }), null).teams.map(({ id }) => id);
    expect(new Set(ids).size).toBe(5);
    expect(ids[0]).toBe('saved-2');
  });
});

/** Whether a change has to succeed, from the rules a player is told. */
function fits({ teams }: SavedTeams, change: TeamChange): boolean {
  const target = teams.find(
    ({ id }) => id === (change.type === 'create' ? change.from : change.id),
  );
  if (change.type === 'create')
    return teams.length < 12 && (change.from === undefined || target !== undefined);
  if (target === undefined) return false;
  if (change.type === 'delete') return teams.length > 1;
  return change.type !== 'train' || target.members.some(({ id }) => id === change.species);
}

it('makes every change that fits, keeps the rest out and stays inside the rules', () => {
  let seed = 7;
  const pick = (below: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % below;
  };
  const slugs = Array.from({ length: 8 }, (_, i) => 'slug-' + String(i));
  const any = () => Array.from({ length: pick(9) }, () => pick(12) - 1);
  let saved: SavedTeams = NEW_TEAMS;
  const seen = new Set<string>();
  const growth: Partial<Record<TeamChange['type'], number>> = { create: 1, delete: -1 };
  for (let step = 0; step < 4000; step += 1) {
    const team = saved.teams[pick(saved.teams.length)] ?? NEW_TEAMS.teams[0]!;
    const id = pick(12) === 0 ? 'gone' : team.id;
    const from = team.members.map((member) => member.id);
    const loadout = { moves: any().map((i) => slugs[i] ?? ''), points: any().map((n) => n * 7) };
    const changes: readonly TeamChange[] = [
      {
        type: 'create',
        id: 'new-' + String(step),
        name: ' '.repeat(pick(3)) + 'x'.repeat(pick(60)),
      },
      { type: 'create', id: 'copy-' + String(step), name: 'Copy', from: id },
      { type: 'rename', id, name: 'n'.repeat(pick(60)) },
      { type: 'delete', id },
      { type: 'select', id },
      { type: 'arrange', id, species: any(), from },
      { type: 'train', id, species: pick(12), loadout },
    ];
    const change = changes[pick(changes.length)]!;
    const expected = fits(saved, change);
    const grown = expected ? (growth[change.type] ?? 0) : 0;
    const size = saved.teams.length + grown;
    let done = true;
    try {
      saved = changeTeams(saved, change);
    } catch {
      done = false;
    }
    expect([done, saved.teams.length]).toEqual([expected, size]);
    seen.add(done ? change.type : 'refused');
    const { teams, activeTeamId } = saved;
    const legal =
      teams.length >= 1 &&
      teams.length <= MAX_TEAMS &&
      new Set(teams.map((entry) => entry.id)).size === teams.length &&
      teams.some((entry) => entry.id === activeTeamId) &&
      teams.every(
        ({ name, members }) =>
          name.trim() !== '' &&
          name.length <= 40 &&
          members.length <= MAX_PARTY_SLOTS &&
          new Set(members.map((member) => member.id)).size === members.length &&
          members.every(
            ({ id: species, moves, points }) =>
              species >= 1 &&
              moves.length <= MAX_MEMBER_MOVES &&
              new Set(moves).size === moves.length &&
              points.length === 6 &&
              points.every((value) => value >= 0 && value <= 32) &&
              points.reduce((sum, value) => sum + value, 0) <= 66,
          ),
      );
    if (!legal) throw new Error(`step ${String(step)} broke the rules: ${JSON.stringify(change)}`);
    expect(readSavedTeams(JSON.stringify(saved), null)).toEqual(saved);
  }
  const kinds = ['arrange', 'create', 'delete', 'refused', 'rename', 'select', 'train'];
  expect([...seen].toSorted()).toEqual(kinds);
});
