import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import SchemaBuilder from '@pothos/core';
import ErrorsPlugin from '@pothos/plugin-errors';
import RelayPlugin from '@pothos/plugin-relay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { defineConfig, generate, resolveConfig } from '@flamme-graphql/core';

import FlammePlugin, {
  extractFlammeConfig,
  printFlammeSchema,
  writeFlammeSchema,
} from '../src/index.js';

let workDir = '';

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'flamme-pothos-test-'));
});

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe('@flamme-graphql/pothos', () => {
  it('emits @key directives, extracts FlammeConfig metadata, and compiles cleanly with @flamme-graphql/core', async () => {
    const builder = new SchemaBuilder<{
      Scalars: {
        DateTime: { Input: Date; Output: Date };
      };
    }>({
      plugins: [FlammePlugin],
    });

    builder.scalarType('DateTime', {
      flamme: { type: 'Date' },
      serialize: (value) => value.toISOString(),
      parseValue: (value) => new Date(String(value)),
    });

    const Author = builder.objectRef<{ readonly slug: string; readonly name: string }>('Author');
    builder.objectType(Author, {
      flamme: {
        keys: ['slug'],
        resolveQuery: { field: 'author', arg: 'slug', key: 'slug' },
      },
      fields: (t) => ({
        slug: t.exposeString('slug'),
        name: t.exposeString('name'),
      }),
    });

    const Coordinates = builder.objectRef<{ readonly lat: number; readonly lng: number }>(
      'Coordinates',
    );
    builder.objectType(Coordinates, {
      flamme: { merge: true },
      fields: (t) => ({
        lat: t.exposeFloat('lat'),
        lng: t.exposeFloat('lng'),
      }),
    });

    const Membership = builder.objectRef<{
      readonly orgId: string;
      readonly userId: string;
      readonly role: string;
    }>('Membership');
    builder.objectType(Membership, {
      flamme: { keys: ['orgId', 'userId'] },
      fields: (t) => ({
        orgId: t.exposeID('orgId'),
        userId: t.exposeID('userId'),
        role: t.exposeString('role'),
      }),
    });

    builder.queryType({
      fields: (t) => ({
        author: t.field({
          type: Author,
          nullable: true,
          args: { slug: t.arg.string({ required: true }) },
          resolve: () => null,
        }),
        location: t.field({
          type: Coordinates,
          resolve: () => ({ lat: 0, lng: 0 }),
        }),
        membership: t.field({
          type: Membership,
          resolve: () => ({ orgId: 'o1', userId: 'u1', role: 'admin' }),
        }),
        now: t.field({
          type: 'DateTime',
          resolve: () => new Date(0),
        }),
      }),
    });

    const schema = builder.toSchema();
    const sdl = printFlammeSchema(schema);

    expect(sdl).toContain('directive @key(fields: [String!]!) on OBJECT | INTERFACE');
    expect(sdl).toContain('type Author @key(fields: ["slug"])');
    expect(sdl).toContain('type Membership @key(fields: ["orgId", "userId"])');
    expect(sdl).not.toContain('type Coordinates @key');

    const extracted = extractFlammeConfig(schema);
    expect(extracted.types['Author']).toEqual({
      keys: ['slug'],
      resolveQuery: { field: 'author', arg: 'slug', key: 'slug' },
    });
    expect(extracted.types['Coordinates']).toEqual({ merge: true });
    expect(extracted.types['Membership']).toEqual({ keys: ['orgId', 'userId'] });
    expect(extracted.scalars['DateTime']).toEqual({ type: 'Date' });

    const projectDir = join(workDir, 'basic-project');
    await mkdir(join(projectDir, 'src'), { recursive: true });
    const schemaFile = join(projectDir, 'schema.graphql');
    const firstWrite = await writeFlammeSchema(schema, schemaFile);
    expect(firstWrite.written).toBe(true);
    expect(firstWrite.changed).toBe(true);

    const beforeStat = await stat(schemaFile);
    const secondWrite = await writeFlammeSchema(schema, schemaFile);
    const afterStat = await stat(schemaFile);
    expect(secondWrite.written).toBe(false);
    expect(secondWrite.changed).toBe(false);
    expect(secondWrite.hash).toBe(firstWrite.hash);
    expect(afterStat.mtimeMs).toBe(beforeStat.mtimeMs);

    const checkClean = await writeFlammeSchema(schema, schemaFile, { check: true });
    expect(checkClean.changed).toBe(false);
    expect(checkClean.written).toBe(false);

    await writeFile(schemaFile, `${firstWrite.sdl}\n# drift\n`, 'utf8');
    const checkDrift = await writeFlammeSchema(schema, schemaFile, { check: true });
    expect(checkDrift.changed).toBe(true);
    expect(checkDrift.written).toBe(false);
    expect(await readFile(schemaFile, 'utf8')).toContain('# drift');

    const aborted = new AbortController();
    const pendingAbort = writeFlammeSchema(schema, schemaFile, { signal: aborted.signal });
    aborted.abort();
    const abortedWrite = await pendingAbort;
    expect(abortedWrite.written).toBe(false);
    expect(abortedWrite.changed).toBe(true);
    expect(await readFile(schemaFile, 'utf8')).toContain('# drift');

    const restored = await writeFlammeSchema(schema, schemaFile);
    expect(restored.written).toBe(true);
    expect(restored.changed).toBe(true);

    await writeFile(
      join(projectDir, 'src/AuthorCard.gql'),
      'fragment AuthorCard on Author @refetchable(queryName: "AuthorCardRefetch") { name }\n',
      'utf8',
    );
    await writeFile(
      join(projectDir, 'src/AuthorPage.gql'),
      'query AuthorPage($slug: String!) { author(slug: $slug) { ...AuthorCard } now }\n',
      'utf8',
    );

    const compiled = await generate(
      resolveConfig(
        defineConfig({
          projectDir,
          schemaPath: './schema.graphql',
          include: ['src/**/*.gql'],
          fragmentOwnership: 'off',
          ...extracted,
        }),
        projectDir,
      ),
      { memory: true },
    );
    const errors = compiled.diagnostics.filter((entry) => entry.severity === 'error');
    expect(errors).toEqual([]);
    const runtimeFile = compiled.files?.get('runtime/index.ts') ?? '';
    expect(runtimeFile).toContain('"Author": ["slug"]');
    expect(runtimeFile).toContain('"Membership": ["orgId", "userId"]');
    expect(compiled.artifacts.map((doc) => doc.name)).toContain('AuthorCardRefetch');
  });

  it('compiles end-to-end with @pothos/plugin-relay (ID cursors, custom idFieldName, nodesOnConnection) and @pothos/plugin-errors', async () => {
    class ValidationError extends Error {
      readonly field: string;
      constructor(field: string, message: string) {
        super(message);
        this.field = field;
      }
    }

    const builder = new SchemaBuilder({
      plugins: [FlammePlugin, RelayPlugin, ErrorsPlugin],
      relay: {
        cursorType: 'ID',
        idFieldName: 'globalId',
        nodesOnConnection: true,
      },
      errors: {
        defaultTypes: [Error],
      },
    });

    const ErrorInterface = builder.interfaceRef<Error>('Error').implement({
      fields: (t) => ({
        message: t.exposeString('message'),
      }),
    });

    builder.objectType(Error, {
      name: 'BaseError',
      interfaces: [ErrorInterface],
    });

    builder.objectType(ValidationError, {
      name: 'ValidationError',
      interfaces: [ErrorInterface],
      fields: (t) => ({
        field: t.exposeString('field'),
      }),
    });

    interface PostModel {
      readonly id: string;
      readonly title: string;
    }

    const Post = builder.node(builder.objectRef<PostModel>('Post'), {
      id: { resolve: (post) => post.id },
      loadOne: (id) => ({ id, title: `Post ${id}` }),
      fields: (t) => ({
        title: t.exposeString('title'),
      }),
    });

    interface UserModel {
      readonly id: string;
      readonly name: string;
    }

    const User = builder.node(builder.objectRef<UserModel>('User'), {
      id: { resolve: (user) => user.id },
      loadOne: (id) => ({ id, name: `User ${id}` }),
      fields: (t) => ({
        name: t.exposeString('name'),
        posts: t.connection({
          type: Post,
          resolve: () => ({
            edges: [],
            pageInfo: {
              hasNextPage: false,
              hasPreviousPage: false,
              startCursor: null,
              endCursor: null,
            },
          }),
        }),
      }),
    });

    builder.queryType({
      fields: (t) => ({
        viewer: t.field({
          type: User,
          nullable: true,
          resolve: () => ({ id: '1', name: 'Flamme' }),
        }),
      }),
    });

    builder.mutationType({
      fields: (t) => ({
        createPost: t.field({
          type: Post,
          errors: {
            types: [ValidationError],
          },
          args: {
            title: t.arg.string({ required: true }),
          },
          resolve: (_parent, args) => {
            if (args.title.trim().length === 0) {
              throw new ValidationError('title', 'Title is required');
            }
            return { id: '2', title: args.title };
          },
        }),
      }),
    });

    const schema = builder.toSchema();
    const projectDir = join(workDir, 'relay-errors-project');
    await mkdir(join(projectDir, 'src'), { recursive: true });
    await writeFlammeSchema(schema, join(projectDir, 'schema.graphql'));

    await writeFile(
      join(projectDir, 'src/UserPosts.gql'),
      `fragment UserPosts on User {
  posts(first: 10) @paginate(name: "User_Posts") {
    nodes {
      globalId
      title
    }
  }
}
`,
      'utf8',
    );
    await writeFile(
      join(projectDir, 'src/Viewer.gql'),
      `query Viewer {
  viewer {
    globalId
    name
    ...UserPosts
  }
}
`,
      'utf8',
    );
    await writeFile(
      join(projectDir, 'src/CreatePost.gql'),
      `mutation CreatePost($title: String!) {
  createPost(title: $title) {
    __typename
    ... on MutationCreatePostSuccess {
      data {
        globalId
        title
        ...User_Posts_insert @prepend
      }
    }
    ... on ValidationError {
      field
      message
    }
  }
}
`,
      'utf8',
    );

    const compiled = await generate(
      resolveConfig(
        defineConfig({
          projectDir,
          schemaPath: './schema.graphql',
          include: ['src/**/*.gql'],
          fragmentOwnership: 'off',
        }),
        projectDir,
      ),
      { memory: true },
    );
    const errors = compiled.diagnostics.filter((entry) => entry.severity === 'error');
    expect(errors).toEqual([]);
    const runtimeFile = compiled.files?.get('runtime/index.ts') ?? '';
    expect(runtimeFile).toContain('"User": ["globalId"]');
    expect(runtimeFile).toContain('"Post": ["globalId"]');

    const companion = compiled.artifacts.find((doc) => doc.name === 'UserPosts_Pagination_Query');
    expect(companion).toBeDefined();
    expect(companion?.raw).toContain('$after: ID');
    expect(companion?.raw).toContain('$before: ID');
    expect(companion?.raw).toContain('node(id: $id)');

    const mutation = compiled.artifacts.find((doc) => doc.name === 'CreatePost');
    expect(mutation).toBeDefined();
    expect(mutation?.raw).not.toContain('User_Posts_insert');
  });

  it('fails fast at schema build time on invalid Flamme type options', () => {
    const missingFieldBuilder = new SchemaBuilder({ plugins: [FlammePlugin] });
    const BadType = missingFieldBuilder.objectRef<{ readonly id: string }>('BadType');
    missingFieldBuilder.objectType(BadType, {
      flamme: { keys: ['doesNotExist'] },
      fields: (t) => ({ id: t.exposeID('id') }),
    });
    missingFieldBuilder.queryType({
      fields: (t) => ({ bad: t.field({ type: BadType, resolve: () => ({ id: '1' }) }) }),
    });
    expect(() => missingFieldBuilder.toSchema()).toThrow(/doesNotExist/);

    const conflictingBuilder = new SchemaBuilder({ plugins: [FlammePlugin] });
    const Conflict = conflictingBuilder.objectRef<{ readonly id: string }>('Conflict');
    conflictingBuilder.objectType(Conflict, {
      flamme: { keys: ['id'], merge: true },
      fields: (t) => ({ id: t.exposeID('id') }),
    });
    conflictingBuilder.queryType({
      fields: (t) => ({ c: t.field({ type: Conflict, resolve: () => ({ id: '1' }) }) }),
    });
    expect(() => conflictingBuilder.toSchema()).toThrow(/both flamme\.keys and flamme\.merge/);

    const badResolveQuery = new SchemaBuilder({ plugins: [FlammePlugin] });
    const MissingQuery = badResolveQuery.objectRef<{ readonly slug: string }>('MissingQuery');
    badResolveQuery.objectType(MissingQuery, {
      flamme: { keys: ['slug'], resolveQuery: 'noSuchQuery' },
      fields: (t) => ({ slug: t.exposeString('slug') }),
    });
    badResolveQuery.queryType({
      fields: (t) => ({ ok: t.boolean({ resolve: () => true }) }),
    });
    expect(() => badResolveQuery.toSchema()).toThrow(/noSuchQuery/);
  });
});
