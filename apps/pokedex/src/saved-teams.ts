/**
 * The teams as the browser stores them: how a saved text is read back, whichever version wrote it,
 * and what each change does to them. Nothing here touches the storage or the cache.
 */
import { clampStatPoints, STAT_ALIGNMENTS } from '../shared/champions.js';
import { DEX_SIZE } from '../shared/dex-search.js';

/** Members one team holds. */
export const MAX_PARTY_SLOTS = 6;

/** Teams one browser holds. */
export const MAX_TEAMS = 12;

/** Moves one member knows. */
export const MAX_MEMBER_MOVES = 4;

const MAX_NAME_LENGTH = 40;

/** What a member is trained in, by slug and by name. */
export interface Loadout {
  readonly moves: readonly string[];
  readonly ability: string | null;
  readonly item: string | null;
  /** The stat alignment's name. */
  readonly alignment: string | null;
  /** Stat Points per stat, in the order of `TRAINED_STATS`. */
  readonly points: readonly number[];
}

/** One species on one team; `id` is its number in the Pokédex. */
export interface SavedMember extends Loadout {
  readonly id: number;
}

export interface SavedTeam {
  readonly id: string;
  readonly name: string;
  readonly members: readonly SavedMember[];
}

/** The stored document: at least one team, and the active one is among them. */
export interface SavedTeams {
  readonly activeTeamId: string;
  readonly teams: readonly SavedTeam[];
}

/** One change a mutation asks for. */
export type TeamChange =
  | { readonly type: 'create'; readonly id: string; readonly name: string; readonly from?: string }
  | { readonly type: 'rename'; readonly id: string; readonly name: string }
  | { readonly type: 'delete' | 'select'; readonly id: string }
  | {
      readonly type: 'arrange';
      readonly id: string;
      readonly species: readonly number[];
      /** Who was on the team when the change was made. */
      readonly from: readonly number[];
    }
  | {
      readonly type: 'train';
      readonly id: string;
      readonly species: number;
      readonly loadout: Partial<Loadout>;
    };

/** A member as it joins a team, before anyone trains it. */
export const UNTRAINED: Loadout = {
  moves: [],
  ability: null,
  item: null,
  alignment: null,
  points: clampStatPoints([]),
};

const FIRST_TEAM: SavedTeam = { id: 'team-1', name: 'Team 1', members: [] };

/** What a browser without saved teams starts with. */
export const NEW_TEAMS: SavedTeams = { activeTeamId: FIRST_TEAM.id, teams: [FIRST_TEAM] };

function field(source: unknown, key: string): unknown {
  return typeof source === 'object' && source !== null ? Reflect.get(source, key) : undefined;
}

function list(source: unknown): readonly unknown[] {
  return Array.isArray(source) ? source : [];
}

function text(source: unknown): string | null {
  return typeof source === 'string' && source.trim() !== '' ? source.trim() : null;
}

function named(source: unknown, fallback: string): string {
  return text(source)?.slice(0, MAX_NAME_LENGTH) ?? fallback;
}

/** A loadout inside the rules of Pokémon Champions, from anything that claims to be one. */
export function readLoadout(source: unknown): Loadout {
  const moves = list(field(source, 'moves')).filter((slug) => typeof slug === 'string' && slug);
  const alignment = field(source, 'alignment');
  return {
    moves: [...new Set(moves)].slice(0, MAX_MEMBER_MOVES).map(String),
    ability: text(field(source, 'ability')),
    item: text(field(source, 'item')),
    alignment: STAT_ALIGNMENTS.find(({ name }) => name === alignment)?.name ?? null,
    points: clampStatPoints(list(field(source, 'points'))),
  };
}

/** Members from a saved list, where the first versions wrote bare species numbers. */
function readMembers(source: unknown): readonly SavedMember[] {
  const members = new Map<number, SavedMember>();
  for (const entry of list(source)) {
    const id = typeof entry === 'number' ? entry : field(entry, 'id');
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > DEX_SIZE) continue;
    if (members.has(id) || members.size === MAX_PARTY_SLOTS) continue;
    members.set(id, { id, ...readLoadout(entry) });
  }
  return [...members.values()];
}

function parsed(saved: string | null): unknown {
  try {
    return saved === null ? null : JSON.parse(saved);
  } catch {
    return null;
  }
}

/**
 * Reads the stored teams, or without any the single party the first version stored. A team without
 * an id of its own gets one from its place, so reading the same text twice names it the same.
 */
export function readSavedTeams(saved: string | null, firstParty: string | null): SavedTeams {
  const document = parsed(saved);
  const teams: SavedTeam[] = [];
  for (const entry of list(field(document, 'teams'))) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    if (teams.length === MAX_TEAMS) break;
    const place = String(teams.length + 1);
    const free = (name: string) => teams.every((team) => team.id !== name);
    let id = text(field(entry, 'id')) ?? 'saved-' + place;
    for (let next = teams.length + 1; !free(id); next += 1) id = 'saved-' + String(next);
    const members = readMembers(field(entry, 'members'));
    teams.push({ id, name: named(field(entry, 'name'), 'Team ' + place), members });
  }
  if (teams[0] === undefined) {
    const members = readMembers(parsed(firstParty));
    return { activeTeamId: FIRST_TEAM.id, teams: [{ ...FIRST_TEAM, members }] };
  }
  const active = field(document, 'activeTeamId');
  return { activeTeamId: teams.find(({ id }) => id === active)?.id ?? teams[0].id, teams };
}

/** The teams after one change. It throws when the change does not fit them any more. */
export function changeTeams(saved: SavedTeams, change: TeamChange): SavedTeams {
  const { teams } = saved;
  const teamOf = (id: string): SavedTeam => {
    const team = teams.find((entry) => entry.id === id);
    if (team === undefined) throw new Error('This team no longer exists');
    return team;
  };
  const replace = (next: SavedTeam): SavedTeams => ({
    ...saved,
    teams: teams.map((team) => (team.id === next.id ? next : team)),
  });
  switch (change.type) {
    case 'create': {
      if (teams.length >= MAX_TEAMS) throw new Error('Every team slot is taken');
      if (teams.some(({ id }) => id === change.id)) throw new Error('This team already exists');
      const members = change.from === undefined ? [] : teamOf(change.from).members;
      const team = { id: change.id, name: named(change.name, 'Team'), members };
      return { activeTeamId: team.id, teams: [...teams, team] };
    }
    case 'rename': {
      const team = teamOf(change.id);
      return replace({ ...team, name: named(change.name, team.name) });
    }
    case 'delete': {
      const team = teamOf(change.id);
      const rest = teams.filter((entry) => entry !== team);
      if (rest[0] === undefined) throw new Error('The last team stays');
      const activeTeamId = saved.activeTeamId === team.id ? rest[0].id : saved.activeTeamId;
      return { activeTeamId, teams: rest };
    }
    case 'select':
      return { ...saved, activeTeamId: teamOf(change.id).id };
    case 'arrange': {
      const team = teamOf(change.id);
      if (team.members.map(({ id }) => id).join() !== change.from.join())
        throw new Error('This team changed in another tab');
      const members = readMembers(
        change.species.map((id) => team.members.find((member) => member.id === id) ?? id),
      );
      return replace({ ...team, members });
    }
    case 'train':
      break;
  }
  const team = teamOf(change.id);
  const member = team.members.find(({ id }) => id === change.species);
  if (member === undefined) throw new Error('This Pokémon left the team');
  const trained = { id: member.id, ...readLoadout({ ...member, ...change.loadout }) };
  const members = team.members.map((entry) => (entry === member ? trained : entry));
  return replace({ ...team, members });
}
