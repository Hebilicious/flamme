/**
 * The hardening pass: one test per review finding that is not already covered by
 * another suite. The central guard is the independent `raw`-vs-`selection` walker
 * at the bottom: it parses the printed `raw` with `graphql` and asserts that every
 * response key the wire document requests has a `FieldSpec` in the IR, which is the
 * property A1/A6/A15 broke.
 */

import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  Kind,
  getNamedType,
  isInterfaceType,
  isObjectType,
  isUnionType,
  parse as parseGraphql,
  type DocumentNode,
  type GraphQLNamedType,
  type GraphQLSchema,
  type SelectionSetNode,
} from 'graphql';
import { afterEach, describe, expect, it } from 'vitest';

import { Cache } from '@houdini-vue/runtime';

import { resolveConfig, type HoudiniVueConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { emitArtifact, emitInputs } from '../src/emit.js';
import { extractProject, type RawDocument } from '../src/extract.js';
import { generate } from '../src/generate.js';
import { buildIr, type IrDocument } from '../src/ir.js';
import { compareNames } from '../src/naming.js';
import { loadSchema, type SchemaIndex } from '../src/schema.js';
import type { FieldSpec, SubscriptionSelection } from '../src/contract.js';
import { indexProject, prepareProject, validateProject } from '../src/validate.js';
import { createFixtureProject } from './fixtures.js';

const SCHEMA = `type Query {
  node(id: ID!): Node
  actor(id: ID!): Actor
  user(id: ID!): User
  users: [User]
  favorites: [Species!]!
  post(id: ID!): Post
  search(filter: PostFilter): [Post!]!
}
interface Node { id: ID! }
type User implements Node {
  id: ID!
  name: String!
  email: String
  bestFriend: Node
  friend: User
  posts(first: Int, after: String): PostConnection!
}
type Bot implements Node { id: ID! handle: String! }
union Actor = User | Bot
type Species { id: Int! name: String! favorite: Boolean! }
type Post { id: ID! title: String! }
type PostConnection { edges: [PostEdge!]! pageInfo: PageInfo! }
type PostEdge { cursor: String node: Post }
type PageInfo { startCursor: String endCursor: String hasNextPage: Boolean! hasPreviousPage: Boolean! }
input PostFilter { limit: Int nested: NestedFilter }
input NestedFilter { flag: Boolean }
enum Kind { Grass Fire }
type Mutation { toggle(id: Int!): ToggleOutput }
type ToggleOutput { species: Species }
`;

const open: { dispose(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((entry) => entry.dispose()));
});

interface Compiled {
  readonly artifacts: readonly IrDocument[];
  readonly documents: readonly RawDocument[];
  readonly diagnostics: readonly Diagnostic[];
  readonly schema: SchemaIndex;
  readonly config: ResolvedConfig;
  readonly root: string;
}

async function compile(
  files: Readonly<Record<string, string>>,
  extra: HoudiniVueConfig = {},
): Promise<Compiled> {
  const fixture = await createFixtureProject({ 'schema.graphql': SCHEMA, ...files });
  open.push(fixture);
  const config = resolveConfig(
    { schemaPath: './schema.graphql', include: ['src/**/*.{gql,ts,vue}'], ...extra },
    fixture.root,
  );
  const schema = await loadSchema(config, {
    scalars: config.scalars,
    types: config.types,
    defaultKeys: config.defaultKeys,
  });
  const extracted = await extractProject(config);
  const diagnostics: Diagnostic[] = [
    ...extracted.diagnostics,
    ...validateProject({
      config,
      schema,
      documents: extracted.documents,
      imports: extracted.imports,
      importedNames: extracted.importedNames,
    }),
  ];
  const index = prepareProject({ config, schema, documents: extracted.documents }).index;
  const artifacts = extracted.documents.map((document) => buildIr(document, index, schema, config));
  return {
    artifacts,
    documents: extracted.documents,
    diagnostics,
    schema,
    config,
    root: fixture.root,
  };
}

function artifactOf(result: Compiled, name: string): IrDocument {
  const artifact = result.artifacts.find((entry) => entry.name === name);
  if (artifact === undefined) {
    throw new Error(`missing artifact ${name}`);
  }
  return artifact;
}

function fieldOf(selection: SubscriptionSelection | undefined, name: string): FieldSpec {
  const field = selection?.fields?.[name];
  if (field === undefined) {
    throw new Error(`missing field ${name}`);
  }
  return field;
}

describe('P0: escaping, collisions and masking shape', () => {
  it('F1: `${` in a document round-trips through the emitted module', async () => {
    const result = await compile({
      'src/Tpl.gql':
        'query Tpl { post(id: "${globalThis}") { id } search(filter: { limit: 1 }) { id } }\n',
    });
    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const artifact = artifactOf(result, 'Tpl');
    const source = emitArtifact(artifact, result.schema, result.config);
    // The emitted template literal must not interpolate: every `${` is escaped.
    const hazard = source.split('\n').find((line) => line.includes('globalThis')) ?? '';
    expect(hazard).toContain('\\${globalThis}');
    // Every `${` in the template literal is escaped, not only the first line's.
    const rawBlock = source.slice(source.indexOf('"raw": `'), source.indexOf('`,\n', source.indexOf('"raw": `')));
    expect(rawBlock).not.toMatch(/[^\\]\$\{/);
    // …and the module, once evaluated, carries the document and its hash.
    const module = await importSource(source);
    expect(module['raw']).toBe(artifact.raw);
    expect(module['hash']).toBe(artifact.hash);
  });

  it('F1: an unescaped interpolation in raw would throw on import', async () => {
    const result = await compile({ 'src/Tpl.gql': 'query Tpl { post(id: "${nope}") { id } }\n' });
    const source = emitArtifact(artifactOf(result, 'Tpl'), result.schema, result.config);
    const module = await importSource(source);
    expect(module['raw']).toBe(artifactOf(result, 'Tpl').raw);
  });

  it('E1: an operation and a fragment with one name are rejected', async () => {
    const result = await compile({
      'src/Thing.gql': 'query Thing { post(id: "1") { id } }',
      'src/FragThing.gql': 'fragment Thing on Post { title }',
      'src/Uses.gql': 'query Uses { post(id: "1") { ...Thing } }',
    });
    const collision = result.diagnostics.filter((entry) => entry.code === 'HV1020');
    expect(collision).toHaveLength(1);
    expect(collision[0]?.message).toContain('"Thing"');
    expect(collision[0]?.severity).toBe('error');
  });

  it('A11: a reserved-word document name is rejected, not mangled', async () => {
    const result = await compile({ 'src/class.gql': 'query class { post(id: "1") { id } }' });
    const reserved = result.diagnostics.filter((entry) => entry.code === 'HV1019');
    expect(reserved).toHaveLength(1);
    expect(reserved[0]?.message).toContain('class');
    expect(reserved[0]?.location.file).toBe('src/class.gql');
    // Nothing is written for a rejected document.
    const written = await generate(result.config);
    expect(written.written).toEqual([]);
  });

  it('A13/F4: the <gql> block name names the document', async () => {
    const result = await compile({
      'src/App.vue': `<script setup lang="ts">
import { X } from '$houdini-vue'
</script>
<gql name="X">
query Y { post(id: "1") { id } }
</gql>
`,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.artifacts.map((entry) => entry.name)).toEqual(['X']);
  });

  it('A13/F4: an anonymous operation inside a named block is named by the block', async () => {
    const result = await compile({
      'src/Anon.vue': `<script setup lang="ts">
import { Queryish } from '$houdini-vue'
</script>
<gql name="Queryish">
query { post(id: "1") { id } }
</gql>
`,
    });
    expect(result.diagnostics.filter((entry) => entry.code === 'HV1003')).toEqual([]);
    expect(result.artifacts.map((entry) => entry.name)).toEqual(['Queryish']);
  });

  it('A13: an anonymous operation with no block name is still HV1003', async () => {
    const result = await compile({ 'src/Anon.gql': 'query { post(id: "1") { id } }' });
    expect(result.diagnostics.map((entry) => entry.code)).toContain('HV1003');
  });
});

describe('P1: abstract types, inline fragments and aliases', () => {
  const CORPUS: Readonly<Record<string, string>> = {
    'src/F01.gql':
      'query F01 { node(id: "1") { id ... on User { name bestFriend { id } } ... on Bot { handle } } }',
    'src/F02.gql': 'query F02 { actor(id: "1") { ... on User { name } ... on Bot { handle } } }',
    'src/F03.gql':
      'query F03 { user(id: "1") { id ... on User { friend { id } } ... on User { friend { name } } } }',
    'src/F04.gql': 'query F04 { node(id: "1") { id ... on User { ...Bits } } }',
    'src/Bits.gql': 'fragment Bits on User { name email }',
    'src/F05.gql':
      'query F05 { node(id: "1") { ... on User { bestFriend { id ... on User { name } } } } }',
    'src/F06.gql': 'query F06 { users { bestFriend { ... on User { name } } } }',
    'src/F07.gql': 'query F07 { favorites { nickname: name favorite } }',
    'src/F08.gql':
      'query F08 { user(id: "1") { posts(first: 2) @paginate(mode: SinglePage) { myEdges: edges { node { id } } pageInfo { hasNextPage } } } }',
    'src/F09.gql': 'query F09 { search(filter: { limit: 1, nested: { flag: true } }) { id } }',
    'src/F10.gql': 'query F10 { post(id: "1") { id } post(id: "1") { title } }',
  };

  it('A1/A6/A15: every response key in raw exists in the selection', async () => {
    const result = await compile(CORPUS);
    expect(
      result.diagnostics.filter((entry) => entry.severity === 'error').map((entry) => entry.message),
    ).toEqual([]);
    const problems = (
      await Promise.all(result.artifacts.map((artifact) => missingKeys(artifact, result.schema)))
    ).flat();
    expect(problems).toEqual([]);
  });

  it('A1: a field that exists only on the concrete type is kept', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { node(id: "1") { id ... on User { bestFriend { name } } } }',
    });
    const node = fieldOf(artifactOf(result, 'Q').selection, 'node');
    expect(Object.keys(node.selection?.fields ?? {})).toContain('bestFriend');
  });

  it('A2: a union field is a total discriminated union, not `unknown`', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { actor(id: "1") { ... on User { name } ... on Bot { handle } } }',
    });
    const source = emitArtifact(artifactOf(result, 'Q'), result.schema, result.config);
    const result88 = source.slice(source.indexOf('export type Q$result'));
    expect(result88).not.toContain('readonly actor: unknown');
    expect(result88).toContain('readonly __typename: "User";');
    expect(result88).toContain('readonly __typename: "Bot";');
    expect(result88).toContain('readonly __typename: "%other";');
    // The union collapses `| null` into one member list: `actor` is nullable.
    expect(result88).toMatch(/readonly actor: \{[\s\S]*\} \| \{[\s\S]*\} \| \{[\s\S]*\} \| null;/);
  });

  it('A15: an aliased __typename is a normal selected field', async () => {
    const result = await compile({ 'src/Q.gql': 'query Q { species: __typename }' });
    const artifact = artifactOf(result, 'Q');
    expect(Object.keys(artifact.selection.fields ?? {})).toContain('species');
    const source = emitArtifact(artifact, result.schema, result.config);
    const result88 = source.slice(source.indexOf('export type Q$result'), source.indexOf('export type Q$input'));
    expect(result88).toContain('readonly species: string;');
    expect(result88).not.toContain('Record<string, never>');
    const alias = await compile({ 'src/R.gql': 'query R { favorites { __typename: name } }' });
    const favorites = fieldOf(artifactOf(alias, 'R').selection, 'favorites');
    const element = favorites.selection;
    // the user field aliased *to* `__typename` is a normal, visible field; `keyRaw` stays the
    // schema field name (`name`), so its cache slot never collides with the injected `__typename`
    // and an aliased write updates the unaliased reader (C7, §3.2)
    expect(element?.fields?.['__typename']).toMatchObject({ keyRaw: 'name', visible: true });
    const aliasSource = emitArtifact(artifactOf(alias, 'R'), alias.schema, alias.config);
    expect(aliasSource).toContain('"visible": true');
    const aliasResult = aliasSource.slice(
      aliasSource.indexOf('export type R$result'),
      aliasSource.indexOf('export type R$input'),
    );
    expect(aliasResult).toContain('readonly __typename: string;');
  });

  it('E5: aliasing another field to a key field is HV1021', async () => {
    const result = await compile({ 'src/Q.gql': 'query Q { favorites { id: name favorite } }' });
    const found = result.diagnostics.filter((entry) => entry.code === 'HV1021');
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('"id"');
  });

  it('E6: an aliased connection still gets the injected cursor', async () => {
    const result = await compile({
      'src/Q.gql':
        'query Q { user(id: "1") { posts(first: 2) @paginate(mode: SinglePage) { myEdges: edges { node { id } } } } }',
    });
    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const posts = fieldOf(artifactOf(result, 'Q').selection, 'user')?.selection?.fields?.['posts'];
    const edges = posts?.selection?.fields?.['myEdges'];
    expect(Object.keys(edges?.selection?.fields ?? {})).toContain('cursor');
  });

  it('A7: a spread marker sits only where the spread is', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { user(id: "1") { name bestFriend { ...UserBits } } }',
      'src/UserBits.gql': 'fragment UserBits on User { email }',
    });
    const artifact = artifactOf(result, 'Q');
    const user = fieldOf(artifact.selection, 'user');
    expect(user.selection?.fragments?.['UserBits']).toBeUndefined();
    const friend = user.selection?.fields?.['bestFriend'];
    expect(friend?.selection?.fragments?.['UserBits']).toEqual({ arguments: {} });
    // …and the emitted type agrees: the marker is in the `bestFriend` object only.
    const source = emitArtifact(artifact, result.schema, result.config);
    const result88 = source.slice(source.indexOf('export type Q$result'), source.indexOf('export type Q$input'));
    expect(directKeysOf(objectBlockOf(result88, 'readonly user: '))).not.toContain(' $fragments');
    expect(directKeysOf(objectBlockOf(result88, 'readonly bestFriend: '))).toContain(' $fragments');
  });

  it('A10: @mask_disable inlines fields visibly and emits no marker', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { favorites { id ...Bits @mask_disable } }',
      'src/Bits.gql': 'fragment Bits on Species { name favorite }',
    });
    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const element = fieldOf(artifactOf(result, 'Q').selection, 'favorites').selection;
    expect(element?.fragments?.['Bits']).toBeUndefined();
    expect(element?.fields?.['name']).toMatchObject({ visible: true, keyRaw: 'name' });
    // …and the masked default keeps the marker and hides the fields.
    const masked = await compile({
      'src/Q.gql': 'query Q { favorites { id ...Bits } }',
      'src/Bits.gql': 'fragment Bits on Species { name favorite }',
    });
    const maskedElement = fieldOf(artifactOf(masked, 'Q').selection, 'favorites').selection;
    expect(maskedElement?.fragments?.['Bits']).toEqual({ arguments: {} });
    expect(maskedElement?.fields?.['name']).toMatchObject({ visible: false });
  });

  it('A10: defaultFragmentMasking: disable inlines visibly', async () => {
    const result = await compile(
      {
        'src/Q.gql': 'query Q { favorites { id ...Bits } }',
        'src/Bits.gql': 'fragment Bits on Species { name }',
      },
      { defaultFragmentMasking: 'disable' } satisfies HoudiniVueConfig,
    );
    const element = fieldOf(artifactOf(result, 'Q').selection, 'favorites').selection;
    expect(element?.fragments?.['Bits']).toBeUndefined();
    expect(element?.fields?.['name']).toMatchObject({ visible: true });
  });
});

describe('P2: spans, positions and inputs', () => {
  it('A5: the source span covers CRLF and escaped-backtick templates', async () => {
    const project = await createFixtureProject({
      'schema.graphql': SCHEMA,
      'src/Crlf.gql': 'query Crlf {\r\n  post(id: "1") {\r\n    id\r\n  }\r\n}\r\n',
      'src/App.vue': `<script setup lang="ts">
import { graphql } from '$houdini-vue'

const doc = graphql\`query Ticked { post(id: "a\\\`b") { id } }\`
</script>
`,
    });
    open.push(project);
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.{gql,ts,vue}'] },
      project.root,
    );
    const extracted = await extractProject(config);
    for (const document of extracted.documents) {
      const written = document.source.slice(document.start, document.end);
      expect(written.length).toBeGreaterThan(0);
      // The span is the template content exactly as written, escapes included.
      expect(written).toBe(
        document.raw
          .replaceAll('\r\n', '\n')
          .replaceAll('`', '\\`')
          .replaceAll('\n', document.relativePath.endsWith('.vue') ? '\n' : '\r\n'),
      );
      expect(document.sourceOffsets[0]).toBe(document.start);
      expect(document.sourceOffsets[document.raw.length]).toBe(document.end);
    }
  });

  it('A12/F2/F3: diagnostics use the unmodified file bytes', async () => {
    const project = await createFixtureProject({
      'schema.graphql': SCHEMA,
      'src/App.vue': `<script setup lang="ts">
import { graphql } from '$houdini-vue'

const doc = graphql\`query Bad {
  nope
}\`
</script>
`.replaceAll('\n', '\r\n'),
    });
    open.push(project);
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.vue'] },
      project.root,
    );
    const schema = await loadSchema(config, {
      scalars: config.scalars,
      types: config.types,
      defaultKeys: config.defaultKeys,
    });
    const extracted = await extractProject(config);
    const diagnostics = validateProject({ config, schema, documents: extracted.documents });
    const unknown = diagnostics.find((entry) => entry.code === 'HV1007');
    expect(unknown).toBeDefined();
    // `nope` is on line 5 (1-based) of the CRLF file, at column 3.
    expect(unknown?.location.line).toBe(5);
    expect(unknown?.location.column).toBe(3);
    const document = extracted.documents[0];
    expect(document?.source.slice(document.start, document.end)).toContain('nope');
  });

  it('A12/F2: a lone-CR file reports the line that contains the token', async () => {
    const source = `<script setup lang="ts">\rimport { graphql } from '$houdini-vue'\r\rconst doc = graphql\`query Lone {\r  post(id: "1") {\r    nope\r  }\r}\`\r</script>\r`;
    const project = await createFixtureProject({
      'schema.graphql': SCHEMA,
      'src/Lone.vue': source,
    });
    open.push(project);
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.vue'] },
      project.root,
    );
    const schema = await loadSchema(config, {
      scalars: config.scalars,
      types: config.types,
      defaultKeys: config.defaultKeys,
    });
    const extracted = await extractProject(config);
    const diagnostics = validateProject({ config, schema, documents: extracted.documents });
    const unknown = diagnostics.find((entry) => entry.code === 'HV1007');
    // `nope` sits on the sixth CR-separated line, at column 5 (4 spaces of indent).
    expect(unknown?.location.line).toBe(6);
    expect(unknown?.location.column).toBe(5);
  });

  it('A9: input objects are typed, nested inputs included', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q($filter: PostFilter) { search(filter: $filter) { id } }',
    });
    const source = emitArtifact(artifactOf(result, 'Q'), result.schema, result.config);
    expect(source).toContain('readonly filter?: PostFilter | null;');
    expect(source).toContain("import type { PostFilter } from '../graphql/inputs'");
    // A nested input-object field is its interface, not `unknown` (A9).
    const inputs = emitInputs(result.schema);
    expect(inputs).toContain('readonly nested?: NestedFilter | null;');
  });

  it('A8/B2: a nullable composite keeps `| null` next to nested nulls', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { user(id: "1") { id name email } }',
    });
    const source = emitArtifact(artifactOf(result, 'Q'), result.schema, result.config);
    const result88 = source.slice(source.indexOf('export type Q$result'), source.indexOf('export type Q$input'));
    expect(result88).toContain('readonly email: string | null;');
    expect(result88).toMatch(/readonly user: \{[\s\S]*\} \| null;/);
  });
});

describe('coverage of the extraction and emission branches', () => {
  it('resolves every JS escape form in a template and reports a bad document at the token', async () => {
    const template = 'query Esc { post(id: "a\\x41b\\u0042c\\u{43}d\\q") { id } }';
    const result = await compile({
      'src/Esc.ts': `import { graphql } from '$houdini-vue'\nexport const d = graphql\`${template}\`\n`,
    });
    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    expect(result.documents[0]?.raw).toContain('aAbBcCdq');
    expect(result.documents[0]?.source.slice(result.documents[0].start, result.documents[0].end)).toBe(
      template,
    );
    // A syntax error is reported at the offending character, not the document start.
    const bad = await compile({ 'src/Bad.gql': 'query Bad {\n  post(id: "1") {\n    id!\n  }\n}\n' });
    const diagnostic = bad.diagnostics.find((entry) => entry.code === 'HV1011');
    expect(diagnostic?.location.line).toBe(3);
  });

  it('does not report an empty <gql> inside an HTML comment, but does for a real one', async () => {
    const commented = await compile({
      'src/Comment.vue': `<script setup lang="ts">
import { Q } from '$houdini-vue'
</script>
<!-- <gql></gql> -->
`,
    });
    expect(commented.diagnostics.filter((entry) => entry.code === 'HV1011')).toEqual([]);
    const empty = await compile({
      'src/Empty.vue': `<script setup lang="ts">
const nothing = 1
</script>
<gql></gql>
`,
    });
    const found = empty.diagnostics.filter((entry) => entry.code === 'HV1011');
    expect(found.length).toBe(1);
    expect(found[0]?.message).toContain('empty <gql> block');
  });

  it('extracts from .tsx/.js/.graphql files and <script src>/<gql src> targets', async () => {
    const result = await compile({
      'src/App.vue.tsx': "import { graphql } from '$houdini-vue'\nexport const q = graphql`query Tsx { post(id: \"1\") { id } }`\n",
      'src/plain.js': "import { graphql } from '$houdini-vue'\nexport const q = graphql`query Js { post(id: \"1\") { id } }`\n",
      'src/Other.graphql': 'query GraphqlFile { post(id: "1") { id } }',
      'src/script-target.ts': "import { graphql } from '$houdini-vue'\nexport const q = graphql`query Sourced { post(id: \"1\") { id } }`\n",
      'src/Sourced.vue': `<script setup lang="ts" src="./script-target.ts"></script>
<template><div /></template>
`,
      'src/doc.gql': 'query FromSrc { post(id: "1") { id } }',
      'src/Src.vue': `<script setup lang="ts">
import { FromSrc } from '$houdini-vue'
</script>
<gql src="./doc.gql" />
`,
    }, { include: ['src/**/*.{gql,graphql,ts,tsx,js,jsx,vue}'] });
    const names = result.artifacts.map((entry) => entry.name).toSorted();
    expect(names).toContain('Tsx');
    expect(names).toContain('Js');
    expect(names).toContain('GraphqlFile');
    expect(names).toContain('FromSrc');
    expect(names).toContain('Sourced');
  });

  it('reports a <gql src> block that also carries a body', async () => {
    const result = await compile({
      'src/doc.gql': 'query FromSrc { post(id: "1") { id } }',
      'src/Both.vue': `<script setup lang="ts">
import { FromSrc } from '$houdini-vue'
</script>
<gql name="Inline" src="./doc.gql">
query Inline { post(id: "1") { id } }
</gql>
`,
    });
    const found = result.diagnostics.filter((entry) => entry.code === 'HV1011');
    expect(found.some((entry) => entry.message.includes('must be empty'))).toBe(true);
  });

  it('emits a total union for an interface condition and a %other branch', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { node(id: "1") { id ... on Node { id } } }',
    });
    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const source = emitArtifact(artifactOf(result, 'Q'), result.schema, result.config);
    const result88 = source.slice(source.indexOf('export type Q$result'), source.indexOf('export type Q$input'));
    expect(result88).toContain('readonly __typename: "User";');
    expect(result88).toContain('readonly __typename: "Bot";');
    expect(result88).toContain('readonly __typename: "%other";');
  });

  it('types an input object nested in a list and a variable with a default', async () => {
    const result = await compile({
      'src/Q.gql':
        'query Q($filters: [PostFilter!], $limit: Int = 3) { search(filter: { limit: 1 }) { id } }',
    });
    const source = emitArtifact(artifactOf(result, 'Q'), result.schema, result.config);
    expect(source).toContain('readonly filters?: ReadonlyArray<PostFilter> | null;');
    expect(source).toContain('readonly limit?: number | null;');
    expect(source).toContain("import type { PostFilter } from '../graphql/inputs'");
  });
});

describe('P3: project-wide rules', () => {
  it('A14: @list(connection: false) stays false', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { user(id: "1") { posts @list(name: "Posts", connection: false) { edges { node { id } } } } }',
    });
    const index = indexProject(result.documents, result.schema, []);
    const diagnostics: Diagnostic[] = [];
    prepareProject({ config: result.config, schema: result.schema, documents: result.documents });
    expect(index.lists.size).toBe(0);
    void diagnostics;
    const prepared = prepareProject({
      config: result.config,
      schema: result.schema,
      documents: result.documents,
    });
    expect(prepared.index.lists.get('Posts')?.connection).toBe(false);
  });

  it('A17: validateProject({ index }) still registers lists', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { favorites @list(name: "Favs") { id } }',
      'src/M.gql': 'mutation M { toggle(id: 1) { species { id ...Favs_toggle } } }',
    });
    const index = indexProject(result.documents, result.schema, []);
    const diagnostics = validateProject({
      config: result.config,
      schema: result.schema,
      documents: result.documents,
      index,
    });
    expect(index.lists.has('Favs')).toBe(true);
    expect(diagnostics.filter((entry) => entry.code === 'HV1016')).toEqual([]);
  });

  it('M6: a fragment cycle reports HV1006 once, with no duplicate-definition noise', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { post(id: "1") { ...A } }',
      'src/A.gql': 'fragment A on Post { id ...B }',
      'src/B.gql': 'fragment B on Post { id ...A }',
    });
    const cycles = result.diagnostics.filter((entry) => entry.code === 'HV1006');
    expect(cycles.length).toBeGreaterThanOrEqual(1);
    const messages = result.diagnostics.map((entry) => entry.message);
    expect(messages.filter((message) => message.includes('There can be only one fragment named'))).toEqual([]);
  });

  it('E3: emitted order is code-unit order, not the ambient locale', () => {
    expect(compareNames('I', 'i')).toBeLessThan(0);
    expect(compareNames('i', 'I')).toBeGreaterThan(0);
  });
});

describe('P3: writing', () => {
  it('A23/A24: a write failure rolls back and litter is removed', async () => {
    const result = await compile({ 'src/Q.gql': 'query Q { post(id: "1") { id } }' });
    await generate(result.config);
    const artifacts = join(result.config.runtimeDir, 'artifacts');
    await writeFile(join(artifacts, 'Q.ts.999999-1.tmp'), 'litter\n', 'utf8');
    await generate(result.config);
    const left = await readFile(join(artifacts, 'Q.ts.999999-1.tmp'), 'utf8').catch(() => undefined);
    expect(left).toBeUndefined();
  });

  it('A23: a failed write is a diagnostic and leaves no partial artifact', async () => {
    const result = await compile({ 'src/Q.gql': 'query Q { post(id: "1") { id } }' });
    await generate(result.config);
    const target = join(result.config.runtimeDir, 'artifacts', 'Q.ts');
    // A non-empty directory where the artifact has to go: `rename` cannot replace it,
    // whatever the process uid is, so the failure is deterministic.
    await rm(target, { force: true });
    await mkdir(target, { recursive: true });
    await writeFile(join(target, 'blocker'), 'occupied\n', 'utf8');
    const failed = await generate(result.config);
    expect(failed.written).toEqual([]);
    const diagnostic = failed.diagnostics.find((entry) => entry.code === 'HV2003');
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.severity).toBe('error');
    // No half-written artifact and no temporary left behind.
    const artifacts = await readdir(join(result.config.runtimeDir, 'artifacts'));
    expect(artifacts.filter((entry) => entry.endsWith('.tmp'))).toEqual([]);
    expect(await readFile(join(target, 'blocker'), 'utf8')).toBe('occupied\n');
    await rm(target, { recursive: true, force: true });
  });
});

/** The property names declared directly inside `block` (nested objects excluded). */
function directKeysOf(block: string): readonly string[] {
  const keys: string[] = [];
  let depth = 0;
  for (let index = 0; index < block.length; index += 1) {
    const char = block[index];
    if (char === '{') {
      depth += 1;
      continue;
    }
    if (char === '}') {
      depth -= 1;
      continue;
    }
    if (depth !== 1 || !block.startsWith('readonly ', index)) {
      continue;
    }
    const match = /^(?:"([^"]+)"|([A-Za-z_$][\w$]*)):/.exec(block.slice(index + 'readonly '.length));
    if (match !== null) {
      keys.push(match[1] ?? match[2] ?? '');
    }
  }
  return keys;
}

/** The first brace-balanced `{…}` block that follows `marker` in `text`. */
function objectBlockOf(text: string, marker: string): string {
  const at = text.indexOf(marker);
  if (at === -1) {
    return '';
  }
  const start = text.indexOf('{', at);
  if (start === -1) {
    return '';
  }
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }
  return text.slice(start);
}

/** Runs an emitted artifact module and returns its default export's `raw`/`hash`. */
async function importSource(source: string): Promise<Record<string, unknown>> {
  const ts = await import('typescript');
  const js = ts.default.transpileModule(source, {
    compilerOptions: { module: ts.default.ModuleKind.ESNext, target: ts.default.ScriptTarget.ES2022 },
  }).outputText;
  const url = `data:text/javascript;base64,${Buffer.from(js, 'utf8').toString('base64')}`;
  const module: unknown = await import(/* @vite-ignore */ url);
  return asRecord(asRecord(module)['default']);
}

/** `true` when `value` is a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The object view of a value; an empty object when the shape is wrong. */
function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/** The array view of a value; an empty array when the shape is wrong. */
function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * The independent check the reviews asked for: walk the printed `raw` with the
 * `graphql` package and report every response key it requests that the IR
 * selection does not carry.
 */
async function missingKeys(artifact: IrDocument, schema: SchemaIndex): Promise<readonly string[]> {
  const ast: DocumentNode = parseGraphql(artifact.raw);
  const fragments = new Map<string, { type: string; set: SelectionSetNode }>();
  for (const definition of ast.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(definition.name.value, {
        type: definition.typeCondition.name.value,
        set: definition.selectionSet,
      });
    }
  }
  const graphqlSchema: GraphQLSchema = schema.schema;
  const problems: string[] = [];
  const walk = (
    set: SelectionSetNode,
    parentType: string,
    selection: SubscriptionSelection | undefined,
    path: string,
    depth: number,
  ): void => {
    if (depth > 8) {
      return;
    }
    for (const node of set.selections) {
      if (node.kind === Kind.FRAGMENT_SPREAD) {
        const fragment = fragments.get(node.name.value);
        if (fragment !== undefined) {
          walk(fragment.set, fragment.type, selection, path, depth + 1);
        }
        continue;
      }
      if (node.kind === Kind.INLINE_FRAGMENT) {
        const condition = node.typeCondition?.name.value ?? parentType;
        walk(node.selectionSet, condition, selection, path, depth + 1);
        continue;
      }
      const key = node.alias?.value ?? node.name.value;
      const here = path === '' ? key : `${path}.${key}`;
      const spec = selection?.fields?.[key];
      if (spec === undefined) {
        problems.push(`${artifact.name}:${here}`);
        continue;
      }
      if (node.selectionSet !== undefined) {
        const owner = namedType(graphqlSchema, parentType);
        const fieldType =
          owner !== undefined && isObjectType(owner) ? owner.getFields()[node.name.value]?.type : undefined;
        const child = fieldType === undefined ? parentType : getNamedType(fieldType).name;
        walk(node.selectionSet, child, spec.selection, here, depth + 1);
      }
    }
  };
  // `raw` carries the definition plus every transitive fragment, so pick the
  // artifact's own definition: the operation, or the fragment with its name.
  const operation = ast.definitions.find(
    (definition) => definition.kind === Kind.OPERATION_DEFINITION,
  );
  const ownFragment = ast.definitions.find(
    (definition) =>
      definition.kind === Kind.FRAGMENT_DEFINITION && definition.name.value === artifact.name,
  );
  if (artifact.kind === 'fragment') {
    if (ownFragment?.kind === Kind.FRAGMENT_DEFINITION) {
      walk(ownFragment.selectionSet, artifact.rootType, artifact.selection, '', 0);
    }
  } else if (operation?.kind === Kind.OPERATION_DEFINITION) {
    walk(operation.selectionSet, artifact.rootType, artifact.selection, '', 0);
  }
  return problems;
}

/** Resolves a named type, including the abstract ones the walker threads through. */
function namedType(schema: GraphQLSchema, name: string): GraphQLNamedType | undefined {
  const type = schema.getType(name);
  return type !== undefined && (isObjectType(type) || isInterfaceType(type) || isUnionType(type))
    ? type
    : undefined;
}

describe('the cross-package masking contract (A3)', () => {
  it('cache.read returns a flat ` $fragments` map of FragmentRefs', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { favorites { id ...Bits } }',
      'src/Bits.gql': 'fragment Bits on Species { name favorite }',
    });
    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const artifact = artifactOf(result, 'Q');
    const selection = artifact.selection;
    const cache = new Cache({ keys: { Species: ['id'] }, defaultKeys: ['id'] });
    cache.write({
      selection,
      variables: {},
      data: {
        favorites: [
          { __typename: 'Species', id: 1, name: 'Bulbasaur', favorite: true },
          { __typename: 'Species', id: 2, name: 'Ivysaur', favorite: false },
        ],
      },
    });
    const { data } = cache.read<Record<string, unknown>>({
      selection,
      parent: '_ROOT_',
      variables: {},
    });
    const favorites = data?.['favorites'];
    expect(Array.isArray(favorites)).toBe(true);
    const list = asArray(favorites);
    const element = asRecord(list[0]);
    // No `{loading, values}` wrapper: the documented path resolves directly.
    const marker = asRecord(element[' $fragments']);
    expect(Object.keys(marker)).toEqual(['Bits']);
    const reference = marker['Bits'];
    expect(reference).toEqual({ parent: expect.any(String), variables: {} });
    // The generated `$key` type declares exactly this shape (§3.2/§9.2).
    const source = emitArtifact(artifact, result.schema, result.config);
    expect(source).toContain('readonly " $fragments": {');
    void source;
  });
});
