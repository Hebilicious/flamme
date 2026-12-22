import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture } from './fixture.js';

const fixtures: CliFixture[] = [];

async function fixture(): Promise<CliFixture> {
  const created = await createFixture({
    'src/Sprite.gql': 'fragment Sprite on Species { name }\n',
    'src/Info.gql': 'query Info { species(id: 1) { id ...Sprite } }\n',
  });
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

interface JsonRpcResponse {
  readonly id?: number;
  readonly result?: Record<string, unknown>;
  readonly error?: Record<string, unknown>;
}

/** Sends JSON-RPC newline-delimited messages to `flamme mcp` and waits for every request response. */
async function callMcp(
  cwd: string,
  messages: readonly Record<string, unknown>[],
): Promise<readonly JsonRpcResponse[]> {
  const input = new PassThrough();
  const output = new PassThrough();
  const expectedIds = new Set(
    messages.map((message) => message['id']).filter((id): id is number => typeof id === 'number'),
  );
  const responses: JsonRpcResponse[] = [];
  let buffer = '';
  let resolveDone: (() => void) | undefined;
  const allAnswered = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  output.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line !== '') {
        const parsed: JsonRpcResponse = JSON.parse(line);
        responses.push(parsed);
        if (parsed.id !== undefined) {
          expectedIds.delete(parsed.id);
          if (expectedIds.size === 0) {
            resolveDone?.();
          }
        }
      }
      newline = buffer.indexOf('\n');
    }
  });
  const stderr: string[] = [];

  const pending = run(
    ['mcp'],
    { cwd, stdout: () => {}, stderr: (line) => stderr.push(line) },
    { input, output },
  );

  for (const message of messages) {
    input.write(`${JSON.stringify(message)}\n`);
  }
  await allAnswered;
  input.end();

  const code = await pending;
  expect(code).toBe(0);
  expect(stderr).toEqual([]);
  return responses;
}

describe('flamme mcp', () => {
  it('lists only MCP-audience tools and serves check, explain, and refs over stdio', async () => {
    const project = await fixture();
    const responses = await callMcp(project.root, [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'test', version: '1.0.0' },
        },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'project_check', arguments: {} },
      },
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'document_explain', arguments: { name: 'Info' } },
      },
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'fragment_refs', arguments: { fragment: 'Sprite' } },
      },
    ]);

    const listResult = responses.find((msg) => msg.id === 2)?.result;
    const tools = Array.isArray(listResult?.['tools']) ? listResult['tools'] : [];
    const names = tools
      .map((tool: unknown) =>
        typeof tool === 'object' && tool !== null ? Reflect.get(tool, 'name') : undefined,
      )
      .filter((name): name is string => typeof name === 'string')
      .toSorted();

    expect(names).toEqual([
      'document_explain',
      'fragment_refs',
      'project_check',
      'project_generate',
      'project_init',
    ]);
    const destructive = tools
      .filter(
        (tool: unknown) =>
          typeof tool === 'object' &&
          tool !== null &&
          Reflect.get(Reflect.get(tool, 'annotations') ?? {}, 'destructiveHint') === true,
      )
      .map((tool: unknown) => String(Reflect.get(Object(tool), 'name')))
      .toSorted();
    expect(destructive).toEqual(['project_generate', 'project_init']);
    expect(names).not.toContain('lsp_serve');
    expect(names).not.toContain('mcp_serve');

    const checkResult = responses.find((msg) => msg.id === 3)?.result;
    expect(checkResult?.['isError']).not.toBe(true);
    expect(checkResult?.['structuredContent']).toMatchObject({
      ok: true,
      documents: 2,
      diagnostics: [],
    });

    const explainResult = responses.find((msg) => msg.id === 4)?.result;
    expect(explainResult?.['structuredContent']).toMatchObject({
      document: { name: 'Info', kind: 'query' },
      diagnostics: [],
    });

    const refsResult = responses.find((msg) => msg.id === 5)?.result;
    expect(refsResult?.['structuredContent']).toMatchObject({
      fragment: 'Sprite',
      definition: { file: 'src/Sprite.gql', onType: 'Species' },
    });
  });

  it('sets isError on project_check when the project has compile errors', async () => {
    const project = await fixture();
    await project.write('src/Broken.gql', 'query Broken { nope }\n');

    const responses = await callMcp(project.root, [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'test', version: '1.0.0' },
        },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'project_check', arguments: {} },
      },
    ]);

    const checkResult = responses.find((msg) => msg.id === 2)?.result;
    expect(checkResult?.['isError']).toBe(true);
    expect(checkResult?.['structuredContent']).toMatchObject({
      ok: false,
      diagnostics: [expect.objectContaining({ code: 'FLM1007' })],
    });
  });

  it('returns exit 130 when aborted via AbortSignal while serving', async () => {
    const project = await fixture();
    const controller = new AbortController();
    const input = new PassThrough();
    const output = new PassThrough();
    const ready = new Promise<void>((resolve) => {
      output.once('data', () => resolve());
    });
    const pending = run(
      ['mcp'],
      { cwd: project.root, stdout: () => {}, stderr: () => {} },
      { input, output, signal: controller.signal },
    );
    input.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'test', version: '1.0.0' },
        },
      })}\n`,
    );
    await ready;
    controller.abort();
    expect(await pending).toBe(130);

    const preAborted = new AbortController();
    preAborted.abort();
    const preCode = await run(
      ['mcp'],
      { cwd: project.root, stdout: () => {}, stderr: () => {} },
      { input: new PassThrough(), output: new PassThrough(), signal: preAborted.signal },
    );
    expect(preCode).toBe(130);
  });

  it('honors an independently supplied input stream when output is omitted', async () => {
    const project = await fixture();
    const input = new PassThrough();
    let buffer = '';
    const originalWrite = process.stdout.write.bind(process.stdout);
    const responsePromise = new Promise<JsonRpcResponse>((resolve) => {
      process.stdout.write = (chunk: string | Uint8Array): boolean => {
        buffer += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.length === 0) {
            continue;
          }
          const message: JsonRpcResponse = JSON.parse(trimmed);
          if (message.id === 1) {
            resolve(message);
          }
        }
        return true;
      };
    });

    try {
      const pending = run(
        ['mcp'],
        { cwd: project.root, stdout: () => {}, stderr: () => {} },
        { input },
      );
      input.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'test', version: '1.0.0' },
          },
        })}\n`,
      );
      const response = await responsePromise;
      input.end();
      expect(await pending).toBe(0);
      expect(response).toMatchObject({
        id: 1,
        result: { serverInfo: { name: 'flamme' } },
      });
    } finally {
      process.stdout.write = originalWrite;
    }
  });
});
