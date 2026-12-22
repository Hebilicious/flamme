/**
 * The device as a GraphQL source for teams.
 *
 * It stands in front of the network transport and answers `teamBox`, the mutations that return a
 * `TeamBox` and the `teamBoxChanged` subscription from the browser's storage; every other operation
 * passes on. A member comes back with only the keys of its species, moves, ability and item, so the
 * normalized cache joins it to the records the app already holds.
 *
 * The stored text is the one copy of the teams. Each change is applied to what the storage holds at
 * that moment, never to what this page last showed, so two tabs add to each other's work:
 *
 * | State | A change arrives | The storage refuses |
 * | --- | --- | --- |
 * | saved (`unsaved` is empty) | read, apply, write | the change joins `unsaved` |
 * | unsaved | read, apply `unsaved` and the change, write them all | the change joins `unsaved` |
 *
 * Another tab can make an unsaved change impossible, by deleting its team for example. That change
 * is given up, and `lost` says so until the next change.
 */
import { localStorageAdapter, type LocalAdapter } from '@flamme-graphql/local';
import type {
  SubscribeFn,
  TransportFn,
  TransportRequest,
  TransportResponse,
  Variables,
} from '@flamme-graphql/runtime';

import {
  changeTeams,
  NEW_TEAMS,
  readSavedTeams,
  type Loadout,
  type SavedTeams,
  type TeamChange,
} from './saved-teams.js';

/** Where the teams are, unchanged since the second version, so an older build still reads them. */
export const TEAMS_KEY = 'flamme.pokedex.teams.v2';

/** The single party the first version stored. */
export const FIRST_PARTY_KEY = 'flamme.pokedex.party.v1';

/** The mutation an earlier version queued for a party the server no longer keeps. */
export const RETIRED_MUTATION = 'SetParty';

/** The one `TeamBox` a browser has. */
export const TEAM_BOX_ID = 'device';

/** Reaches for `localStorage` on every call, so a browser that blocks it refuses the call instead. */
export function deviceStorage(): LocalAdapter {
  return localStorageAdapter({
    storage: {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
      removeItem: (key) => localStorage.removeItem(key),
    },
  });
}

/** One member's key: the same species on another team is another record. */
export function memberId(team: string, species: number): string {
  return `${team}/${String(species)}`;
}

const link = (slug: string | null) => (slug === null ? null : { slug });

/** The keys a loadout links to, in the shape of the schema. */
export function loadoutLinks({ moves, ability, item, ...own }: Partial<Loadout>) {
  return {
    ...own,
    ...(moves === undefined ? {} : { moves: moves.map((slug) => ({ slug })) }),
    ...(ability === undefined ? {} : { ability: link(ability) }),
    ...(item === undefined ? {} : { item: link(item) }),
  };
}

function teamBox(
  { activeTeamId, teams }: SavedTeams,
  state: { readonly saved: boolean; readonly lost: boolean },
) {
  const boxed = teams.map(({ id, name, members }) => ({
    id,
    name,
    members: members.map(({ id: species, ...loadout }) => ({
      id: memberId(id, species),
      species: { id: species },
      ...loadoutLinks(loadout),
    })),
  }));
  const activeTeam = boxed.find(({ id }) => id === activeTeamId);
  return { id: TEAM_BOX_ID, ...state, activeTeam, teams: boxed };
}

/** The change each mutation field stands for; its document names its variables like the arguments. */
const CHANGES: Readonly<Record<string, (input: Variables) => TeamChange>> = {
  createTeam: ({ id, name, copyOf }) => ({
    type: 'create',
    id: String(id),
    name: String(name),
    ...(typeof copyOf === 'string' ? { from: copyOf } : {}),
  }),
  renameTeam: ({ id, name }) => ({ type: 'rename', id: String(id), name: String(name) }),
  deleteTeam: ({ id }) => ({ type: 'delete', id: String(id) }),
  selectTeam: ({ id }) => ({ type: 'select', id: String(id) }),
  arrangeTeam: ({ id, species, from }) => ({
    type: 'arrange',
    id: String(id),
    species: Array.isArray(species) ? species.map(Number) : [],
    from: Array.isArray(from) ? from.map(Number) : [],
  }),
  trainMember: ({ team, species, loadout }) => ({
    type: 'train',
    id: String(team),
    species: Number(species),
    loadout: typeof loadout === 'object' && loadout !== null ? loadout : {},
  }),
};

/** The one device field a document asks for, or `null` when it is for the network. */
function deviceField({ artifact }: TransportRequest): string | null {
  const roots = Object.keys(artifact.selection.fields ?? {});
  const field = roots.find((name) => name === 'teamBox' || name in CHANGES);
  if (field === undefined) return null;
  if (roots.some((name) => name !== field && name !== '__typename'))
    throw new Error(`${artifact.name} mixes ${field}, which the device answers, with other fields`);
  return field;
}

/** Both transports of the app's client, with the teams answered here and the rest by `network`. */
export function withDeviceTeams(
  network: TransportFn,
  storage: LocalAdapter = deviceStorage(),
): { readonly fetch: TransportFn; readonly subscribe: SubscribeFn } {
  let known = NEW_TEAMS;
  let unsaved: readonly TeamChange[] = [];
  let lost = false;
  let last: Promise<unknown> = Promise.resolve();

  /** The stored teams with what could not be stored on top, and whether the storage answered. */
  async function read(): Promise<{ readonly teams: SavedTeams; readonly readable: boolean }> {
    let readable = true;
    try {
      known = readSavedTeams(await storage.get(TEAMS_KEY), await storage.get(FIRST_PARTY_KEY));
    } catch {
      readable = false;
    }
    let teams = known;
    unsaved = unsaved.filter((change) => {
      try {
        teams = changeTeams(teams, change);
        return true;
      } catch {
        lost = true;
        return false;
      }
    });
    return { teams, readable };
  }

  async function write(change: TeamChange): Promise<SavedTeams> {
    lost = false;
    const { teams, readable } = await read();
    const next = changeTeams(teams, change);
    unsaved = [...unsaved, change];
    if (!readable) return next;
    try {
      await storage.set(TEAMS_KEY, JSON.stringify(next));
      unsaved = [];
    } catch {
      return next;
    }
    return next;
  }

  /** Runs one read or change after the one before it, so none starts from a half-written state. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const settled = last.then(work);
    last = settled.catch(() => undefined);
    return settled;
  }

  async function answer(field: string, input: Variables): Promise<TransportResponse> {
    const change = CHANGES[field]?.(input);
    try {
      const teams = await inTurn(async () =>
        change === undefined ? (await read()).teams : write(change),
      );
      return { data: { [field]: teamBox(teams, { saved: unsaved.length === 0, lost }) } };
    } catch (error) {
      return { errors: [{ message: error instanceof Error ? error.message : String(error) }] };
    }
  }

  return {
    fetch: async (request, signal) => {
      if (request.artifact.name === RETIRED_MUTATION) return { data: null };
      const field = deviceField(request);
      return field === null ? network(request, signal) : answer(field, request.variables);
    },
    subscribe: (_request, { next }) => {
      const tell = async () => {
        const { data } = await answer('teamBox', {});
        next({ data: { teamBoxChanged: data?.['teamBox'] } });
      };
      const stored = ({ key }: StorageEvent) => {
        if (key === TEAMS_KEY || key === null) void tell();
      };
      const shown = ({ persisted }: PageTransitionEvent) => {
        if (persisted) void tell();
      };
      window.addEventListener('storage', stored);
      window.addEventListener('pageshow', shown);
      return () => {
        window.removeEventListener('storage', stored);
        window.removeEventListener('pageshow', shown);
      };
    },
  };
}
