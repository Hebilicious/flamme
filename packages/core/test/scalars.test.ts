import { execFile } from 'node:child_process';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { ConfigError, resolveConfig } from '../src/config.js';
import { generate } from '../src/generate.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');

const SCHEMA = `
scalar DateTime
scalar BigInt

input DateRangeInput {
  start: DateTime!
  end: DateTime
}

input EventFilter {
  range: DateRangeInput
  minAmount: BigInt
}

type Event {
  id: ID!
  startsAt: DateTime!
  amount: BigInt!
}

type Query {
  events(filter: EventFilter): [Event!]!
  ping: String!
}
`;

const open: FixtureProject[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((project) => project.dispose()));
});

describe('custom scalar marshal/unmarshal codegen (FLM-72)', () => {
  it('emits runtime codecs in runtime/index.ts, wires them into scalar-using artifacts, collects nested input types, and typechecks cleanly', async () => {
    const project = await createFixtureProject({
      'server/schema.graphql': SCHEMA,
      'src/Events.gql':
        'query Events($filter: EventFilter) { events(filter: $filter) { id startsAt amount } }',
      'src/Ping.gql': 'query Ping { ping }',
      'src/consumer.ts': `
        import { Events, scalars, type Events$input, type Events$result } from '$flamme';

        const input: Events$input = {
          filter: {
            range: { start: new Date('2026-01-01T00:00:00.000Z'), end: null },
            minAmount: 100n,
          },
        };
        function read(result: Events$result): [Date, bigint] {
          const first = result.events[0]!;
          return [first.startsAt, first.amount];
        }
        void Events;
        void scalars;
        void input;
        void read;
      `,
    });
    open.push(project);

    const config = resolveConfig(
      {
        schemaPath: './server/schema.graphql',
        include: ['src/**/*.{gql,ts}'],
        scalars: {
          DateTime: {
            type: 'Date',
            marshal: (value: Date) => value.toISOString(),
            unmarshal: (value: string) => new Date(value),
          },
          BigInt: {
            type: 'bigint',
            marshal(value: bigint) {
              return value.toString();
            },
            unmarshal(value: string) {
              return BigInt(value);
            },
          },
        },
      },
      project.root,
    );

    const result = await generate(config, { update: true });
    expect(result.diagnostics).toEqual([]);

    const runtimeIndex = await readFile(join(config.runtimeDir, 'runtime/index.ts'), 'utf8');
    expect(runtimeIndex).toContain('export const scalars: ScalarCodecs = {');
    expect(runtimeIndex).toContain('"DateTime": {');
    expect(runtimeIndex).toContain('"BigInt": {');
    expect(runtimeIndex).toContain('function marshal(');
    expect(runtimeIndex).toContain('function unmarshal(');

    const eventsArtifact = await readFile(join(config.runtimeDir, 'artifacts/Events.ts'), 'utf8');
    expect(eventsArtifact).toContain(
      "import { scalars as artifactScalars, _sel } from '../runtime/index.js'",
    );
    expect(eventsArtifact).toContain('"scalars": artifactScalars');
    expect(eventsArtifact).toContain('"DateRangeInput": {');
    expect(eventsArtifact).toContain('"EventFilter": {');

    const pingArtifact = await readFile(join(config.runtimeDir, 'artifacts/Ping.ts'), 'utf8');
    expect(pingArtifact).not.toContain('artifactScalars');

    await mkdir(join(project.root, 'node_modules/@flamme-graphql'), { recursive: true });
    await symlink(
      join(REPO_ROOT, 'packages/runtime'),
      join(project.root, 'node_modules/@flamme-graphql/runtime'),
    );
    await writeFile(
      join(project.root, 'tsconfig.json'),
      JSON.stringify({ extends: './.flamme/tsconfig.json' }, null, 2),
      'utf8',
    );
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [TSC, '--noEmit', '-p', join(project.root, 'tsconfig.json')],
      { cwd: REPO_ROOT, maxBuffer: 16 * 1024 * 1024 },
    );
    expect(`${stdout}${stderr}`).toBe('');
  }, 30_000);

  it('rejects non-function marshal/unmarshal config entries with FLM2001', () => {
    expect(() =>
      resolveConfig(
        {
          schemaPath: './schema.graphql',
          scalars: {
            DateTime: {
              type: 'Date',
              // @ts-expect-error -- deliberate invalid config for validation test
              marshal: 'not-a-function',
            },
          },
        },
        process.cwd(),
      ),
    ).toThrow(ConfigError);
  });
});
