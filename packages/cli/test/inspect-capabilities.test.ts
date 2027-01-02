import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture, type FixtureOverrides } from './fixture.js';

const fixtures: CliFixture[] = [];

async function fixture(overrides: FixtureOverrides = {}): Promise<CliFixture> {
  const created = await createFixture(overrides);
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

function parseJsonRecord(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Expected JSON object output');
  }
  return Object.fromEntries(Object.entries(parsed));
}

describe('flamme inspect --capabilities', () => {
  it('prints JSON capability attribution listing enabled and pruned FLAMME_CAP_* flags', async () => {
    const project = await fixture({
      'src/Info.gql': 'query Info @loading { species(id: 1) { id name @loading } }\n',
    });
    await writeFile(
      join(project.root, 'src/main.ts'),
      [
        "import { cacheKeys } from 'virtual:flamme/runtime';",
        'export const cfg = { pollInterval: 2000, keys: cacheKeys };',
      ].join('\n'),
      'utf8',
    );

    expect(await run(['inspect', '--capabilities'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    expect(project.out).toHaveLength(1);

    const payload = parseJsonRecord(project.out[0] ?? '{}');
    expect(payload['usesVirtualRuntime']).toBe(true);
    expect(payload['virtualRuntimeFile']).toBe('src/main.ts');
    const entries = Array.isArray(payload['capabilities']) ? payload['capabilities'] : [];
    expect(Number(payload['enabledCount']) + Number(payload['prunedCount'])).toBe(entries.length);

    const byName = new Map<string, unknown>();
    for (const entry of entries) {
      if (typeof entry === 'object' && entry !== null) {
        const cap = Reflect.get(entry, 'capability');
        if (typeof cap === 'string') {
          byName.set(cap, entry);
        }
      }
    }
    expect(byName.get('loading')).toMatchObject({
      define: 'FLAMME_CAP_LOADING',
      enabled: true,
      cause: { source: 'compiler', file: 'src/Info.gql', document: 'Info' },
    });
    expect(byName.get('polling')).toMatchObject({
      define: 'FLAMME_CAP_POLLING',
      enabled: true,
      cause: { source: 'source', file: 'src/main.ts' },
    });
    expect(byName.get('fragments')).toEqual({
      capability: 'fragments',
      define: 'FLAMME_CAP_FRAGMENTS',
      enabled: false,
    });
    expect(byName.get('subscriptions')).toEqual({
      capability: 'subscriptions',
      define: 'FLAMME_CAP_SUBSCRIPTIONS',
      enabled: false,
    });
  });

  it('prints a readable enabled/pruned summary with --human and reports 0 pruned when pruning is inactive', async () => {
    const project = await fixture({
      'src/Card.gql': 'fragment Card on Species { id name }\n',
      'src/Info.gql': 'query Info { species(id: 1) { ...Card } }\n',
    });
    expect(await run(['inspect', '--capabilities'], project.io)).toBe(0);
    const jsonPayload = parseJsonRecord(project.out[0] ?? '{}');
    expect(jsonPayload['usesVirtualRuntime']).toBe(false);
    expect(jsonPayload['prunedCount']).toBe(0);
    const entries = Array.isArray(jsonPayload['capabilities']) ? jsonPayload['capabilities'] : [];
    expect(jsonPayload['enabledCount']).toBe(entries.length);

    project.out.length = 0;
    expect(await run(['inspect', '--capabilities', '--human'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    const rendered = project.out.join('\n');
    expect(rendered).toMatch(/pruning\s+inactive/u);
    expect(rendered).toMatch(/pruned\s+0/u);
    expect(rendered).toContain('enabled capabilities:');
    expect(rendered).toContain('unused capabilities (not pruned while pruning is inactive):');
    expect(rendered).toContain('pruned capabilities:');
    expect(rendered).toContain('(none — pruning inactive)');
    expect(rendered).toContain('FLAMME_CAP_FRAGMENTS');
    expect(rendered).toContain('src/Card.gql');
    expect(rendered).toContain('FLAMME_CAP_SUBSCRIPTIONS');
  });
});
