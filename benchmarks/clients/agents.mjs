import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { performance } from 'node:perf_hooks';
import { sessionUsage } from './usage.mjs';
import { score } from './score.mjs';
import { here, products, read, save, scratch, startTask } from './fixtures.mjs';

const exec = promisify(execFile);
mkdirSync(scratch, { recursive: true });
const output = mkdtempSync(join(scratch, 'dsh-cards-'));
console.log(output);
const instructions = read(join(here, 'task.md'));
const { stdout: version } = await exec('dsh', ['--version']);
async function run([id, product]) {
  const dir = join(output, id);
  startTask(dir, id);
  const prompt = instructions + '\nStack: ' + product.name + '. Documentation: ' + product.docs;
  const start = performance.now();
  const args = [
    '--profile',
    'headless',
    '--patch',
    join(here, 'model.yml'),
    '--json',
    '--permission-mode',
    'workspace-write',
    '--approval-policy',
    'never',
    prompt,
  ];
  const isolated = [
    '--bind',
    '/',
    '/',
    '--unshare-pid',
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--die-with-parent',
    '--tmpfs',
    join(here, 'solutions'),
    '--tmpfs',
    join(here, 'results'),
    '--tmpfs',
    scratch,
    '--bind',
    dir,
    dir,
    '--chdir',
    dir,
    '--',
  ];
  await exec('bwrap', [
    ...isolated,
    'bwrap',
    '--ro-bind',
    '/',
    '/',
    '--dev',
    '/dev',
    '--unshare-pid',
    '--proc',
    '/proc',
    '--tmpfs',
    '/tmp',
    '--bind',
    dir,
    dir,
    '--',
    'pnpm',
    '--version',
  ]);
  const result = await exec('bwrap', [...isolated, 'dsh', ...args], {
    cwd: dir,
    env: { ...process.env, CARD_APP_DIRECTORY: dir },
    timeout: 300000,
    maxBuffer: 32 * 1024 * 1024,
  }).catch((error) => error);
  const elapsedSeconds = (performance.now() - start) / 1000;
  const lines = (result.stdout ?? '').split('\n');
  if (result.signal || result.code) lines.pop();
  const events = lines.filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  const session = events.find((event) => event.type === 'session');
  if (session && session.cwd !== dir) throw new Error(id + ': DSH did not open the assigned app');
  const final = events.findLast((event) => event.type === 'final');
  let usage;
  if (session) {
    try {
      usage = sessionUsage(session.sessionId, dir);
    } catch {
      usage = { telemetry: 'unavailable' };
    }
  }
  usage ??= { telemetry: 'no session' };
  const model = 'opencode-go/deepseek-v4.1-flash';
  const effort = 'max';
  if (usage.sessions?.some(({ models }) => models.some((value) => value !== model + '/' + effort)))
    throw new Error(id + ': unexpected model in DSH session');
  const record = {
    id,
    version: version.trim(),
    model,
    effort,
    elapsedSeconds,
    exitCode: result.signal ?? result.code ?? 0,
    reason: final?.reason ?? null,
    ...usage,
  };
  record.verification = score(dir, id, output);
  save(join(output, id + '.json'), record);
  console.log(id, record.reason?.kind, record.modelCalls, record.verification.failed ?? 'passed');
}
for (const entry of Object.entries(products)) await run(entry);
save(
  join(output, 'agents.json'),
  Object.fromEntries(
    Object.keys(products).map((id) => [id, JSON.parse(read(join(output, id + '.json')))]),
  ),
);
