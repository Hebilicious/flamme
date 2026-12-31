import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const TSC_BIN = resolve(import.meta.dirname, '../../../node_modules/typescript/bin/tsc');
const RUNTIME_TYPES = resolve(import.meta.dirname, '../../runtime/dist/public.d.ts');

import { resolveConfig } from '../src/config.js';
import { emitDeclarations, emitProjectDeclaration } from '../src/declarations.js';
import { createFixtureProject } from './fixtures.js';

describe('declaration sidecars', () => {
  it('updates only changed documents and emits no project file for a single client', async () => {
    const project = await createFixtureProject({
      'src/Ping.gql': 'query Ping { ping }',
      'src/other.ts': 'export {}',
    });
    try {
      const config = resolveConfig(
        { schema: 'type Query { ping: String! pong: Int! }', include: ['src/**'] },
        project.root,
      );
      const sidecar = join(project.root, 'src/Ping.d.gql.ts');
      expect(emitProjectDeclaration(config)).toContain('export type ClientName = never;');
      expect((await emitDeclarations(config)).written).toEqual([sidecar]);
      expect(await readFile(sidecar, 'utf8')).toContain('readonly ping: string;');
      expect((await emitDeclarations(config)).written).toEqual([]);
      await writeFile(join(project.root, 'src/Ping.gql'), 'query Ping { pong }');
      expect((await emitDeclarations(config)).written).toEqual([sidecar]);
      expect(await readFile(sidecar, 'utf8')).toContain('readonly pong: number;');
    } finally {
      await project.dispose();
    }
  });

  it('emits both schema and operation sidecars and the client name union once', async () => {
    const project = await createFixtureProject({
      'a.graphql': 'type Query { foo: String! }',
      'b.graphql': 'type Query { bar: Int! }',
      'src/a/Foo.graphql': 'query Foo { foo }',
      'src/b/Bar.gql': 'query Bar { bar }',
    });
    try {
      const config = resolveConfig(
        {
          clients: {
            a: { schemaPath: './a.graphql', include: ['src/a/**'] },
            b: { schemaPath: './b.graphql', include: ['src/b/**'] },
          },
        },
        project.root,
      );
      const files = [
        'a.d.graphql.ts',
        'b.d.graphql.ts',
        'src/a/Foo.d.graphql.ts',
        'src/b/Bar.d.gql.ts',
        '.flamme/project.d.ts',
      ];
      expect((await emitDeclarations(config)).written).toEqual(
        files.map((file) => join(project.root, file)),
      );
      expect(await readFile(join(config.runtimeDir, 'project.d.ts'), 'utf8')).toContain(
        'export type ClientName = "a" | "b";',
      );
      expect((await emitDeclarations(config)).written).toEqual([]);
    } finally {
      await project.dispose();
    }
  });

  it('skips schema and document sidecars outside projectDir and inlines schema types', async () => {
    const project = await createFixtureProject({
      'app-api/schema.graphql': 'enum Status { OK FAIL }\ntype Query { status: Status! }\n',
      'app-api/External.gql': 'query External { status }\n',
      'app/src/Ping.gql': 'query Ping { status }\n',
    });
    try {
      const appDir = join(project.root, 'app');
      const config = resolveConfig(
        {
          schemaPath: '../app-api/schema.graphql',
          include: ['src/**/*.gql', '../app-api/**/*.gql'],
        },
        appDir,
      );
      const result = await emitDeclarations(config);
      const operationSidecar = join(appDir, 'src/Ping.d.gql.ts');

      expect(result.written).toEqual([operationSidecar]);
      expect(existsSync(join(project.root, 'app-api/schema.d.graphql.ts'))).toBe(false);
      expect(existsSync(join(project.root, 'app-api/External.d.gql.ts'))).toBe(false);
      const operationDts = await readFile(operationSidecar, 'utf8');
      expect(operationDts).toContain('type Status$options = "OK" | "FAIL";');
      expect(operationDts).toContain('readonly status: Status$options;');
      expect(operationDts).not.toContain('app-api/schema.graphql');
    } finally {
      await project.dispose();
    }
  });

  it('typechecks cross-file concrete-subtype spreads on unkeyed and keyed interfaces', async () => {
    const project = await createFixtureProject({
      'schema.graphql': `interface ProjectLike {
  name: String!
}
interface Named {
  name: String!
}
type GlobalProject implements ProjectLike & Named {
  id: ID!
  name: String!
  projectRoot: String!
}
type LocalProject implements ProjectLike {
  id: ID!
  name: String!
}
interface KeyedNode {
  id: ID!
}
type Article implements KeyedNode {
  id: ID!
  title: String!
}
type Video implements KeyedNode {
  id: ID!
  duration: Int!
}
type Query {
  projects: [ProjectLike!]!
  nodes: [KeyedNode!]!
}
`,
      'src/GlobalProjectCard.gql':
        'fragment GlobalProjectCard on GlobalProject { id projectRoot }\n',
      'src/ArticleCard.gql': 'fragment ArticleCard on Article { title }\n',
      'src/Dashboard.gql': `query Dashboard {
  projects {
    __typename
    ...GlobalProjectCard
  }
  nodes {
    __typename
    ...ArticleCard
  }
}
`,
      'src/check.ts': `import type { Dashboard$result } from './Dashboard.gql';
import type { GlobalProjectCard$key } from './GlobalProjectCard.gql';
import type { ArticleCard$key } from './ArticleCard.gql';

declare const data: Dashboard$result;
declare function useGlobal(key: GlobalProjectCard$key): void;
declare function useArticle(key: ArticleCard$key): void;

for (const project of data.projects) {
  if (project.__typename === 'GlobalProject') {
    useGlobal(project);
  } else {
    // @ts-expect-error non-matching implementor must not carry GlobalProjectCard
    useGlobal(project);
  }
}

for (const node of data.nodes) {
  if (node.__typename === 'Article') {
    useArticle(node);
  } else {
    // @ts-expect-error non-matching implementor must not carry ArticleCard
    useArticle(node);
  }
}
`,
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          module: 'ESNext',
          moduleResolution: 'Bundler',
          target: 'ES2022',
          allowArbitraryExtensions: true,
          paths: {
            '@flamme-graphql/runtime': [RUNTIME_TYPES],
          },
        },
        include: ['src/**/*', '*.d.graphql.ts'],
      }),
    });
    try {
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['src/**/*.gql'], fragmentOwnership: 'off' },
        project.root,
      );
      await emitDeclarations(config);
      const { stdout, stderr } = await execFileAsync(process.execPath, [
        TSC_BIN,
        '-p',
        join(project.root, 'tsconfig.json'),
      ]);
      expect(`${stdout}${stderr}`.trim()).toBe('');
    } finally {
      await project.dispose();
    }
  });

  it('typechecks modular extend type schemas without TS2300 and merges disjoint @mask_disable unions', async () => {
    const project = await createFixtureProject({
      'schema.graphql': `type Query {
  _: String
  search: [SearchResult!]!
  node: Node
}
extend type Query {
  _: String
  ping: String!
}
interface Node {
  id: ID!
}
type Post implements Node {
  id: ID!
  title: String!
}
extend type Post {
  id: ID!
  body: String!
}
type User implements Node {
  id: ID!
  name: String!
}
union SearchResult = Post | User
`,
      'src/UserBranch.gql': `fragment UserBranch on Query {
  search {
    ... on User {
      id
      name
    }
  }
  node {
    ... on User {
      name
    }
  }
}
`,
      'src/SearchPage.gql': `query SearchPage {
  ...UserBranch @mask_disable
  search {
    ... on Post {
      id
      title
    }
  }
  node {
    id
    ... on Post {
      title
    }
  }
}
`,
      'src/check.ts': `import type { SearchPage$result, SearchPage$unmasked } from './SearchPage.gql';

declare const data: SearchPage$result;
declare const unmasked: SearchPage$unmasked;

for (const item of data.search) {
  if (item.__typename === 'Post') {
    const title: string = item.title;
    void title;
    // @ts-expect-error Post branch does not have User.name
    void item.name;
  } else if (item.__typename === 'User') {
    const name: string = item.name;
    void name;
    // @ts-expect-error User branch does not have Post.title
    void item.title;
  } else {
    const other: '%other' = item.__typename;
    void other;
  }
}

if (data.node !== null) {
  const id: string = data.node.id;
  void id;
  if (data.node.__typename === 'Post') {
    const title: string = data.node.title;
    void title;
  } else if (data.node.__typename === 'User') {
    const name: string = data.node.name;
    void name;
  }
}

for (const item of unmasked.search) {
  if (item.__typename === 'Post') {
    const title: string = item.title;
    void title;
  } else if (item.__typename === 'User') {
    const name: string = item.name;
    void name;
  }
}
`,
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          module: 'ESNext',
          moduleResolution: 'Bundler',
          target: 'ES2022',
          allowArbitraryExtensions: true,
          paths: {
            '@flamme-graphql/runtime': [RUNTIME_TYPES],
          },
        },
        include: ['src/**/*', '*.d.graphql.ts'],
      }),
    });
    try {
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['src/**/*.gql'], fragmentOwnership: 'off' },
        project.root,
      );
      await emitDeclarations(config);
      const { stdout, stderr } = await execFileAsync(process.execPath, [
        TSC_BIN,
        '-p',
        join(project.root, 'tsconfig.json'),
      ]);
      expect(`${stdout}${stderr}`.trim()).toBe('');
    } finally {
      await project.dispose();
    }
  });

  it('never writes .d.json.ts beside .json introspection schemas and typechecks with resolveJsonModule', async () => {
    const introspection = {
      __schema: {
        queryType: { name: 'Query' },
        mutationType: null,
        subscriptionType: null,
        types: [
          {
            kind: 'OBJECT',
            name: 'Query',
            fields: [
              {
                name: 'status',
                args: [],
                type: {
                  kind: 'NON_NULL',
                  name: null,
                  ofType: { kind: 'ENUM', name: 'Status', ofType: null },
                },
                isDeprecated: false,
                deprecationReason: null,
              },
            ],
            interfaces: [],
          },
          {
            kind: 'ENUM',
            name: 'Status',
            enumValues: [
              { name: 'OK', isDeprecated: false, deprecationReason: null },
              { name: 'FAIL', isDeprecated: false, deprecationReason: null },
            ],
          },
        ],
        directives: [],
      },
    };
    const project = await createFixtureProject({
      'schema.json': JSON.stringify(introspection, null, 2),
      'src/Ping.gql': 'query Ping { status }\n',
      'src/check.ts': `import schemaJson from '../schema.json';
import type { Ping$result } from './Ping.gql';

const rootName: string = schemaJson.__schema.queryType.name;
declare const res: Ping$result;
const status: 'OK' | 'FAIL' = res.status;
void rootName;
void status;
`,
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          module: 'ESNext',
          moduleResolution: 'Bundler',
          target: 'ES2022',
          resolveJsonModule: true,
          allowArbitraryExtensions: true,
          paths: {
            '@flamme-graphql/runtime': [RUNTIME_TYPES],
          },
        },
        include: ['src/**/*', '.flamme/**/*.d.graphql.ts', 'schema.json'],
      }),
    });
    try {
      const config = resolveConfig(
        { schemaPath: './schema.json', include: ['src/**/*.gql'], fragmentOwnership: 'off' },
        project.root,
      );
      const result = await emitDeclarations(config);
      expect(existsSync(join(project.root, 'schema.d.json.ts'))).toBe(false);
      expect(result.written).toContain(join(config.runtimeDir, 'schema.d.graphql.ts'));
      expect(result.written).toContain(join(project.root, 'src/Ping.d.gql.ts'));

      const { stdout, stderr } = await execFileAsync(process.execPath, [
        TSC_BIN,
        '-p',
        join(project.root, 'tsconfig.json'),
      ]);
      expect(`${stdout}${stderr}`.trim()).toBe('');
    } finally {
      await project.dispose();
    }
  });
});
