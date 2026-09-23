/**
 * The generated-name → runtime-record coupling (`spec/spec.md` §4.10), checked by `vue-tsc`.
 *
 * The compiler emits `ClientName` (`$flamme/clients`); the runtime takes
 * `Record<ClientName, FlammeClientOptions>`. A client the build declares and the runtime forgets,
 * or one the runtime invents, is a type error rather than a request against the wrong endpoint.
 */
import { expectTypeOf, test } from 'vitest';

import { createFlamme, type FlammeApp, type FlammeOptions } from '../src/index.js';
import type { Client, ClientResolver, FlammeClients, TransportFn } from '@flamme/runtime';

/** What `$flamme/clients` generates for a two-client project. */
type ClientName = 'shop' | 'cms';

const fetch: TransportFn = async () => ({ data: {} });

test('createFlamme is exhaustive over the generated client names', () => {
  const app = createFlamme<ClientName>({
    clients: {
      shop: { fetch },
      cms: { fetch },
    },
  });
  expectTypeOf(app).toEqualTypeOf<FlammeApp>();
  expectTypeOf(app.clients).toEqualTypeOf<FlammeClients>();
  expectTypeOf(app.resolver).toEqualTypeOf<ClientResolver>();
  expectTypeOf(app.client).toEqualTypeOf<Client>();

  // A client the build declares and the runtime forgets.
  // @ts-expect-error the record must name every generated client
  createFlamme<ClientName>({ clients: { shop: { fetch } } });

  // A client the runtime invents.
  createFlamme<ClientName>({
    clients: {
      shop: { fetch },
      cms: { fetch },
      // @ts-expect-error the record must not name a client the build does not declare
      warehouse: { fetch },
    },
  });
});

test('a single-schema app keeps the unparameterised shape', () => {
  const app = createFlamme({ fetch });
  expectTypeOf(app).toEqualTypeOf<FlammeApp>();
  const options: FlammeOptions = { fetch };
  expectTypeOf(options).toEqualTypeOf<FlammeOptions>();
});
