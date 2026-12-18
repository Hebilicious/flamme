/* oxlint-disable no-await-in-loop */
import { execFile, type ExecFileException } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { performance } from 'node:perf_hooks';
import { sessionUsage } from './usage.ts';
import { score } from './score.ts';
import {
  benchmarkVersions,
  generateCommand,
  stackVersion,
  type Product,
  here,
  products,
  read,
  save,
  scratch,
  startTask,
} from './fixtures.ts';

const exec = promisify(execFile);
mkdirSync(scratch, { recursive: true });
const muse = process.argv.includes('--muse');
const guide = process.argv.includes('--guide');
const harness = muse ? 'muse' : 'dsh';
const binary = muse && process.env.MUSE_BIN ? process.env.MUSE_BIN : harness;
const output = mkdtempSync(join(scratch, harness + '-cards-'));
console.log(output);
const versions = benchmarkVersions();
const instructions = read(join(here, 'task.md'));
const { stdout: version } = await exec(binary, ['--version']);
type Event =
  | { type: 'session'; cwd: string; sessionId: string }
  | { type: 'final'; reason: { kind: string; error?: { code?: string } } }
  | {
      payload_type: string;
      payload?: {
        models?: Array<{
          model: string;
          calls: number;
          input_tokens: number;
          cached_tokens: number;
          output_tokens: number;
        }>;
      };
    };
async function run([id, product]: [string, Product]) {
  const dir = join(output, id);
  startTask(dir, id);
  const prompt =
    instructions +
    '\nStart in ' +
    product.fragment +
    '. The HTTP routes are in app.ts and the mutation is in ' +
    product.mutation +
    '. Read generated files only if needed.\nStack: ' +
    product.name +
    '. Documentation: ' +
    product.docs +
    '\nGenerate command: pnpm exec ' +
    generateCommand(id).join(' ') +
    (guide ? '\nFor the runtime API, see node_modules/@flamme/runtime/README.md.' : '');
  const start = performance.now();
  const model = muse ? 'muse-spark-1.3' : 'opencode-go/deepseek-v4.1-flash';
  const effort = muse ? 'high' : 'max';
  const args = muse
    ? [
        'exec',
        '--model',
        model,
        '--reasoning-effort',
        effort,
        '--json',
        '--workspace',
        dir,
        '--approval-mode',
        'never',
        '--no-foreign-personal-context',
        '--disable-reminders',
        '--disable-web-tools',
        prompt,
      ]
    : [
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
    join(here, 'adapters'),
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
  const result: { stdout?: string; code?: string | number | null; signal?: NodeJS.Signals | null } =
    await exec('bwrap', [...isolated, binary, ...args], {
      cwd: dir,
      env: { ...process.env, CARD_APP_DIRECTORY: dir },
      timeout: 300000,
      maxBuffer: 32 * 1024 * 1024,
    }).catch((error: ExecFileException & { stdout: string }) => error);
  const elapsedSeconds = (performance.now() - start) / 1000;
  const lines = (result.stdout ?? '').split('\n');
  if (result.signal || result.code) lines.pop();
  const events: Event[] = lines
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line));
  if (!events.length)
    throw new Error(
      harness +
        ' exited before starting ' +
        id +
        ' (exit ' +
        String(result.signal ?? result.code) +
        ')',
    );
  const session = events.find((event) => 'type' in event && event.type === 'session');
  if (session && session.cwd !== dir) throw new Error(id + ': DSH did not open the assigned app');
  const final = events.findLast((event) => 'type' in event && event.type === 'final');
  let usage;
  if (muse) {
    const report = events.findLast(
      (event) => 'payload_type' in event && event.payload_type === 'run.usage',
    );
    const models = report && 'payload' in report ? report.payload?.models : undefined;
    if (models?.length) {
      if (models.length !== 1 || models[0]!.model !== model)
        throw new Error('Unexpected Muse model');
      const row = models[0]!;
      usage = {
        modelCalls: row.calls,
        inputTokens: row.input_tokens,
        cacheReadTokens: row.cached_tokens,
        outputTokens: row.output_tokens,
      };
    }
  } else if (session) {
    try {
      usage = sessionUsage(session.sessionId, dir);
    } catch {
      usage = { telemetry: 'unavailable' };
    }
  }
  usage ??= { telemetry: 'no session' };

  if (
    'sessions' in usage &&
    usage.sessions.some(({ models }) => models.some((value) => value !== model + '/' + effort))
  )
    throw new Error(id + ': unexpected model in DSH session');
  const record = {
    id,
    version: version.trim(),
    stackVersion: stackVersion(id, versions),
    model,
    effort,
    elapsedSeconds,
    exitCode: result.signal ?? result.code ?? 0,
    reason:
      final?.reason ?? (muse && !result.signal && !result.code ? { kind: 'completed' } : null),
    ...usage,
    verification: score(dir, id, output),
  };
  save(join(output, id + '.json'), record);
  console.log(
    id,
    record.reason?.kind,
    'modelCalls' in record ? record.modelCalls : record.telemetry,
    record.verification.failed ?? 'passed',
  );
}
const entries = Object.entries(products).filter(([id]) => !guide || id === 'flamme');
for (const entry of entries) await run(entry);
save(
  join(output, 'agents.json'),
  Object.fromEntries(entries.map(([id]) => [id, JSON.parse(read(join(output, id + '.json')))])),
);
