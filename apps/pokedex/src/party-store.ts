/**
 * Local-first reactive store for multi-team Battle Boxes (multiple 6-slot teams whose members carry a
 * Pokémon Champions loadout: 4 moves, ability, held item, stat alignment and Stat Points) and legacy
 * per-species notes.
 *
 * Persists immediately to `localStorage` so offline edits survive hard reloads, while synchronizing
 * the active team's species IDs through Flamme's `setParty` mutation whenever online.
 */
import { computed, ref } from 'vue';
import {
  clampStatPoints,
  STAT_ALIGNMENTS,
  withStatPoints,
  type TrainedStat,
} from '../shared/champions.js';
import { DEX_SIZE } from '../shared/dex-search.js';

const TEAMS_STORAGE_KEY = 'flamme.pokedex.teams.v2';
const LEGACY_PARTY_STORAGE_KEY = 'flamme.pokedex.party.v1';
const NOTES_STORAGE_KEY = 'flamme.pokedex.notes.v1';

/** Maximum number of Pokémon allowed in an active Battle Team. */
export const MAX_PARTY_SLOTS = 6;

/** Maximum number of saved Battle Teams in the box. */
export const MAX_TEAMS = 12;

/** Maximum number of chosen moves per team member. */
export const MAX_MEMBER_MOVES = 4;

/** One customized Pokémon slot inside a Battle Team. */
export interface TeamMember {
  readonly id: number;
  readonly moves: readonly string[];
  readonly ability: string | null;
  /** The held item's slug. */
  readonly item: string | null;
  /** The stat alignment's name. */
  readonly alignment: string | null;
  /** Stat Points per stat, in the order of `TRAINED_STATS`. */
  readonly points: readonly number[];
}

/** A member as it joins a team, before anyone trains it. */
export function untrainedMember(id: number): TeamMember {
  return { id, moves: [], ability: null, item: null, alignment: null, points: clampStatPoints([]) };
}

/** One named Battle Team of up to 6 customized Pokémon. */
export interface BattleTeam {
  readonly id: string;
  readonly name: string;
  readonly members: readonly TeamMember[];
}

interface StoredTeamsPayload {
  readonly activeTeamId: string;
  readonly teams: readonly BattleTeam[];
}

let teamSequence = 1;

function nextTeamId(): string {
  teamSequence += 1;
  return `team-${Date.now().toString(36)}-${String(teamSequence)}`;
}

function defaultTeam(members: readonly TeamMember[] = []): BattleTeam {
  return { id: 'team-1', name: 'Team 1', members };
}

function readField(record: object, key: string): unknown {
  return Reflect.get(record, key);
}

function normalizeMember(raw: unknown): TeamMember | null {
  if (typeof raw === 'number') {
    if (Number.isInteger(raw) && raw >= 1 && raw <= DEX_SIZE) {
      return untrainedMember(raw);
    }
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const id = readField(raw, 'id');
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > DEX_SIZE) {
    return null;
  }
  const rawMoves = readField(raw, 'moves');
  const moves: string[] = [];
  if (Array.isArray(rawMoves)) {
    for (const item of rawMoves) {
      if (typeof item === 'string' && item.length > 0 && !moves.includes(item)) {
        moves.push(item);
        if (moves.length >= MAX_MEMBER_MOVES) {
          break;
        }
      }
    }
  }
  const rawAbility = readField(raw, 'ability');
  const ability =
    typeof rawAbility === 'string' && rawAbility.trim().length > 0 ? rawAbility.trim() : null;
  const rawItem = readField(raw, 'item');
  const item = typeof rawItem === 'string' && rawItem.length > 0 ? rawItem : null;
  const rawAlignment = readField(raw, 'alignment');
  const alignment = STAT_ALIGNMENTS.find(({ name }) => name === rawAlignment)?.name ?? null;
  const rawPoints: unknown = readField(raw, 'points');
  const points = clampStatPoints(Array.isArray(rawPoints) ? rawPoints : []);
  return { id, moves, ability, item, alignment, points };
}

function dedupeMembers(entries: readonly TeamMember[]): TeamMember[] {
  const unique: TeamMember[] = [];
  const seen = new Set<number>();
  for (const member of entries) {
    if (seen.has(member.id) || member.id < 1 || member.id > DEX_SIZE) {
      continue;
    }
    seen.add(member.id);
    unique.push(member);
    if (unique.length >= MAX_PARTY_SLOTS) {
      break;
    }
  }
  return unique;
}

function readLegacyParty(): TeamMember[] | null {
  try {
    const raw = globalThis.localStorage?.getItem(LEGACY_PARTY_STORAGE_KEY);
    if (raw === null || raw === undefined) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return null;
    }
    const members: TeamMember[] = [];
    for (const item of parsed) {
      const normalized = normalizeMember(item);
      if (normalized !== null) {
        members.push(normalized);
      }
    }
    return dedupeMembers(members);
  } catch {
    return null;
  }
}

function readStoredTeams(): StoredTeamsPayload | null {
  try {
    const raw = globalThis.localStorage?.getItem(TEAMS_STORAGE_KEY);
    if (raw !== null && raw !== undefined) {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const rawTeamsField = readField(parsed, 'teams');
        const rawTeams: readonly unknown[] = Array.isArray(rawTeamsField) ? rawTeamsField : [];
        const teams: BattleTeam[] = [];
        const seenTeamIds = new Set<string>();
        for (const entry of rawTeams) {
          if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
            continue;
          }
          const rawId = readField(entry, 'id');
          const id =
            typeof rawId === 'string' && rawId.length > 0 && !seenTeamIds.has(rawId)
              ? rawId
              : nextTeamId();
          seenTeamIds.add(id);
          const rawName = readField(entry, 'name');
          const name =
            typeof rawName === 'string' && rawName.trim().length > 0
              ? rawName.trim().slice(0, 40)
              : `Team ${String(teams.length + 1)}`;
          const rawMembersField = readField(entry, 'members');
          const rawMembers: readonly unknown[] = Array.isArray(rawMembersField)
            ? rawMembersField
            : [];
          const members = dedupeMembers(
            rawMembers
              .map(normalizeMember)
              .filter((member): member is TeamMember => member !== null),
          );
          teams.push({ id, name, members });
          if (teams.length >= MAX_TEAMS) {
            break;
          }
        }
        if (teams.length > 0) {
          const requestedActiveRaw = readField(parsed, 'activeTeamId');
          const requestedActive = typeof requestedActiveRaw === 'string' ? requestedActiveRaw : '';
          const activeTeamId = teams.some((team) => team.id === requestedActive)
            ? requestedActive
            : teams[0]!.id;
          return { activeTeamId, teams };
        }
      }
    }
  } catch {
    return null;
  }
  const legacy = readLegacyParty();
  if (legacy !== null) {
    return { activeTeamId: 'team-1', teams: [defaultTeam(legacy)] };
  }
  return null;
}

function readStoredNotes(): Record<number, string> {
  try {
    const raw = globalThis.localStorage?.getItem(NOTES_STORAGE_KEY);
    if (raw === null || raw === undefined) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<number, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const id = Number(key);
      if (Number.isInteger(id) && id >= 1 && typeof value === 'string') {
        result[id] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

const restored = readStoredTeams();
let initialized = restored !== null;
const partySaved = ref(true);
const teams = ref<readonly BattleTeam[]>(restored?.teams ?? [defaultTeam()]);
const activeTeamId = ref<string>(restored?.activeTeamId ?? 'team-1');
const notesById = ref<Readonly<Record<number, string>>>(readStoredNotes());

const activeTeam = computed<BattleTeam>(
  () =>
    teams.value.find((team) => team.id === activeTeamId.value) ?? teams.value[0] ?? defaultTeam(),
);
const activeMembers = computed<readonly TeamMember[]>(() => activeTeam.value.members);
const partyIds = computed<readonly number[]>(() => activeMembers.value.map((member) => member.id));

function persistTeams(): void {
  const payload: StoredTeamsPayload = {
    activeTeamId: activeTeamId.value,
    teams: teams.value,
  };
  try {
    globalThis.localStorage.setItem(TEAMS_STORAGE_KEY, JSON.stringify(payload));
    globalThis.localStorage.setItem(LEGACY_PARTY_STORAGE_KEY, JSON.stringify(partyIds.value));
    partySaved.value = true;
  } catch {
    partySaved.value = false;
  }
}

function persistNotes(next: Readonly<Record<number, string>>): boolean {
  try {
    globalThis.localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

function updateActiveTeam(updater: (team: BattleTeam) => BattleTeam): void {
  const currentId = activeTeam.value.id;
  teams.value = teams.value.map((team) => (team.id === currentId ? updater(team) : team));
  initialized = true;
  persistTeams();
}

/** Replaces the active team's members directly, preserving their loadouts. */
export function setTeamMembers(members: readonly TeamMember[]): void {
  const clean = dedupeMembers(members);
  updateActiveTeam((team) => ({ ...team, members: clean }));
}

/** Replaces the active Battle Team's species IDs, preserving any existing loadouts. */
export function setPartyIds(ids: readonly number[]): void {
  const existingById = new Map(activeMembers.value.map((member) => [member.id, member]));
  const next: TeamMember[] = [];
  for (const id of ids) {
    if (
      Number.isInteger(id) &&
      id >= 1 &&
      id <= DEX_SIZE &&
      !next.some((entry) => entry.id === id) &&
      next.length < MAX_PARTY_SLOTS
    ) {
      next.push(existingById.get(id) ?? untrainedMember(id));
    }
  }
  setTeamMembers(next);
}

/** Adds or removes one species from the active Battle Team. Returns whether it is now in the team. */
export function togglePartyMember(id: number): boolean {
  const current = partyIds.value;
  if (current.includes(id)) {
    setPartyIds(current.filter((entry) => entry !== id));
    return false;
  }
  if (current.length >= MAX_PARTY_SLOTS) {
    return false;
  }
  setPartyIds([...current, id]);
  return true;
}

/** Creates a new empty Battle Team and switches to it. */
export function createBattleTeam(name?: string): BattleTeam | null {
  if (teams.value.length >= MAX_TEAMS) {
    return null;
  }
  const label =
    name !== undefined && name.trim().length > 0
      ? name.trim().slice(0, 40)
      : `Team ${String(teams.value.length + 1)}`;
  const created: BattleTeam = { id: nextTeamId(), name: label, members: [] };
  teams.value = [...teams.value, created];
  activeTeamId.value = created.id;
  initialized = true;
  persistTeams();
  return created;
}

/** Switches the active Battle Team by ID. */
export function selectBattleTeam(teamId: string): void {
  if (!teams.value.some((team) => team.id === teamId)) {
    return;
  }
  activeTeamId.value = teamId;
  initialized = true;
  persistTeams();
}

/** Renames one Battle Team. */
export function renameBattleTeam(teamId: string, name: string): void {
  const trimmed = name.trim().slice(0, 40);
  if (trimmed.length === 0) {
    return;
  }
  teams.value = teams.value.map((team) => (team.id === teamId ? { ...team, name: trimmed } : team));
  initialized = true;
  persistTeams();
}

/** Duplicates an existing Battle Team (including its loadouts) and switches to the copy. */
export function duplicateBattleTeam(teamId: string): BattleTeam | null {
  if (teams.value.length >= MAX_TEAMS) {
    return null;
  }
  const source = teams.value.find((team) => team.id === teamId);
  if (source === undefined) {
    return null;
  }
  const copy: BattleTeam = {
    id: nextTeamId(),
    name: `${source.name} Copy`.slice(0, 40),
    members: source.members,
  };
  teams.value = [...teams.value, copy];
  activeTeamId.value = copy.id;
  initialized = true;
  persistTeams();
  return copy;
}

/** Deletes a Battle Team when more than one team exists. */
export function deleteBattleTeam(teamId: string): boolean {
  if (teams.value.length <= 1) {
    return false;
  }
  const next = teams.value.filter((team) => team.id !== teamId);
  if (next.length === teams.value.length) {
    return false;
  }
  teams.value = next;
  if (activeTeamId.value === teamId) {
    activeTeamId.value = next[0]!.id;
  }
  initialized = true;
  persistTeams();
  return true;
}

/** Changes one member of the active team; every other field of its loadout stays. */
function updateMember(
  speciesId: number,
  change: (member: TeamMember) => Partial<TeamMember>,
): void {
  updateActiveTeam((team) => ({
    ...team,
    members: team.members.map((member) =>
      member.id === speciesId ? { ...member, ...change(member) } : member,
    ),
  }));
}

/** Sets up to 4 move slugs for a species in the active Battle Team. */
export function setMemberMoves(speciesId: number, moves: readonly string[]): void {
  const unique: string[] = [];
  for (const slug of moves) {
    if (slug.length > 0 && !unique.includes(slug)) {
      unique.push(slug);
      if (unique.length >= MAX_MEMBER_MOVES) {
        break;
      }
    }
  }
  updateMember(speciesId, () => ({ moves: unique }));
}

/** Adds or removes one move slug on a species in the active Battle Team. */
export function toggleMemberMove(speciesId: number, moveSlug: string): boolean {
  const member = activeMembers.value.find((entry) => entry.id === speciesId);
  if (member === undefined) {
    return false;
  }
  if (member.moves.includes(moveSlug)) {
    setMemberMoves(
      speciesId,
      member.moves.filter((slug) => slug !== moveSlug),
    );
    return false;
  }
  if (member.moves.length >= MAX_MEMBER_MOVES) {
    return false;
  }
  setMemberMoves(speciesId, [...member.moves, moveSlug]);
  return true;
}

/** Sets the chosen ability slug for a species in the active Battle Team. */
export function setMemberAbility(speciesId: number, ability: string | null): void {
  updateMember(speciesId, () => ({ ability }));
}

/** Gives a species of the active Battle Team an item to hold, by slug. */
export function setMemberItem(speciesId: number, item: string | null): void {
  updateMember(speciesId, () => ({ item }));
}

/** Sets a species' stat alignment, by name; an unknown name clears it. */
export function setMemberAlignment(speciesId: number, alignment: string | null): void {
  const known = STAT_ALIGNMENTS.find(({ name }) => name === alignment)?.name ?? null;
  updateMember(speciesId, () => ({ alignment: known }));
}

/** Sets one stat's points, or as many as the 66-point budget leaves. */
export function setMemberPoints(speciesId: number, stat: TrainedStat, value: number): void {
  updateMember(speciesId, ({ points }) => ({ points: withStatPoints(points, stat, value) }));
}

/** Reads the Trainer Field Note for one species. */
export function trainerNoteOf(id: number): string {
  return notesById.value[id] ?? '';
}

/** Saves or clears a Trainer Field Note for one species. */
export function saveTrainerNote(id: number, text: string): boolean {
  const trimmed = text.slice(0, 1000);
  const next = { ...notesById.value };
  if (trimmed.trim().length === 0) {
    next[id] = '';
  } else {
    next[id] = trimmed;
  }
  notesById.value = next;
  return persistNotes(next);
}

/** Resets all teams and notes state (used in tests). */
export function resetPartyStore(): void {
  initialized = false;
  teams.value = [defaultTeam()];
  activeTeamId.value = 'team-1';
  notesById.value = {};
  try {
    globalThis.localStorage?.removeItem(TEAMS_STORAGE_KEY);
    globalThis.localStorage?.removeItem(LEGACY_PARTY_STORAGE_KEY);
    globalThis.localStorage?.removeItem(NOTES_STORAGE_KEY);
    partySaved.value = true;
  } catch {
    partySaved.value = false;
  }
}

/** Reactive access to the Multi-Team Battle Box. */
export function usePartyStore() {
  const isFull = computed(() => partyIds.value.length >= MAX_PARTY_SLOTS);
  const count = computed(() => partyIds.value.length);

  return {
    teams,
    activeTeamId,
    activeTeam,
    activeMembers,
    partyIds,
    partySaved,
    seedParty(ids: readonly number[]) {
      if (!initialized) setPartyIds(ids);
    },
    notesById,
    count,
    isFull,
    inParty: (id: number): boolean => partyIds.value.includes(id),
    memberOf: (id: number): TeamMember | null =>
      activeMembers.value.find((member) => member.id === id) ?? null,
    setParty: setPartyIds,
    setMembers: setTeamMembers,
    toggleMember: togglePartyMember,
    createTeam: createBattleTeam,
    selectTeam: selectBattleTeam,
    renameTeam: renameBattleTeam,
    duplicateTeam: duplicateBattleTeam,
    deleteTeam: deleteBattleTeam,
    setMemberMoves,
    toggleMemberMove,
    setMemberAbility,
    setMemberItem,
    setMemberAlignment,
    setMemberPoints,
    saveNote: saveTrainerNote,
  };
}
