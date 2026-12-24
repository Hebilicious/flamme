/**
 * The teams on this device, read from the normalized cache and changed through mutations.
 *
 * One query per client backs every component that asks, so a Dex full of rows costs one
 * subscription. Each mutation uses `useMutation(..., { local: false })` so device-local team
 * edits execute immediately against the device transport without entering the offline network
 * queue.
 */
import { computed, effectScope, shallowRef } from 'vue';
import type { Client } from '@flamme-graphql/runtime';
import {
  useFlamme,
  useMutation,
  useQuery,
  useSubscription,
  type DeepPartial,
  type MutationHandle,
} from '@flamme-graphql/vue';

import { loadoutLinks, memberId, TEAM_BOX_ID } from './device-teams.js';
import ArrangeTeam from './documents/ArrangeTeam.gql';
import CreateTeam from './documents/CreateTeam.gql';
import DeleteTeam from './documents/DeleteTeam.gql';
import RenameTeam from './documents/RenameTeam.gql';
import SelectTeam from './documents/SelectTeam.gql';
import TeamBoxChanged from './documents/TeamBoxChanged.gql';
import Teams from './documents/Teams.gql';
import TrainMember from './documents/TrainMember.gql';
import { MAX_PARTY_SLOTS, UNTRAINED, type Loadout } from './saved-teams.js';

const shared = new WeakMap<Client, ReturnType<typeof createTeams>>();

function createTeams() {
  const { data } = useQuery(Teams);
  useSubscription(TeamBoxChanged);
  const arrangeTeamMutation = useMutation(ArrangeTeam, { local: false });
  const trainMemberMutation = useMutation(TrainMember, { local: false });
  const createTeamMutation = useMutation(CreateTeam, { local: false });
  const selectTeamMutation = useMutation(SelectTeam, { local: false });
  const renameTeamMutation = useMutation(RenameTeam, { local: false });
  const deleteTeamMutation = useMutation(DeleteTeam, { local: false });
  const refused = shallowRef(false);
  const box = computed(() => data.value?.teamBox ?? null);
  const teams = computed(() => box.value?.teams ?? []);
  const activeTeamId = computed(() => box.value?.activeTeam.id ?? '');
  const activeTeam = computed(() => teams.value.find(({ id }) => id === activeTeamId.value));
  /** The species on the active team; training one of them keeps the same list. */
  const partyIds = computed<readonly number[]>((before) => {
    const next = (activeTeam.value?.members ?? []).map(({ species }) => species.id);
    return before?.join() === next.join() ? before : next;
  });
  const isFull = computed(() => partyIds.value.length >= MAX_PARTY_SLOTS);

  /** Sends one change to the device. A refused one rolls back and leaves the teams as they are. */
  async function change<TData, TInput>(
    handle: MutationHandle<TData, TInput>,
    variables: TInput,
    optimistic?: DeepPartial<TData>,
  ): Promise<void> {
    try {
      await handle.mutate({
        variables,
        ...(optimistic === undefined ? {} : { optimistic }),
      });
      refused.value = false;
    } catch {
      refused.value = true;
    }
  }

  /** The other teams by key, and one of them with what changes. */
  function withTeam(
    id: string,
    next: { readonly name?: string; readonly members?: readonly object[] },
  ) {
    return teams.value.map((team) => (team.id === id ? { id, ...next } : { id: team.id }));
  }

  /** Sets who is on the active team, in order; those who stay keep their loadout. */
  async function arrange(ids: readonly number[]): Promise<void> {
    const id = activeTeamId.value;
    const present = new Set(partyIds.value);
    const next = ids.map((species) => ({
      id: memberId(id, species),
      species: { id: species },
      ...(present.has(species) ? {} : loadoutLinks(UNTRAINED)),
    }));
    await change(
      arrangeTeamMutation,
      { id, species: ids, from: partyIds.value },
      { arrangeTeam: { id: TEAM_BOX_ID, teams: withTeam(id, { members: next }) } },
    );
  }

  return {
    box,
    /** False while the last changes only last as long as this page. */
    saved: computed(() => box.value?.saved ?? true),
    /** The last change was refused, or an unsaved one was given up. */
    failed: computed(() => refused.value || (box.value?.lost ?? false)),
    teams,
    activeTeamId,
    activeTeam,
    partyIds,
    isFull,
    arrange,
    inParty: (species: number): boolean => partyIds.value.includes(species),

    /** Adds a species to the active team or takes it off; a full team takes nobody. */
    async toggleMember(species: number): Promise<void> {
      const ids = partyIds.value;
      if (ids.includes(species)) await arrange(ids.filter((id) => id !== species));
      else if (!isFull.value) await arrange([...ids, species]);
    },

    /** Changes parts of one loadout on the active team; the parts left out stay. */
    async train(species: number, loadout: Partial<Loadout>): Promise<void> {
      const team = activeTeamId.value;
      const id = memberId(team, species);
      const trained = { id, ...loadoutLinks(loadout) };
      const next = (activeTeam.value?.members ?? []).map((member) =>
        member.id === id ? trained : { id: member.id },
      );
      await change(
        trainMemberMutation,
        { team, species, loadout },
        { trainMember: { id: TEAM_BOX_ID, teams: withTeam(team, { members: next }) } },
      );
    },

    /** Adds an empty team, or a copy of the active one, and selects it. */
    async createTeam(copy = false): Promise<void> {
      const id = 'team-' + crypto.randomUUID();
      const source = copy ? activeTeam.value : undefined;
      const name = source ? source.name + ' Copy' : `Team ${String(teams.value.length + 1)}`;
      await change(
        createTeamMutation,
        source ? { id, name, copyOf: source.id } : { id, name },
        source
          ? undefined
          : {
              createTeam: {
                id: TEAM_BOX_ID,
                activeTeam: { id, name, members: [] },
                teams: [...teams.value.map((team) => ({ id: team.id })), { id }],
              },
            },
      );
    },

    async selectTeam(id: string): Promise<void> {
      await change(
        selectTeamMutation,
        { id },
        { selectTeam: { id: TEAM_BOX_ID, activeTeam: { id } } },
      );
    },

    async renameTeam(id: string, name: string): Promise<void> {
      const teamsAfter = withTeam(id, { name });
      await change(
        renameTeamMutation,
        { id, name },
        { renameTeam: { id: TEAM_BOX_ID, teams: teamsAfter } },
      );
    },

    async deleteTeam(id: string): Promise<void> {
      await change(deleteTeamMutation, { id });
    },
  };
}

/** The teams of the client in scope; every caller shares one query. */
export function useTeams() {
  const client = useFlamme();
  const known = shared.get(client);
  if (known !== undefined) return known;
  const scope = effectScope(true);
  const created = scope.run(() => createTeams());
  if (created === undefined) throw new Error('the scope of the teams was stopped before it ran');
  shared.set(client, created);
  client.retain({ dispose: () => scope.stop() });
  return created;
}
