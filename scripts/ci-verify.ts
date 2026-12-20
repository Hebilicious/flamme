/**
 * Verifies that every CI workflow job either succeeded or was intentionally
 * skipped by the `changes` gate.
 *
 * Reads GitHub Actions `toJSON(needs)` from `process.env.RESULTS`.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const raw = process.env['RESULTS'];
if (raw === undefined || raw.length === 0) {
  throw new Error('ci-verify: RESULTS environment variable is required');
}

const parsed: unknown = JSON.parse(raw);
if (!isRecord(parsed)) {
  throw new Error('ci-verify: RESULTS must be a JSON object');
}

const changesEntry = parsed['changes'];
const checksEntry = parsed['checks'];
const gates =
  isRecord(changesEntry) && isRecord(changesEntry['outputs']) ? changesEntry['outputs'] : {};

const failures: string[] = [];
for (const [name, entry] of Object.entries(parsed)) {
  const result = isRecord(entry) && typeof entry['result'] === 'string' ? entry['result'] : '';
  console.log(`${name}: ${result}`);
  if (name === 'changes' || name === 'checks') {
    if (result !== 'success') {
      failures.push(`${name}=${result}`);
    }
    continue;
  }
  if (result === 'success') {
    continue;
  }
  if (result === 'skipped' && gates[name] === 'false') {
    continue;
  }
  failures.push(`${name}=${result}`);
}

if (
  !isRecord(changesEntry) ||
  changesEntry['result'] !== 'success' ||
  !isRecord(checksEntry) ||
  checksEntry['result'] !== 'success' ||
  failures.length > 0
) {
  console.error(`CI gate failed: ${failures.join(', ') || 'missing required job'}`);
  process.exit(1);
}
