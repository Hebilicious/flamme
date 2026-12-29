# Testing

> Guides · https://flamme.hebilicious.workers.dev/testing

Test Flamme queries, fragments, mutations, subscriptions, and Vue components without a GraphQL server using `@flamme-graphql/runtime/testing` and `@flamme-graphql/vue/testing`. Both subpath exports declare `sideEffects: false` and stay completely outside production application bundles (0 bytes).

## Creating a mock client

`createMockClient` wires a real normalized-cache `Client` to a deterministic in-memory transport. With `@flamme-graphql/vite` in Vitest (or `@flamme-graphql/content-mapper/node-loader` in Node), import `.gql` documents directly as compiled artifacts without a codegen step. Queue one-shot FIFO responses or register persistent handlers by artifact or operation name:

`test/species.test.ts`

```ts
import { createMockClient } from "@flamme-graphql/runtime/testing";
import SpeciesDetail from "../src/documents/SpeciesDetail.gql";

const mock = createMockClient({ keys: { Species: ["id"] } });

mock.respond(SpeciesDetail, {
  data: {
    species: { __typename: "Species", id: 25, name: "Pikachu" },
  },
});

const result = await mock.client.query(SpeciesDetail, { variables: { id: 25 } });
expect(result.data?.species?.name).toBe("Pikachu");
expect(mock.requestsFor(SpeciesDetail)).toHaveLength(1);

mock.reset();
mock.dispose();
```

By default (`unmatched: "throw"`), any request without a matching response or handler rejects immediately with the operation name so missing mocks fail fast instead of hanging. Pass `unmatched: "park"` when testing in-flight loading states or cancellation:

`test/abort.test.ts`

```ts
import { createMockClient } from "@flamme-graphql/runtime/testing";
import SpeciesDetail from "../src/documents/SpeciesDetail.gql";

const mock = createMockClient({ unmatched: "park" });
const controller = new AbortController();

const pending = mock.client.query(SpeciesDetail, {
  variables: { id: 25 },
  signal: controller.signal,
});
controller.abort();

await expect(pending).rejects.toMatchObject({ name: "AbortError" });
expect(mock.aborted).toBe(1);
mock.dispose();
```

## Mocking `@defer` and subscriptions

Supply `incremental` patches on a mocked response to test incremental `@defer` delivery, and pass an async generator to `respondSubscription` to drive GraphQL subscriptions deterministically:

`test/streaming.test.ts`

```ts
import { createMockClient } from "@flamme-graphql/runtime/testing";
import SpeciesWithBio from "../src/documents/SpeciesWithBio.gql";
import OnMessage from "../src/documents/OnMessage.gql";

const mock = createMockClient();

mock.respond(SpeciesWithBio, {
  data: { species: { __typename: "Species", id: 25, name: "Pikachu" } },
  incremental: [{ label: "bio", path: ["species"], data: { bio: "Electric mouse" } }],
});

mock.respondSubscription(OnMessage, async function* () {
  yield { data: { messageAdded: { __typename: "Message", id: "1", body: "Hello" } } };
  yield { data: { messageAdded: { __typename: "Message", id: "2", body: "Ready" } } };
});
```

When a component unsubscribes or `mock.reset()` runs, the mock aborts the subscription signal and invokes the generator's `return()` cleanup.

## Seeding fragments with `mockFragment`

`mockFragment(client, FragmentArtifact, data, options?)` validates `data` strictly against `artifact.selection`, writes the normalized records into the real cache, and returns the branded `$key` prop for `useFragment`, `useFragments`, or `client.readFragment`:

`test/species-card.test.ts`

```ts
import { createMockClient, mockFragment } from "@flamme-graphql/runtime/testing";
import SpeciesCard from "../src/components/SpeciesCard/SpeciesCard.gql";

const mock = createMockClient({ keys: { Species: ["id"] } });

const key = mockFragment(mock, SpeciesCard, {
  id: 25,
  name: "Pikachu",
  sprites: { front: "https://example.invalid/25.png" },
});
```

If any selected field is omitted (a scalar, nested object, array element, alias, union/interface branch field, or transitive fragment field), `mockFragment` throws an error naming the exact dotted path, for example `sprites.front` or `moves.1.power`.

| Selection feature            | Behaviour in `mockFragment`                                                                              |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Scalar & nested fields**   | Every selected field must be present; missing paths throw with dot notation.                             |
| **Aliases**                  | Validated by response alias name and written under the field's underlying cache key.                     |
| **Transitive spreads**       | Compiler-inlined fields validate automatically; pass `{ fragments: [ChildFrag] }` for uninlined spreads. |
| **Unions & interfaces**      | Requires `__typename` on abstract selections and validates the matching concrete branch.                 |
| **Composite keys**           | Extracts all configured key fields in order (`Repo:owner__name`), or accepts `{ key: [...] }`.           |
| **Unkeyed / embedded types** | Generates a deterministic synthetic record key so `useFragment` reads without an `id` field.             |

## Generating deterministic fixtures (`flamme fixture`)

Instead of hand-writing large payloads for `createMockClient` or `mockFragment`, generate a deterministic JSON fixture straight from the compiled IR:

```bash
pnpm exec flamme fixture SpeciesDetail
pnpm exec flamme fixture SpeciesCard --fragment
pnpm exec flamme fixture SearchCard --fragment --type Trainer --seed 7
```

Pass the returned `data` (and optional `variables`) directly to `mock.respond(SpeciesDetail, { data })` or `mockFragment(mock, SpeciesCard, data)` unedited. Cyclic schemas terminate cleanly (`[]` for cyclic lists, `null` for cyclic nullable objects), enums pick declared members, abstract types always emit a concrete `__typename`, and custom scalars are reported explicitly under `customScalars`. The same capability is available to coding agents over MCP as `document_fixture`.

## Testing Vue components

Import `mountWithFlamme` from `@flamme-graphql/vue/testing` to mount components with a `MockClient` and zero extra test-runner dependencies:

`test/SpeciesCard.spec.ts`

```ts
import { createMockClient, mockFragment, mountWithFlamme } from "@flamme-graphql/vue/testing";
import SpeciesCardView from "../src/components/SpeciesCard.vue";
import SpeciesCard from "../src/components/SpeciesCard/SpeciesCard.gql";

const mock = createMockClient({ keys: { Species: ["id"] } });
const species = mockFragment(mock, SpeciesCard, {
  id: 25,
  name: "Pikachu",
  sprites: { front: "https://example.invalid/25.png" },
});

const mounted = mountWithFlamme(SpeciesCardView, {
  client: mock,
  props: { species },
});

expect(mounted.text()).toContain("Pikachu");
expect(mock.requests).toHaveLength(0);

mounted.unmount();
mock.dispose();
```

If a test suite already mounts components with `@vue/test-utils`, call `createFlammeTestingPlugin` and pass `testing.plugin` in `global.plugins`:

`test/SpeciesCardVtu.spec.ts`

```ts
import { mount } from "@vue/test-utils";
import { createFlammeTestingPlugin, mockFragment } from "@flamme-graphql/vue/testing";
import SpeciesCardView from "../src/components/SpeciesCard.vue";
import SpeciesCard from "../src/components/SpeciesCard/SpeciesCard.gql";

const testing = createFlammeTestingPlugin({ mock: { keys: { Species: ["id"] } } });
const species = mockFragment(testing.client, SpeciesCard, {
  id: 25,
  name: "Pikachu",
  sprites: { front: "https://example.invalid/25.png" },
});

const wrapper = mount(SpeciesCardView, {
  props: { species },
  global: { plugins: [testing.plugin] },
});

expect(wrapper.text()).toContain("Pikachu");
wrapper.unmount();
testing.dispose();
```

## Recording causal request logs

Attach `requestLog(client)` (imported from `@flamme-graphql/runtime/testing` or `@flamme-graphql/vue/testing`) to assert why each request fired, whether a read hit the cache or deduped onto an in-flight leader, and which variable names changed:

`test/causality.test.ts`

```ts
import { createMockClient, requestLog } from "@flamme-graphql/runtime/testing";
import SpeciesDetail from "../src/documents/SpeciesDetail.gql";

const mock = createMockClient({ keys: { Species: ["id"] } });
const log = requestLog(mock);

mock.respond(SpeciesDetail, {
  data: { species: { __typename: "Species", id: 25, name: "Pikachu" } },
});

await mock.client.query(SpeciesDetail, {
  variables: { id: 25 },
  cause: { reason: "mount" },
});
await mock.client.query(SpeciesDetail, {
  variables: { id: 25 },
  cause: { reason: "mount" },
});

expect(log.sent).toEqual([
  "SpeciesDetail [mount] -> network (#1)",
  "SpeciesDetail [mount] -> cache-hit (#2)",
]);

log.clear();
log.stop();
mock.dispose();
```

`log.entries` holds the structured `RequestTraceEvent` objects (`correlationId`, `cause`, `causes`, `outcome`, `after`, `errors`). For `variables` triggers, `cause.changedVariables` records only sorted variable names and never values.

## Related pages

- [Fragments](./fragments.md) for masked `$key` props and fragment composition.
- [Cache](./cache.md) for normalized keys, composite keys, and embedded types.
- [DevTools](./devtools.md) for inspecting cache records and operation timelines in development.
