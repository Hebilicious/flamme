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

/** Extracts diagnostic arrays published for `uri`. */
function diagnosticsForUri(
  frames: readonly Record<string, unknown>[],
  uri: string,
): Record<string, unknown>[][] {
  const out: Record<string, unknown>[][] = [];
  for (const frame of frames) {
    if (frame['method'] !== 'textDocument/publishDiagnostics') {
      continue;
    }
    const params = frame['params'];
    if (!isRecord(params) || params['uri'] !== uri || !Array.isArray(params['diagnostics'])) {
      continue;
    }
    out.push(
      params['diagnostics'].filter((entry): entry is Record<string, unknown> => isRecord(entry)),
    );
  }
  return out;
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

  it('serves completion, hover, definition, and live diagnostics over stdio via flamme.config.ts', async () => {
    const root = mkdtempSync(join(tmpdir(), 'flamme-cli-lsp-'));
    tempDirs.push(root);
    mkdirSync(join(root, 'src/components'), { recursive: true });
    writeFileSync(join(root, 'schema.graphql'), SCHEMA, 'utf8');
    writeFileSync(
      join(root, 'flamme.config.ts'),
      `export default { schemaPath: './schema.graphql', include: ['src/**/*.{vue,ts,gql}'] };\n`,
      'utf8',
    );
    const spritePath = join(root, 'src/components/SpriteInfo.vue');
    writeFileSync(
      spritePath,
      `<script setup lang="ts">\nimport { graphql } from '$flamme';\n\nexport const SpriteInfo = graphql(\`\n  fragment SpriteInfo on Species {\n    id\n    sprites {\n      fr\n    }\n  }\n\`);\n</script>\n`,
      'utf8',
    );
    const queryPath = join(root, 'src/Info.gql');
    writeFileSync(
      queryPath,
      `query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    ...SpriteInfo @\n  }\n}\n`,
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

    const rootUri = pathToFileURL(root).href;
    const spriteUri = pathToFileURL(spritePath).href;
    const queryUri = pathToFileURL(queryPath).href;

    sendLsp(input, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { rootUri },
    });
    sendLsp(input, { jsonrpc: '2.0', method: 'initialized', params: {} });
    sendLsp(input, {
      jsonrpc: '2.0',
      id: 2,
      method: 'textDocument/completion',
      params: { textDocument: { uri: spriteUri }, position: { line: 7, character: 8 } },
    });
    sendLsp(input, {
      jsonrpc: '2.0',
      id: 3,
      method: 'textDocument/completion',
      params: { textDocument: { uri: queryUri }, position: { line: 3, character: 19 } },
    });
    sendLsp(input, {
      jsonrpc: '2.0',
      id: 4,
      method: 'textDocument/definition',
      params: { textDocument: { uri: queryUri }, position: { line: 3, character: 10 } },
    });
    sendLsp(input, {
      jsonrpc: '2.0',
      id: 5,
      method: 'textDocument/hover',
      params: { textDocument: { uri: queryUri }, position: { line: 1, character: 4 } },
    });
    sendLsp(input, {
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: {
          uri: spriteUri,
          languageId: 'vue',
          version: 1,
          text: `<script setup lang="ts">\nimport { graphql } from '$flamme';\n\nexport const SpriteInfo = graphql(\`\n  fragment SpriteInfo on Species {\n    id\n    sprites {\n      front\n    }\n  }\n\`);\n</script>\n`,
        },
      },
    });
    sendLsp(input, {
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: {
          uri: queryUri,
          languageId: 'graphql',
          version: 1,
          text: 'query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    badField\n  }\n}\n',
        },
      },
    });
    sendLsp(input, {
      jsonrpc: '2.0',
      method: 'textDocument/didChange',
      params: {
        textDocument: { uri: queryUri, version: 2 },
        contentChanges: [
          {
            text: 'query Info($id: Int! = 1) {\n  species(id: $id) {\n    id\n    name\n    ...SpriteInfo\n  }\n}\n',
          },
        ],
      },
    });
    sendLsp(input, { jsonrpc: '2.0', id: 6, method: 'shutdown' });
    sendLsp(input, { jsonrpc: '2.0', method: 'exit' });

    const code = await runPromise;
    expect(stderr).toEqual([]);
    expect(code).toBe(EXIT_CODES.success);

    const frames = parseFrames(chunks);
    const initResp = frames.find((msg) => msg['id'] === 1);
    expect(initResp).toBeDefined();

    expect(completionLabels(frames.find((msg) => msg['id'] === 2))).toEqual(['front']);

    const dirLabels = completionLabels(frames.find((msg) => msg['id'] === 3));
    expect(dirLabels).toContain('@as');
    expect(dirLabels).toContain('@defer');
    expect(dirLabels).toContain('@loading');

    const defResult = frames.find((msg) => msg['id'] === 4)?.['result'];
    expect(isRecord(defResult) ? defResult['uri'] : undefined).toBe(spriteUri);
    const defRange =
      isRecord(defResult) && isRecord(defResult['range']) ? defResult['range'] : undefined;
    const defStart =
      defRange !== undefined && isRecord(defRange['start']) ? defRange['start'] : undefined;
    expect(defStart?.['line']).toBe(4);

    const hoverResult = frames.find((msg) => msg['id'] === 5)?.['result'];
    const hoverContents =
      isRecord(hoverResult) && isRecord(hoverResult['contents'])
        ? hoverResult['contents']
        : undefined;
    expect(hoverContents?.['value']).toContain('Query.species(id: Int!): Species');

    const queryDiagLists = diagnosticsForUri(frames, queryUri);
    expect(queryDiagLists.some((entries) => entries.length > 0)).toBe(true);
    expect(queryDiagLists.at(-1)).toEqual([]);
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
