import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { build } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig, type FlammeConfig } from '../src/config.js';
import { generate } from '../src/generate.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

const NODE_SCHEMA = `
interface Node {
  id: ID!
}

type User implements Node {
  id: ID!
  name: String!
  bio(locale: String = "en"): String
}

type Note {
  id: ID!
  body: String!
}

type Query {
  node(id: ID!): Node
  nodes(ids: [ID!]!): [Node]!
  user(id: ID!): User
  note: Note
}
`;

const open: FixtureProject[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((project) => project.dispose()));
});

async function compile(
  files: Readonly<Record<string, string>>,
  extra: FlammeConfig = {},
  schema = NODE_SCHEMA,
) {
  const project = await createFixtureProject({ 'server/schema.graphql': schema, ...files });
  open.push(project);
  const config = resolveConfig(
    {
      schemaPath: './server/schema.graphql',
      include: ['src/**/*.gql'],
      ...extra,
    },
    project.root,
  );
  const result = await generate(config, { update: true });
  return {
    diagnostics: result.diagnostics,
    config,
    artifact: (name: string) => readFile(join(config.runtimeDir, `artifacts/${name}.ts`), 'utf8'),
  };
}

describe('refetch companions and client-mode @defer (FLM-11)', () => {
  it('generates <Fragment>_Refetch_Query with batch metadata for Node fragments and omits it for non-Node fragments', async () => {
    const compiled = await compile({
      'src/UserCard.gql': 'fragment UserCard on User { id name }',
      'src/NoteBody.gql': 'fragment NoteBody on Note { id body }',
      'src/Home.gql': 'query Home($id: ID!) { user(id: $id) { ...UserCard } note { ...NoteBody } }',
    });
    expect(compiled.diagnostics).toEqual([]);

    const userCard = await compiled.artifact('UserCard');
    expect(userCard).not.toContain("import refetchArtifact from './UserCard_Refetch_Query.js'");
    expect(userCard).toContain('loadRefetchArtifact');
    expect(userCard).toContain('"batchField": "nodes"');
    expect(userCard).toContain('"batchArg": "ids"');

    const entryFile = join(compiled.config.projectDir, 'entry.ts');
    await writeFile(
      entryFile,
      `import UserCard from './.flamme/artifacts/UserCard.js';\nexport { UserCard };\n`,
      'utf8',
    );
    const bundled = await build({
      root: compiled.config.projectDir,
      logLevel: 'silent',
      build: {
        write: false,
        lib: { entry: entryFile, formats: ['es'] },
        rollupOptions: { external: ['@flamme-graphql/runtime'] },
      },
    });
    const outputs = (Array.isArray(bundled) ? bundled : [bundled]).flatMap((item) =>
      'output' in item ? item.output : [],
    );
    const entryChunk = outputs.find((chunk) => chunk.type === 'chunk' && chunk.isEntry);
    const entryCode = entryChunk?.type === 'chunk' ? entryChunk.code : undefined;
    const dynamicImports = entryChunk?.type === 'chunk' ? entryChunk.dynamicImports : [];
    const lazyChunk = outputs.find(
      (chunk) =>
        chunk.type === 'chunk' && !chunk.isEntry && dynamicImports.includes(chunk.fileName),
    );
    expect(entryCode).toBeDefined();
    expect(entryCode).not.toContain('query UserCard_Refetch_Query');
    expect(lazyChunk?.type === 'chunk' ? lazyChunk.code : undefined).toContain(
      'query UserCard_Refetch_Query',
    );

    const companion = await compiled.artifact('UserCard_Refetch_Query');
    expect(companion).toContain('"name": "UserCard_Refetch_Query"');
    expect(companion).toContain('query UserCard_Refetch_Query($id: ID!)');
    expect(companion).toContain('node(id: $id)');
    expect(companion).toContain('... on User');
    expect(companion).toContain('...UserCard');

    const noteBody = await compiled.artifact('NoteBody');
    expect(noteBody).not.toContain('refetchArtifact');
  });

  it('strips @defer spreads and their unused variables from wire raw in defer: "client" mode and attaches companions', async () => {
    const compiled = await compile(
      {
        'src/UserBio.gql':
          'fragment UserBio($locale: String = "en") on User { bio(locale: $locale) }',
        'src/Profile.gql':
          'query Profile($id: ID!, $locale: String) { user(id: $id) { id name ...UserBio(locale: $locale) @defer(label: "bio") } }',
      },
      { defer: 'client' },
    );
    expect(compiled.diagnostics).toEqual([]);

    const profile = await compiled.artifact('Profile');
    expect(profile).toContain("import clientDeferred_0 from './UserBio_Refetch_Query.js'");
    expect(profile).toContain('"clientDeferredArtifacts": {');
    expect(profile).toContain('"UserBio": clientDeferred_0');
    expect(profile).toContain('"client": true');
    expect(profile).toContain('"stripVariables": ["locale"]');

    const rawStart = profile.indexOf('"raw": `');
    const rawEnd = profile.indexOf('`,', rawStart);
    const raw = profile.slice(rawStart, rawEnd);
    expect(raw).not.toContain('@defer');
    expect(raw).not.toContain('UserBio');
    expect(raw).not.toContain('$locale');
  });

  it('reports FLM1047 when defer: "client" defers a fragment on a non-Node type', async () => {
    const compiled = await compile(
      {
        'src/NoteBody.gql': 'fragment NoteBody on Note { id body }',
        'src/Home.gql': 'query Home { note { ...NoteBody @defer(label: "note") } }',
      },
      { defer: 'client' },
    );
    expect(compiled.diagnostics.map((d) => d.code)).toContain('FLM1047');
  });
});
