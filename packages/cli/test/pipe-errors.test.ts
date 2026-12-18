import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { ignoreBrokenPipes, isBrokenPipe } from '../src/pipe.js';
import { createFixture, type CliFixture } from './fixture.js';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const distBin = join(packageRoot, 'dist', 'bin', 'bin.js');
const pipeSource = join(packageRoot, 'src', 'pipe.ts');

const fixtures: CliFixture[] = [];

async function fixture(): Promise<CliFixture> {
  const created = await createFixture();
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

/**
 * True when `dist/bin.js` was built after the pipe guard was added. The spawned
 * check below must not run against a stale build: `cli:test` and `cli:build`
 * are independent moon tasks.
 */
function distHasGuard(): boolean {
  try {
    return statSync(distBin).mtimeMs >= statSync(pipeSource).mtimeMs;
  } catch {
    return false;
  }
}

describe('broken output pipes', () => {
  it('recognises EPIPE and nothing else', () => {
    expect(isBrokenPipe(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))).toBe(true);
    expect(isBrokenPipe(Object.assign(new Error('reset'), { code: 'ECONNRESET' }))).toBe(false);
    expect(isBrokenPipe(new Error('plain'))).toBe(false);
    expect(isBrokenPipe(undefined)).toBe(false);
    expect(isBrokenPipe(null)).toBe(false);
    expect(isBrokenPipe('EPIPE')).toBe(false);
  });

  it('swallows a broken pipe and rethrows every other stream error', () => {
    const stream = new EventEmitter();
    ignoreBrokenPipes([stream]);

    expect(() =>
      stream.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })),
    ).not.toThrow();
    expect(() =>
      stream.emit('error', Object.assign(new Error('boom'), { code: 'ECONNRESET' })),
    ).toThrow('boom');
  });

  it('installs the guard in the executable shim', async () => {
    const source = await readFile(new URL('../src/bin.ts', import.meta.url), 'utf8');
    expect(source).toContain('ignoreBrokenPipes()');
  });

  it.skipIf(!distHasGuard()).each(['generate', 'generate --config flamme.config.json'])(
    'exits 0 when the stdout consumer goes away (%s | head -1)',
    async (command) => {
      const project = await fixture();
      if (command !== 'generate') {
        await project.write(
          'flamme.config.json',
          JSON.stringify({ schemaPath: './server/schema.graphql', include: ['src/**/*.gql'] }),
        );
      }
      const child = spawn(process.execPath, [distBin, ...command.split(' ')], {
        cwd: project.root,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout.on('error', () => undefined);
      child.stdout.destroy();
      let stderr = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        stderr += chunk;
      });

      const code = await new Promise<number | null>((resolve) => {
        child.on('close', resolve);
      });

      expect(stderr).not.toContain('EPIPE');
      expect(code).toBe(0);
      expect(await project.exists('.flamme/artifacts/Info.ts')).toBe(true);
    },
  );
});
