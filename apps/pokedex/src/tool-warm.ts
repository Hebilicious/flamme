import type { Artifact, Client, TransportFn, Variables } from '@flamme-graphql/runtime';
import AbilitiesIndex from './documents/AbilitiesIndex.gql';
import ChampionsItems from './documents/ChampionsItems.gql';
import ItemsIndex from './documents/ItemsIndex.gql';
import MovesIndex from './documents/MovesIndex.gql';
import PartyRoster from './documents/PartyRoster.gql';
import TypeChart from './documents/TypeChart.gql';
import SpeciesList from './pages/dex/+page.gql';

/** Warm only missing tool indexes. Learners and ability holders load when a record is opened. */
export async function warmToolIndexes(client: Client, fetch: TransportFn): Promise<void> {
  async function warm(document: Artifact<'query'>, variables: Variables = {}) {
    const current = client.readQuery(document, variables);
    if (current.data && !current.partial && !current.stale) return;
    await client.query(document, { variables, fetch });
  }
  await Promise.allSettled([
    warm(AbilitiesIndex),
    warm(ChampionsItems),
    warm(ItemsIndex),
    warm(MovesIndex),
    warm(PartyRoster),
    warm(SpeciesList),
    warm(TypeChart),
  ]);
}
