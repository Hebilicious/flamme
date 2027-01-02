/**
 * Compiler configuration, `$flamme/vue` emission, and `FLM1083` validation tests for
 * `cacheMode: 'normalized' | 'document'` (`FLM-317`).
 */
import { execFile } from 'node:child_process';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { ConfigError, resolveConfig } from '../src/config.js';
import { compileFixture } from './harness.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');

const SCHEMA = `
interface Node {
  id: ID!
}

type Species implements Node {
  id: ID!
  name: String!
  bio: String
  favorite: Boolean!
}

type PageInfo {
  hasNextPage: Boolean!
  hasPreviousPage: Boolean!
  startCursor: String
  endCursor: String
}

type SpeciesEdge {
  cursor: String!
  node: Species!
}

type SpeciesConnection {
  edges: [SpeciesEdge!]!
  pageInfo: PageInfo!
}

type Query {
  node(id: ID!): Node
  species(id: ID!): Species
  catalog(first: Int, after: String): SpeciesConnection!
  favorites: [Species!]!
}

type Mutation {
  renameSpecies(id: ID!, name: String!): Species!
  addFavorite(id: ID!): Species!
}

type Subscription {
  speciesUpdated(id: ID!): Species!
}
`;

describe('FLM-317: cacheMode configuration and $flamme/vue emission', () => {
  it('defaults cacheMode to normalized and validates allowed values and multi-client combinations', () => {
    const resolved = resolveConfig({ schemaPath: './schema.graphql' }, process.cwd());
    expect(resolved.cacheMode).toBe('normalized');

    const docMode = resolveConfig(
      { schemaPath: './schema.graphql', cacheMode: 'document' },
      process.cwd(),
    );
    expect(docMode.cacheMode).toBe('document');

    expect(() =>
      resolveConfig(
        {
          schemaPath: './schema.graphql',
          // @ts-expect-error -- deliberate invalid value for validation test
          cacheMode: 'lite',
        },
        process.cwd(),
      ),
    ).toThrow(ConfigError);

    expect(() =>
      resolveConfig(
        {
          cacheMode: 'document',
          clients: {
            shop: { schemaPath: './shop.graphql', include: ['src/shop/**/*'] },
            cms: { schemaPath: './cms.graphql', include: ['src/cms/**/*'] },
          },
        },
        process.cwd(),
      ),
    ).toThrow(/cacheMode: 'document'.*clients/u);

    expect(() =>
      resolveConfig(
        {
          clients: {
            vue: { schemaPath: './vue.graphql', include: ['src/vue/**/*'] },
            cms: { schemaPath: './cms.graphql', include: ['src/cms/**/*'] },
          },
        },
        process.cwd(),
      ),
    ).toThrow(/reserved for the generated "\$flamme\/vue"/u);
  });

  it('emits .flamme/vue.ts pointing at @flamme-graphql/vue in normalized mode and @flamme-graphql/vue/document in document mode', async () => {
    const normalized = await compileFixture({
      'schema.graphql': SCHEMA,
      'src/GetSpecies.gql': 'query GetSpecies($id: ID!) { species(id: $id) { id name } }',
    });
    try {
      expect(normalized.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const vueEntry = normalized.file('vue.ts');
      expect(vueEntry).toContain("from '@flamme-graphql/vue'");
      expect(vueEntry).not.toContain("from '@flamme-graphql/vue/document'");
      expect(vueEntry).toContain('createFlamme');
      expect(vueEntry).toContain('useQuery');
      expect(vueEntry).toContain('useMutation');
    } finally {
      await normalized.dispose();
    }

    const document = await compileFixture(
      {
        'schema.graphql': SCHEMA,
        'src/GetSpecies.gql':
          'query GetSpecies($id: ID!, $withBio: Boolean!) @cache(policy: CacheOrNetwork) { species(id: $id) { id name bio @include(if: $withBio) } }',
        'src/RenameSpecies.gql':
          'mutation RenameSpecies($id: ID!, $name: String!) { renameSpecies(id: $id, name: $name) { id name } }',
      },
      { cacheMode: 'document' },
    );
    try {
      expect(document.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const vueEntry = document.file('vue.ts');
      expect(vueEntry).toContain("from '@flamme-graphql/vue/document'");
      expect(vueEntry).toContain('createFlamme');
      expect(vueEntry).toContain('useQuery');
      expect(vueEntry).toContain('useMutation');
    } finally {
      await document.dispose();
    }
  });

  it('typechecks identical $flamme/vue consumer imports under both normalized and document cache modes', async () => {
    const consumerSource = [
      "import { createFetchTransport } from '@flamme-graphql/runtime';",
      "import { createFlamme, useMutation, useQuery } from '$flamme/vue';",
      "import { cacheKeys, defaultKeys } from '$flamme/runtime';",
      "import GetSpecies from './GetSpecies.gql';",
      "import RenameSpecies from './RenameSpecies.gql';",
      'export function check() {',
      "  const flamme = createFlamme({ fetch: createFetchTransport({ url: '/graphql' }), keys: cacheKeys, defaultKeys });",
      "  const query = useQuery(GetSpecies, { id: '1' });",
      '  const mutation = useMutation(RenameSpecies);',
      '  const name: string | undefined = query.data.value?.species?.name;',
      "  const pending: Promise<string | undefined> = mutation.mutate({ variables: { id: '1', name: 'Raichu' } }).then((res) => res?.renameSpecies.name);",
      '  return { flamme, name, pending };',
      '}',
      '',
    ].join('\n');

    await Promise.all(
      (['normalized', 'document'] as const).map(async (mode) => {
        const compiled = await compileFixture(
          {
            'schema.graphql': SCHEMA,
            'src/GetSpecies.gql': 'query GetSpecies($id: ID!) { species(id: $id) { id name } }',
            'src/RenameSpecies.gql':
              'mutation RenameSpecies($id: ID!, $name: String!) { renameSpecies(id: $id, name: $name) { id name } }',
            'src/consumer.ts': consumerSource,
          },
          { cacheMode: mode },
        );
        try {
          expect(compiled.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
          const root = compiled.config.projectDir;
          await mkdir(join(root, 'node_modules/@flamme-graphql'), { recursive: true });
          await Promise.all([
            symlink(
              join(REPO_ROOT, 'packages/runtime'),
              join(root, 'node_modules/@flamme-graphql/runtime'),
            ),
            symlink(
              join(REPO_ROOT, 'packages/vue'),
              join(root, 'node_modules/@flamme-graphql/vue'),
            ),
            symlink(join(REPO_ROOT, 'node_modules/vue'), join(root, 'node_modules/vue')),
            symlink(join(REPO_ROOT, 'node_modules/@vue'), join(root, 'node_modules/@vue')),
            writeFile(
              join(root, 'tsconfig.json'),
              JSON.stringify({ extends: './.flamme/tsconfig.json' }, null, 2),
              'utf8',
            ),
          ]);
          const { stdout, stderr } = await execFileAsync(
            process.execPath,
            [TSC, '--noEmit', '-p', join(root, 'tsconfig.json')],
            { cwd: REPO_ROOT, maxBuffer: 16 * 1024 * 1024 },
          );
          expect(`${stdout}${stderr}`.trim()).toBe('');
        } finally {
          await compiled.dispose();
        }
      }),
    );
  }, 60_000);
});

describe('FLM-317: FLM1083 rejections under cacheMode: document', () => {
  const cases: ReadonlyArray<{
    readonly label: string;
    readonly files: Readonly<Record<string, string>>;
    readonly expectedFile: string;
    readonly expectedSnippet: string;
  }> = [
    {
      label: 'fragment definitions and spreads',
      files: {
        'src/SpeciesCard.gql': 'fragment SpeciesCard on Species { id name }',
        'src/GetSpecies.gql': 'query GetSpecies($id: ID!) { species(id: $id) { ...SpeciesCard } }',
      },
      expectedFile: 'src/SpeciesCard.gql',
      expectedSnippet: 'Fragment "SpeciesCard"',
    },
    {
      label: '@paginate',
      files: {
        'src/Catalog.gql':
          'query Catalog($first: Int = 10, $after: String) { catalog(first: $first, after: $after) @paginate { edges { node { id name } } pageInfo { hasNextPage endCursor } } }',
      },
      expectedFile: 'src/Catalog.gql',
      expectedSnippet: 'Directive "@paginate"',
    },
    {
      label: '@list',
      files: {
        'src/Favorites.gql': 'query Favorites { favorites @list(name: "FavList") { id name } }',
      },
      expectedFile: 'src/Favorites.gql',
      expectedSnippet: 'Directive "@list"',
    },
    {
      label: '@required',
      files: {
        'src/RequiredSpecies.gql':
          'query RequiredSpecies($id: ID!) { species(id: $id) { id bio @required(action: THROW) } }',
      },
      expectedFile: 'src/RequiredSpecies.gql',
      expectedSnippet: 'Directive "@required"',
    },
    {
      label: '@defer',
      files: {
        'src/DeferredSpecies.gql':
          'query DeferredSpecies($id: ID!) { species(id: $id) { id ... @defer(label: "bio") { bio } } }',
      },
      expectedFile: 'src/DeferredSpecies.gql',
      expectedSnippet: 'Directive "@defer"',
    },
    {
      label: 'subscription operations',
      files: {
        'src/OnSpecies.gql':
          'subscription OnSpecies($id: ID!) { speciesUpdated(id: $id) { id name } }',
      },
      expectedFile: 'src/OnSpecies.gql',
      expectedSnippet: 'Subscription "OnSpecies"',
    },
  ];

  for (const testCase of cases) {
    it(`rejects ${testCase.label} with actionable FLM1083 naming the file and suggesting removing cacheMode: 'document'`, async () => {
      const compiled = await compileFixture(
        {
          'schema.graphql': SCHEMA,
          ...testCase.files,
        },
        { cacheMode: 'document' },
      );
      try {
        const flm1083 = compiled.diagnostics.filter((entry) => entry.code === 'FLM1083');
        expect(flm1083.length).toBeGreaterThan(0);
        const match = flm1083.find(
          (entry) =>
            entry.location.file === testCase.expectedFile &&
            entry.message.includes(testCase.expectedSnippet) &&
            entry.message.includes(testCase.expectedFile),
        );
        expect(match).toBeDefined();
        expect(match?.severity).toBe('error');
        expect(match?.hint).toContain("cacheMode: 'document'");
      } finally {
        await compiled.dispose();
      }
    });
  }
});
