import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve as resolvePath } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { skill as parseSkill } from '@acid-cat/core-ts/skills';
import { MCP_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION_KEY } from '@acid-cat/spec-ts';
import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { flammeSkill } from '../src/generated/skill-bundle.js';
import { createFixture, type CliFixture } from './fixture.js';

const execFileAsync = promisify(execFile);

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

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'test', version: '1.0.0' },
  },
};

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
      INITIALIZE,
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
      {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'schema_usage', arguments: { type: 'Species' } },
      },
      {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: {
          name: 'schema_impact',
          arguments: { nextSchema: 'server/schema.graphql' },
        },
      },
      {
        jsonrpc: '2.0',
        id: 8,
        method: 'tools/call',
        params: {
          name: 'document_fixture',
          arguments: { name: 'Info', seed: 7 },
        },
      },
    ]);

    const tools = responses.find((msg) => msg.id === 2)?.result?.['tools'];
    expect(tools).toHaveLength(12);
    const readOnly = { readOnlyHint: true, idempotentHint: true };
    const destructive = { readOnlyHint: false, destructiveHint: true, idempotentHint: true };
    expect(tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'document_explain', annotations: readOnly }),
        expect.objectContaining({ name: 'document_fixture', annotations: readOnly }),
        expect.objectContaining({ name: 'fragment_refs', annotations: readOnly }),
        expect.objectContaining({ name: 'operations_diff', annotations: readOnly }),
        expect.objectContaining({ name: 'project_check', annotations: readOnly }),
        expect.objectContaining({ name: 'project_fix', annotations: destructive }),
        expect.objectContaining({ name: 'project_generate', annotations: destructive }),
        expect.objectContaining({ name: 'project_init', annotations: destructive }),
        expect.objectContaining({ name: 'project_inspect', annotations: readOnly }),
        expect.objectContaining({ name: 'project_typecheck', annotations: readOnly }),
        expect.objectContaining({ name: 'schema_impact', annotations: readOnly }),
        expect.objectContaining({ name: 'schema_usage', annotations: readOnly }),
      ]),
    );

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

    const usageResult = responses.find((msg) => msg.id === 6)?.result;
    expect(usageResult?.['isError']).not.toBe(true);
    expect(usageResult?.['structuredContent']).toMatchObject({
      documents: 2,
      unusedOnly: false,
      entries: expect.arrayContaining([
        expect.objectContaining({
          coordinate: 'Species.name',
          used: true,
          operations: ['Info'],
        }),
      ]),
    });

    const impactResult = responses.find((msg) => msg.id === 7)?.result;
    expect(impactResult?.['isError']).not.toBe(true);
    expect(impactResult?.['structuredContent']).toMatchObject({
      ok: true,
      failOn: 'breaking',
      summary: {
        breaking: 0,
        risk: 0,
        deprecated: 0,
        safe: 0,
        sourceDocuments: 2,
      },
      changes: [],
    });

    const fixtureResult = responses.find((msg) => msg.id === 8)?.result;
    expect(fixtureResult?.['isError']).not.toBe(true);
    expect(fixtureResult?.['structuredContent']).toMatchObject({
      name: 'Info',
      kind: 'query',
      rootType: 'Query',
      seed: 7,
      diagnostics: [],
    });
  });

  it('sets isError on schema_impact when breaking changes exist and matches CLI JSON', async () => {
    const project = await fixture();
    await project.write(
      'server/next.graphql',
      'type Query { species(id: Int!): Species }\ntype Species { id: ID! }\n',
    );

    const responses = await callMcp(project.root, [
      INITIALIZE,
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'schema_impact', arguments: { nextSchema: 'server/next.graphql' } },
      },
    ]);

    const impactResult = responses.find((msg) => msg.id === 2)?.result;
    expect(impactResult?.['isError']).toBe(true);
    expect(impactResult?.['structuredContent']).toMatchObject({
      ok: false,
      failOn: 'breaking',
      summary: { breaking: 1 },
      changes: [
        expect.objectContaining({
          severity: 'breaking',
          kind: 'field-removed',
          coordinate: 'Species.name',
        }),
      ],
    });

    const cliCode = await run(['impact', 'server/next.graphql'], project.io);
    expect(cliCode).toBe(1);
    expect(JSON.parse(project.out.join('\n'))).toEqual(impactResult?.['structuredContent']);
  });

  it('sets isError on operations_diff negative verdict and matches CLI JSON', async () => {
    const project = await createFixture({
      'server/schema.graphql':
        'type Query { items(limit: Int): [Item!]! allItems: [Item!]! }\ntype Item { id: ID! }\n',
      'src/Info.gql': null,
      'src/ListItems.gql': 'query ListItems { items(limit: 10) { id } }\n',
    });
    fixtures.push(project);
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 'Flamme Test',
      GIT_AUTHOR_EMAIL: 'test@flamme.dev',
      GIT_COMMITTER_NAME: 'Flamme Test',
      GIT_COMMITTER_EMAIL: 'test@flamme.dev',
    };
    await execFileAsync('git', ['init', '-b', 'main'], { cwd: project.root, env: gitEnv });
    await execFileAsync('git', ['add', '-A'], { cwd: project.root, env: gitEnv });
    await execFileAsync('git', ['commit', '-m', 'base'], { cwd: project.root, env: gitEnv });
    await execFileAsync('git', ['checkout', '-b', 'feat'], { cwd: project.root, env: gitEnv });
    await project.write('src/Unbounded.gql', 'query Unbounded { allItems { id } }\n');

    const responses = await callMcp(project.root, [
      INITIALIZE,
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'operations_diff',
          arguments: { base: 'main', failOn: 'regression', markdown: true },
        },
      },
    ]);

    const diffResult = responses.find((msg) => msg.id === 2)?.result;
    expect(diffResult?.['isError']).toBe(true);
    expect(diffResult?.['structuredContent']).toMatchObject({
      ok: false,
      failOn: 'regression',
      summary: { added: 1, regressions: 1, unbounded: 1 },
    });

    const cliCode = await run(
      ['diff', '--base', 'main', '--fail-on', 'regression', '--markdown'],
      project.io,
    );
    expect(cliCode).toBe(1);
    expect(JSON.parse(project.out.join('\n'))).toEqual(diffResult?.['structuredContent']);
  });

  it('sets isError on project_check when the project has compile errors', async () => {
    const project = await fixture();
    await project.write('src/Broken.gql', 'query Broken { nope }\n');

    const responses = await callMcp(project.root, [
      INITIALIZE,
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

  it('returns exit 0 when aborted via AbortSignal while serving', async () => {
    const project = await fixture();
    const stderr: string[] = [];
    const controller = new AbortController();
    const input = new PassThrough();
    const output = new PassThrough();
    const ready = new Promise<void>((resolve) => {
      output.once('data', () => resolve());
    });
    const pending = run(
      ['mcp'],
      { cwd: project.root, stdout: () => {}, stderr: (line) => stderr.push(line) },
      { input, output, signal: controller.signal },
    );
    input.write(`${JSON.stringify(INITIALIZE)}\n`);
    await ready;
    controller.abort();
    expect(await pending).toBe(0);
    expect(stderr).toEqual([]);

    const preAborted = new AbortController();
    preAborted.abort();
    const unusedInput = new PassThrough();
    const preCode = await run(
      ['mcp'],
      { cwd: project.root, stdout: () => {}, stderr: (line) => stderr.push(line) },
      { input: unusedInput, output: new PassThrough(), signal: preAborted.signal },
    );
    expect(preCode).toBe(130);
    expect(unusedInput.destroyed).toBe(false);
    expect(JSON.parse(stderr.join(''))).toMatchObject({ kind: 'cancelled' });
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
      input.write(`${JSON.stringify(INITIALIZE)}\n`);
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

  it('serves the bundled downstream flamme skill over MCP resources/list, resources/read, and skills/* offline', async () => {
    const tmpBase = resolvePath(fileURLToPath(new URL('../../../.tmp', import.meta.url)));
    await mkdir(tmpBase, { recursive: true });
    const isolatedDir = await mkdtemp(join(tmpBase, 'flamme-mcp-skill-'));
    const modernMeta = { [MCP_PROTOCOL_VERSION_KEY]: MCP_PROTOCOL_VERSION };
    try {
      const responses = await callMcp(isolatedDir, [
        { jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: modernMeta } },
        { jsonrpc: '2.0', id: 2, method: 'resources/list', params: { _meta: modernMeta } },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'resources/read',
          params: { _meta: modernMeta, uri: 'skill://flamme/SKILL.md' },
        },
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'resources/read',
          params: { _meta: modernMeta, uri: 'skill://flamme/references/getting-started.md' },
        },
        {
          jsonrpc: '2.0',
          id: 5,
          method: 'resources/read',
          params: { _meta: modernMeta, uri: 'skill://flamme/references/does-not-exist.md' },
        },
        { jsonrpc: '2.0', id: 6, method: 'skills/list', params: { _meta: modernMeta } },
        {
          jsonrpc: '2.0',
          id: 7,
          method: 'skills/get',
          params: { _meta: modernMeta, uri: 'skill://flamme/SKILL.md' },
        },
      ]);

      const discoverResult = responses.find((msg) => msg.id === 1)?.result;
      expect(discoverResult?.['capabilities']).toMatchObject({
        resources: {},
        extensions: { 'io.modelcontextprotocol/skills': {} },
      });

      const resources = responses.find((msg) => msg.id === 2)?.result?.['resources'];
      expect(Array.isArray(resources)).toBe(true);
      expect(resources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            uri: 'skill://flamme/SKILL.md',
            name: 'flamme',
            mimeType: 'text/markdown',
          }),
          expect.objectContaining({
            uri: 'skill://flamme/references/getting-started.md',
            name: 'references/getting-started.md',
            mimeType: 'text/markdown',
          }),
          expect.objectContaining({
            uri: 'skill://flamme/references/agents-and-ci.md',
            name: 'references/agents-and-ci.md',
            mimeType: 'text/markdown',
          }),
          expect.objectContaining({
            uri: 'skill://flamme/references/fragments.md',
            name: 'references/fragments.md',
            mimeType: 'text/markdown',
          }),
        ]),
      );

      const skillDir = resolvePath(
        fileURLToPath(new URL('../../../skills/flamme', import.meta.url)),
      );
      const diskSkillMd = await readFile(join(skillDir, 'SKILL.md'), 'utf8');
      const bundledGettingStarted = flammeSkill.files['references/getting-started.md'];
      expect(typeof bundledGettingStarted).toBe('string');
      expect(bundledGettingStarted).toContain('# Getting started');

      const parsedDiskSkill = parseSkill({ 'SKILL.md': diskSkillMd });
      expect(parsedDiskSkill.frontmatter).toEqual(flammeSkill.frontmatter);

      const skillRead = responses.find((msg) => msg.id === 3)?.result;
      expect(skillRead).toMatchObject({
        resultType: 'complete',
        contents: [
          {
            uri: 'skill://flamme/SKILL.md',
            mimeType: 'text/markdown',
            text: diskSkillMd,
          },
        ],
      });

      const topicRead = responses.find((msg) => msg.id === 4)?.result;
      expect(topicRead).toMatchObject({
        resultType: 'complete',
        contents: [
          {
            uri: 'skill://flamme/references/getting-started.md',
            mimeType: 'text/markdown',
            text: bundledGettingStarted,
          },
        ],
      });

      const missingRead = responses.find((msg) => msg.id === 5);
      expect(missingRead?.error).toMatchObject({ code: -32602 });

      const skillsList = responses.find((msg) => msg.id === 6)?.result?.['skills'];
      expect(skillsList).toEqual([
        expect.objectContaining({
          uri: 'skill://flamme/SKILL.md',
          frontmatter: expect.objectContaining({ name: 'flamme' }),
          resources: expect.arrayContaining([
            expect.objectContaining({
              uri: 'skill://flamme/SKILL.md',
              digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
            }),
          ]),
        }),
      ]);

      const skillGet = responses.find((msg) => msg.id === 7)?.result?.['skill'];
      expect(skillGet).toMatchObject({
        uri: 'skill://flamme/SKILL.md',
        frontmatter: expect.objectContaining({ name: 'flamme' }),
      });
    } finally {
      await rm(isolatedDir, { recursive: true, force: true });
    }
  });
});
