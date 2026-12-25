/**
 * What the app shows about the records a team links to.
 *
 * The device knows a member only by keys. The cache joins them to whatever the app already holds,
 * and a screen whose `@partial` fragment data is not yet `isComplete(data)` asks for the rest here:
 * every species, move, ability and item of every team, in one request.
 */
import { computed, type ComputedRef } from 'vue';
import { useQuery } from '@flamme-graphql/vue';

import TeamRecords from './documents/TeamRecords.gql';
import { useTeams } from './teams.js';

/** The slugs of these links, each once. */
function slugs(links: readonly ({ readonly slug: string } | null)[]): string[] {
  return [...new Set(links.flatMap((link) => (link === null ? [] : [link.slug])))].toSorted();
}

/** The keys all teams link to, each once and in a stable order. */
function linkedKeys(teams: ReturnType<typeof useTeams>['teams']['value']) {
  const members = teams.flatMap((team) => team.members);
  return {
    species: [...new Set(members.map(({ species }) => species.id))].toSorted((a, b) => a - b),
    moves: slugs(members.flatMap(({ moves }) => moves)),
    abilities: slugs(members.map(({ ability }) => ability)),
    items: slugs(members.map(({ item }) => item)),
  };
}

/** Loads the linked records while `incomplete` says that the caller's `@partial` fragment lacks some. */
export function useTeamRecords(incomplete: ComputedRef<boolean>) {
  const { teams } = useTeams();
  const keys = computed<ReturnType<typeof linkedKeys>>((before) => {
    const next = linkedKeys(teams.value);
    return before !== undefined && JSON.stringify(before) === JSON.stringify(next) ? before : next;
  });
  const query = useQuery(TeamRecords, keys, { enabled: incomplete });
  return { errors: query.errors, fetching: query.fetching, refetch: () => query.refetch() };
}

/** An item a member holds, with what is known about it so far. */
interface HeldItem {
  readonly slug: string;
  readonly name?: string;
  readonly megaSpecies?: object | null;
}

/** What the rules of a battle say about the items one team holds. */
export function heldItemWarning(items: readonly (HeldItem | null)[]) {
  const held = items.filter((item) => item !== null);
  const twice = held.filter(({ slug }, at) => held.some((item, i) => i < at && item.slug === slug));
  const duplicates = new Map(
    twice.map(({ slug, name }) => [slug, name ?? slug.replaceAll('-', ' ')]),
  );
  const stones = held.filter(({ megaSpecies }) => megaSpecies).length;
  const messages = [
    ...(duplicates.size ? ['Held twice: ' + [...duplicates.values()].join(', ')] : []),
    ...(stones > 1 ? [`${String(stones)} Mega Stones · One Mega Evolution per battle`] : []),
  ];
  return { duplicates, warning: messages.join(' · ') };
}
