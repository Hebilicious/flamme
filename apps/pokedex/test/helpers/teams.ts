/** The teams a test puts in the browser's storage, and the ones the app left there. */
import { TEAMS_KEY } from '../../src/device-teams.js';
import { readSavedTeams, type SavedTeams } from '../../src/saved-teams.js';
import { useTeams } from '../../src/teams.js';
import type { MountedApp } from './app.js';

/** Stores one team of these species, as a browser that saved it earlier holds it. */
export function storeParty(...ids: readonly number[]): void {
  const members = ids.map((id) => ({ id }));
  const teams = [{ id: 'team-1', name: 'Team 1', members }];
  localStorage.setItem(TEAMS_KEY, JSON.stringify({ activeTeamId: 'team-1', teams }));
}

/** What the storage holds now. */
export function storedTeams(): SavedTeams {
  return readSavedTeams(localStorage.getItem(TEAMS_KEY), null);
}

/** The species of the stored active team, in order. */
export function storedParty(): readonly number[] {
  const { activeTeamId, teams } = storedTeams();
  return teams.find(({ id }) => id === activeTeamId)?.members.map(({ id }) => id) ?? [];
}

/** The teams of a mounted app, as its components use them. */
export function teamsOf(app: MountedApp): ReturnType<typeof useTeams> {
  return app.wrapper.app.runWithContext(() => useTeams());
}
