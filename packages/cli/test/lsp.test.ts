import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { EXIT_CODES, parseArgs, run } from '../src/index.js';

const SCHEMA = `
"""Root query type."""
type Query {
  """Find a species by id."""
  species(id: Int!): Species
}

"""One species record."""
type Species {
  id: Int!
  """Display name."""
  name: String!
  sprites: SpeciesSprites!
}

type SpeciesSprites {
  front: String!
}
`;

/** Writes a Content-Length framed LSP message to `stream`. */
function sendLsp(stream: PassThrough, payload: unknown): void {
  const body = JSON.stringify(payload);
  const bytes = Buffer.from(body, 'utf8');
  stream.write(`Content-Length: ${bytes.byteLength}\r\n\r\n`);
  stream.write(bytes);
}

/** Parses all Content-Length framed JSON-RPC messages currently buffered in `chunks`. */
function parseFrames(chunks: readonly Buffer[]): Record<string, unknown>[] {
  let buffer = Buffer.concat(chunks);
  const out: Record<string, unknown>[] = [];
  while (true) {
    const boundary = buffer.indexOf('\r\n\r\n');
    if (boundary === -1) {
      break;
    }
    const header = buffer.subarray(0, boundary).toString('ascii');
    const match = /content-length:\s*(\d+)/iu.exec(header);
    if (match === null) {
      break;
    }
    const length = Number.parseInt(match[1] ?? '0', 10);
    const bodyStart = boundary + 4;
    const bodyEnd = bodyStart + length;
    if (buffer.byteLength < bodyEnd) {
      break;
    }
    out.push(JSON.parse(buffer.subarray(bodyStart, bodyEnd).toString('utf8')));
    buffer = buffer.subarray(bodyEnd);
  }
  return out;
}

/** True when `value` is a plain JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Extracts completion item labels from a JSON-RPC completion response. */
function completionLabels(message: Record<string, unknown> | undefined): string[] {
  const result = message?.['result'];
  if (!isRecord(result) || !Array.isArray(result['items'])) {
    return [];
  }
  return result['items']
    .filter((item): item is Record<string, unknown> => isRecord(item))
    .map((item) => item['label'])
    .filter((label): label is string => typeof label === 'string');
}

describe('flamme lsp', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir !== undefined) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('parses lsp flags in parseArgs', () => {
    expect(parseArgs(['lsp'])).toEqual({
      kind: 'command',
      args: {
        command: 'lsp',
        configFile: undefined,
        client: undefined,
        stdio: true,
      },
    });
    expect(parseArgs(['lsp', '--stdio', '--config', 'custom.ts', '--client', 'shop'])).toEqual({
      kind: 'command',
      args: {
        command: 'lsp',
        configFile: 'custom.ts',
        client: 'shop',
        stdio: true,
      },
    });
  });

  it('bridges flamme.config.ts and stdio LSP frames through the native module', async () => {
    const root = mkdtempSync(join(tmpdir(), 'flamme-cli-lsp-'));
    tempDirs.push(root);
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'schema.graphql'), SCHEMA, 'utf8');
    writeFileSync(
      join(root, 'flamme.config.ts'),
      `export default { schemaPath: './schema.graphql', include: ['src/**/*.{vue,ts,gql}'] };\n`,
      'utf8',
    );
    const queryPath = join(root, 'src/Info.gql');
    writeFileSync(
      queryPath,
      `query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    na\n  }\n}\n`,
      'utf8',
    );

    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    output.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });

    const stderr: string[] = [];
    const runPromise = run(
      ['lsp', '--stdio'],
      { cwd: root, stdout: () => {}, stderr: (line) => stderr.push(line) },
      { input, output },
    );

    sendLsp(input, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { rootUri: pathToFileURL(root).href },
    });
    sendLsp(input, {
      jsonrpc: '2.0',
      id: 2,
      method: 'textDocument/completion',
      params: {
        textDocument: { uri: pathToFileURL(queryPath).href },
        position: { line: 3, character: 6 },
      },
    });
    sendLsp(input, { jsonrpc: '2.0', id: 3, method: 'shutdown' });
    sendLsp(input, { jsonrpc: '2.0', method: 'exit' });

    expect(await runPromise).toBe(EXIT_CODES.success);
    expect(stderr).toEqual([]);
    const frames = parseFrames(chunks);
    expect(completionLabels(frames.find((msg) => msg['id'] === 2))).toEqual(['name']);
  });

  it('fails with configError instead of silently falling back when flamme.config.ts is invalid', async () => {
    const root = mkdtempSync(join(tmpdir(), 'flamme-cli-lsp-badcfg-'));
    tempDirs.push(root);
    writeFileSync(join(root, 'flamme.config.ts'), 'export default { schemaPath: 123 };\n', 'utf8');

    const stderr: string[] = [];
    const code = await run(
      ['lsp', '--stdio'],
      { cwd: root, stdout: () => {}, stderr: (line) => stderr.push(line) },
      { input: new PassThrough(), output: new PassThrough() },
    );
    expect(code).toBe(EXIT_CODES.configError);
    expect(stderr.join('\n')).toContain('FLM2001');
  });

  it('exits the spawned Node CLI process on exit even when stdin remains open', async () => {
    const root = mkdtempSync(join(tmpdir(), 'flamme-cli-lsp-proc-'));
    tempDirs.push(root);
    writeFileSync(join(root, 'schema.graphql'), SCHEMA, 'utf8');
    writeFileSync(
      join(root, 'flamme.config.ts'),
      `export default { schemaPath: './schema.graphql', include: ['src/**/*.{vue,ts,gql}'] };\n`,
      'utf8',
    );
    const binPath = fileURLToPath(new URL('../dist/bin/bin.js', import.meta.url));
    const child = spawn(process.execPath, [binPath, 'lsp', '--stdio'], {
      cwd: root,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const sendToChild = (payload: unknown): void => {
      const body = Buffer.from(JSON.stringify(payload), 'utf8');
      child.stdin.write(`Content-Length: ${body.byteLength}\r\n\r\n`);
      child.stdin.write(body);
    };

    try {
      const exitPromise = new Promise<number | null>((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          reject(new Error('timed out waiting for flamme lsp process to exit with open stdin'));
        }, 5000);
        child.once('exit', (code) => {
          clearTimeout(timer);
          resolve(code);
        });
        child.once('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
      });

      sendToChild({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { rootUri: pathToFileURL(root).href },
      });
      sendToChild({ jsonrpc: '2.0', id: 2, method: 'shutdown' });
      sendToChild({ jsonrpc: '2.0', method: 'exit' });

      const exitCode = await exitPromise;
      expect(exitCode).toBe(0);
    } finally {
      child.kill();
    }
  });

  it('handles a failing stdout write without throwing an unhandled stream error', async () => {
    const root = mkdtempSync(join(tmpdir(), 'flamme-cli-lsp-write-err-'));
    tempDirs.push(root);
    writeFileSync(join(root, 'schema.graphql'), SCHEMA, 'utf8');
    writeFileSync(
      join(root, 'flamme.config.ts'),
      `export default { schemaPath: './schema.graphql', include: ['src/**/*.{vue,ts,gql}'] };\n`,
      'utf8',
    );
    const input = new PassThrough();
    const failingOutput = new Writable({
      write(_chunk, _encoding, callback) {
        callback(new Error('EPIPE: broken pipe'));
      },
    });
    const stderr: string[] = [];
    const runPromise = run(
      ['lsp', '--stdio'],
      { cwd: root, stdout: () => {}, stderr: (line) => stderr.push(line) },
      { input, output: failingOutput },
    );
    sendLsp(input, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { rootUri: pathToFileURL(root).href },
    });
    const code = await runPromise;
    expect(code).toBe(EXIT_CODES.internalError);
    expect(stderr.join('\n')).toContain('EPIPE: broken pipe');
  });
});
