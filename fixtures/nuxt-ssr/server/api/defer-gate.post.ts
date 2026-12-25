/** Controls the fixture's `@defer` gate (`?mode=hold` or `?mode=release`) for deterministic streaming tests. */
import { defineEventHandler, getQuery } from 'nitro/h3';

import { holdDeferGate, releaseDeferGate } from '../defer-gate';

export default defineEventHandler((event) => {
  const query = getQuery(event);
  if (query['mode'] === 'hold') {
    holdDeferGate();
    return { held: true };
  }
  releaseDeferGate();
  return { held: false };
});
