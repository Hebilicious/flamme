/** How many Flamme clients the server created, and how many are still alive. */
import { defineEventHandler } from 'nitro/h3';

import { clientLedger } from '#shared/client-ledger';

export default defineEventHandler(() => {
  const probes = clientLedger();
  return { created: probes.length, live: probes.filter((disposed) => !disposed()).length };
});
