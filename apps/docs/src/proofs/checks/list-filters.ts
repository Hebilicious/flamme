/**
 * Proof: a `@when` filter that disagrees with the list's own arguments leaves the list unchanged.
 *
 * The claim has two halves, and both are read off the real thing:
 *
 *   1. the compiler half: the mutation artifact the fixture project compiled carries the filter on the
 *      `...Fixture_Items_insert` operation (`when.must.status` is the `$status` variable), which is
 *      what makes the operation conditional at all;
 *   2. the runtime half: a client whose transport answers the fixture's documents. The list query is
 *      read first, so the list stores the filter its own field arguments resolved to
 *      (`items(status: "active", limit: 10)`). A mutation whose `$status` resolves to `"archived"` is
 *      applied against a list whose stored `status` is `"active"`, so no membership write happens; the
 *      same mutation with `$status` set to `"active"` inserts.
 *
 * The transport is the server and nothing else: every request is answered with a payload written out
 * below. Nothing stands in for the compiler, the cache or the client.
 *
 * In CI the check adds one more measurement: the fixture modules are recompiled from their sources by
 * the real compiler and compared with the ones the browser drove, so a fixture that no longer matches
 * the compiler fails rather than proving an older compiler's behaviour.
 */

import { FixtureAddItem, FixtureItems, fixtureTransport } from '../proof-project.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

/** The list the fixture project registers. */
const LIST = 'Fixture_Items';

/** The items the list query answers with: two members, both `active`. */
const ITEMS = [
  { __typename: 'Item', id: '1', name: 'Ada', status: 'active' },
  { __typename: 'Item', id: '2', name: 'Bo', status: 'active' },
];

/** The mutation's payload: the record the server created, whatever the filter says. */
function addedItem(
  variables: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const name = typeof variables['name'] === 'string' ? variables['name'] : 'unknown';
  const status = typeof variables['status'] === 'string' ? variables['status'] : 'unknown';
  return {
    addItem: {
      __typename: 'ItemPayload',
      item: { __typename: 'Item', id: '3', name, status },
    },
  };
}

/** The filter the mutation artifact records, as the compiled operation spells it. */
function recordedFilter(): unknown {
  const payload = FixtureAddItem.selection.fields?.['addItem']?.selection?.fields?.['item'];
  return payload?.operations?.[0]?.when?.must?.['status'] ?? null;
}

export const whenFilterMismatchKeepsList: ProofCheck = async (host): Promise<ProofOutcome> => {
  if (host.environment === 'ci') {
    const { fixtureMatchesCompiler } = await import(/* @vite-ignore */ './proof-project-node.js');
    const fresh = await fixtureMatchesCompiler();
    if (!fresh.ok) {
      return { ok: false, observed: `the compiled fixture is stale: ${fresh.observed}` };
    }
  }

  const http = host.httpTransport;
  const fallback = fixtureTransport({
    Items: () => ({ items: ITEMS }),
    AddItem: (variables) => addedItem(variables),
  });
  const seenRequests: {
    readonly operationName: string;
    readonly variables: Readonly<Record<string, unknown>>;
  }[] = [];
  const server =
    http === undefined
      ? fallback
      : {
          transport: async (
            request: Parameters<typeof http>[0],
            signal: Parameters<typeof http>[1],
          ) => {
            seenRequests.push({
              operationName: request.operationName,
              variables: request.variables,
            });
            return http(request, signal);
          },
          requests: () => seenRequests,
        };
  const client = await host.createClient({
    transport: server.transport,
    local: false,
    key: 'proof.list-filters',
    adapter: host.memoryAdapter(),
  });
  try {
    const filter = recordedFilter();
    const filterIsVariable =
      typeof filter === 'object' &&
      filter !== null &&
      Reflect.get(filter, 'kind') === 'Variable' &&
      Reflect.get(filter, 'name') === 'status';

    await client.client.query(FixtureItems, { variables: {} });
    const seeded = [...client.client.cache.lists.ids(LIST)];

    await client.client.mutate(FixtureAddItem, {
      variables: { status: 'archived', name: 'Cleo' },
    });
    const afterMismatch = [...client.client.cache.lists.ids(LIST)];

    await client.client.mutate(FixtureAddItem, { variables: { status: 'active', name: 'Dana' } });
    const afterMatch = [...client.client.cache.lists.ids(LIST)];

    const requests = server.requests();
    const mutationRequests = requests.filter((entry) => entry.operationName === 'AddItem').length;
    const mismatchOk = seeded.length === 2 && afterMismatch.length === 2;
    const matchOk = afterMatch.length === 3 && afterMatch[2] === 'Item:3';
    const requestsOk = requests.length === 3 && mutationRequests === 2;
    const ok = filterIsVariable && mismatchOk && matchOk && requestsOk;
    return {
      ok,
      observed: ok
        ? `The "active" list stayed at ${String(afterMismatch.length)} items when an "archived" item was added, then grew to ${String(afterMatch.length)} items (${afterMatch.join(', ')}) when an "active" item matched @when(status: $status).`
        : `List started at ${String(seeded.length)}, became ${String(afterMismatch.length)} after mismatch, and ${String(afterMatch.length)} after match (${String(requests.length)} requests).`,
      metrics: [
        { label: 'Initial active list', value: `${String(seeded.length)} items` },
        {
          label: 'After "archived" add',
          value: `${String(afterMismatch.length)} items (unchanged)`,
        },
        { label: 'After "active" add', value: `${String(afterMatch.length)} items (+Item:3)` },
      ],
      steps: [
        {
          label: 'Inspect compiled @when filter on mutation artifact',
          detail: filterIsVariable
            ? 'Compiled AddItem artifact binds @when(status: $status) to the $status variable.'
            : 'Compiled AddItem artifact did not record the expected $status variable filter.',
          ok: filterIsVariable,
        },
        {
          label: 'Reject non-matching mutation ("archived")',
          detail: mismatchOk
            ? `List ${LIST} remained at ${String(afterMismatch.length)} items (${afterMismatch.join(', ')}) because status "archived" did not match "active".`
            : `List unexpectedly changed from ${String(seeded.length)} to ${String(afterMismatch.length)} items.`,
          ok: mismatchOk,
        },
        {
          label: 'Insert matching mutation ("active")',
          detail: matchOk
            ? `List ${LIST} appended Item:3 (${afterMatch.join(', ')}) when status matched "active".`
            : `Expected 3 items ending with Item:3, found ${afterMatch.join(', ') || 'none'}.`,
          ok: matchOk,
        },
      ],
    };
  } finally {
    client.dispose();
  }
};
