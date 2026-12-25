/**
 * The fixture's record of the Flamme clients the server created, for its tests: one probe per
 * request that answers whether that request's client has been disposed. It lives on `globalThis`
 * under a registered symbol because the Vue app and the Nitro routes are separate bundles of one
 * process.
 */
const LEDGER = Symbol.for('flamme.fixture.clients');

/** One recorded client: `true` once it is disposed. */
export type ClientProbe = () => boolean;

/** `true` for the ledger array: probes only. */
function isLedger(value: unknown): value is ClientProbe[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'function');
}

/** The process's ledger, created on first use. */
export function clientLedger(): ClientProbe[] {
  const existing: unknown = Reflect.get(globalThis, LEDGER);
  if (isLedger(existing)) {
    return existing;
  }
  const created: ClientProbe[] = [];
  Reflect.set(globalThis, LEDGER, created);
  return created;
}
