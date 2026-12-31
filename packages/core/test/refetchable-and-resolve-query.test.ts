import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig, type TypeConfig } from '../src/config.js';
import { generate } from '../src/generate.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');

async function typecheckFixture(projectRoot: string): Promise<void> {
  await mkdir(join(projectRoot, 'node_modules/@flamme-graphql'), { recursive: true });
  await symlink(
    join(REPO_ROOT, 'packages/runtime'),
    join(projectRoot, 'node_modules/@flamme-graphql/runtime'),
  );
  await symlink(join(REPO_ROOT, 'node_modules/vue'), join(projectRoot, 'node_modules/vue'));
  await writeFile(
    join(projectRoot, 'tsconfig.json'),
    JSON.stringify({ extends: './.flamme/tsconfig.json' }, null, 2),
    'utf8',
  );
  const { stdout, stderr } = await execFileAsync(
    process.execPath,
    [TSC, '--noEmit', '-p', join(projectRoot, 'tsconfig.json')],
    { cwd: REPO_ROOT, maxBuffer: 16 * 1024 * 1024 },
  );
  expect(`${stdout}${stderr}`).toBe('');
}

const NODE_SCHEMA = `
interface Node {
  id: ID!
}

enum PostFilter {
  ALL
  ARCHIVED
}

type Query {
  node(id: ID!): Node
  user(id: ID!): User
  plainNote: PlainNote
}

type User implements Node {
  id: ID!
  name: String!
  posts(filter: PostFilter = ALL, limit: Int = 10): [Post!]!
  tag(id: ID!): String
}

type Post {
  id: ID!
  title: String!
}

type PlainNote {
  id: ID!
  code: String!
  body: String!
}
`;

const NON_NODE_SCHEMA = `
type Query {
  product(handle: String!): Product
  products(handles: [String!]!): [Product!]!
  account(id: ID!): Account
}

type Product {
  slug: String!
  title: String!
  reviews(first: Int, after: String, sort: String = "RECENT"): ReviewConnection!
}

type ReviewConnection {
  edges: [ReviewEdge!]!
  pageInfo: PageInfo!
}

type ReviewEdge {
  cursor: String
  node: Review
}

type Review {
  id: ID!
  body: String!
}

type PageInfo {
  hasNextPage: Boolean!
  hasPreviousPage: Boolean!
  startCursor: String
  endCursor: String
}

type Account {
  id: ID!
  email: String!
}
`;

const open: FixtureProject[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((project) => project.dispose()));
});

async function compileProject(
  schema: string,
  files: Readonly<Record<string, string>>,
  types?: Readonly<Record<string, TypeConfig>>,
) {
  const project = await createFixtureProject({ 'server/schema.graphql': schema, ...files });
  open.push(project);
  const config = resolveConfig(
    {
      schemaPath: './server/schema.graphql',
      include: ['src/**/*.gql'],
      ...(types === undefined ? {} : { types }),
    },
    project.root,
  );
  const result = await generate(config);
  const readArtifact = (rel: string): Promise<string> =>
    readFile(join(project.root, '.flamme', rel), 'utf8');
  const hasArtifact = (rel: string): boolean => existsSync(join(project.root, '.flamme', rel));
  return { project, result, readArtifact, hasArtifact };
}

describe('@refetchable(queryName:) and per-type resolveQuery (FLM-69)', () => {
  it('generates a typed @refetchable companion query, emits fragment $input, and passes tsc', async () => {
    const { project, result, readArtifact, hasArtifact } = await compileProject(NODE_SCHEMA, {
      'src/UserPosts.gql': `
        fragment UserPosts($filter: PostFilter = ALL, $limit: Int = 10) on User @refetchable(queryName: "UserPostsRefetchQuery") {
          id
          posts(filter: $filter, limit: $limit) {
            id
            title
          }
        }
      `,
      'src/UserPage.gql': `
        query UserPage($id: ID!) {
          user(id: $id) {
            id
            ...UserPosts
          }
        }
      `,
    });

    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(hasArtifact('artifacts/UserPostsRefetchQuery.ts')).toBe(true);
    expect(hasArtifact('artifacts/UserPosts_Refetch_Query.ts')).toBe(false);

    const companion = await readArtifact('artifacts/UserPostsRefetchQuery.ts');
    expect(companion).toContain(
      'query UserPostsRefetchQuery($id: ID!, $filter: PostFilter = ALL, $limit: Int = 10)',
    );
    expect(companion).toContain('node(id: $id)');
    expect(companion).toContain('... on User');

    const fragment = await readArtifact('artifacts/UserPosts.ts');
    expect(fragment).toContain("import refetchArtifact from './UserPostsRefetchQuery.js'");
    expect(fragment).toContain('export type UserPosts$input =');
    expect(fragment).toContain(
      "export type UserPosts = Artifact<'fragment', UserPosts$data, UserPosts$input, UserPosts$key>",
    );
    expect(fragment).not.toContain('@refetchable');

    await typecheckFixture(project.root);
  });

  it('supports per-type resolveQuery (object and string shorthand) for @paginate and @refetchable without Node', async () => {
    const { project, result, readArtifact, hasArtifact } = await compileProject(
      NON_NODE_SCHEMA,
      {
        'src/ProductReviews.gql': `
          fragment ProductReviews($sort: String = "RECENT") on Product @refetchable(queryName: "ProductReviewsRefetchQuery") {
            slug
            title
            reviews(first: 2, sort: $sort) @paginate(mode: Infinite) {
              edges {
                node {
                  id
                  body
                }
              }
              pageInfo {
                hasNextPage
                endCursor
              }
            }
          }
        `,
        'src/AccountCard.gql': `
          fragment AccountCard on Account @refetchable(queryName: "AccountCardRefetch") {
            id
            email
          }
        `,
        'src/ShopPage.gql': `
          query ShopPage($handle: String!, $id: ID!) {
            product(handle: $handle) {
              slug
              ...ProductReviews
            }
            account(id: $id) {
              id
              ...AccountCard
            }
          }
        `,
      },
      {
        Product: {
          keys: ['slug'],
          resolveQuery: { field: 'product', arg: 'handle', key: 'slug' },
        },
        Account: {
          resolveQuery: 'account',
        },
      },
    );

    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);

    expect(hasArtifact('artifacts/ProductReviews_Pagination_Query.ts')).toBe(true);
    const paginationCompanion = await readArtifact('artifacts/ProductReviews_Pagination_Query.ts');
    expect(paginationCompanion).toContain(
      'query ProductReviews_Pagination_Query($handle: String!, $sort: String = \\"RECENT\\"',
    );
    expect(paginationCompanion).toContain('product(handle: $handle)');
    expect(paginationCompanion).not.toContain('... on Product');
    expect(paginationCompanion).toContain('"field": "product"');
    expect(paginationCompanion).toContain('"argName": "handle"');
    expect(paginationCompanion).toContain('"keyField": "slug"');

    const refetchCompanion = await readArtifact('artifacts/ProductReviewsRefetchQuery.ts');
    expect(refetchCompanion).toContain(
      'query ProductReviewsRefetchQuery($handle: String!, $sort: String = \\"RECENT\\")',
    );
    expect(refetchCompanion).toContain('product(handle: $handle)');

    const accountCompanion = await readArtifact('artifacts/AccountCardRefetch.ts');
    expect(accountCompanion).toContain('query AccountCardRefetch($id: ID!)');
    expect(accountCompanion).toContain('account(id: $id)');

    await typecheckFixture(project.root);
  });

  it('reports FLM1047, FLM1059, FLM1004, and FLM1008 for invalid @refetchable or resolveQuery usage', async () => {
    const unresolvable = await compileProject(NODE_SCHEMA, {
      'src/PlainNoteCard.gql': `
        fragment PlainNoteCard on PlainNote @refetchable(queryName: "PlainNoteRefetch") {
          id
          code
          body
        }
      `,
      'src/NotePage.gql': `
        query NotePage {
          plainNote {
            id
            ...PlainNoteCard
          }
        }
      `,
    });
    expect(unresolvable.result.diagnostics.some((d) => d.code === 'FLM1047')).toBe(true);

    const argClash = await compileProject(NODE_SCHEMA, {
      'src/UserClash.gql': `
        fragment UserClash($id: ID!) on User @refetchable(queryName: "UserClashRefetch") {
          id
          tag(id: $id)
        }
      `,
      'src/ClashPage.gql': `
        query ClashPage($id: ID!) {
          user(id: $id) {
            id
            ...UserClash(id: $id)
          }
        }
      `,
    });
    expect(argClash.result.diagnostics.some((d) => d.code === 'FLM1059')).toBe(true);

    const duplicateName = await compileProject(NODE_SCHEMA, {
      'src/UserCard.gql': `
        fragment UserCard on User @refetchable(queryName: "UserPage") {
          id
          name
        }
      `,
      'src/UserPage.gql': `
        query UserPage($id: ID!) {
          user(id: $id) {
            id
            ...UserCard
          }
        }
      `,
    });
    expect(duplicateName.result.diagnostics.some((d) => d.code === 'FLM1004')).toBe(true);

    const badResolve = await compileProject(
      NON_NODE_SCHEMA,
      {
        'src/ProductCard.gql': `
          fragment ProductCard on Product @refetchable(queryName: "ProductCardRefetch") {
            slug
            title
          }
        `,
        'src/ShopPage.gql': `
          query ShopPage($handle: String!) {
            product(handle: $handle) {
              slug
              ...ProductCard
            }
          }
        `,
      },
      {
        Product: {
          keys: ['slug'],
          resolveQuery: { field: 'nonexistent', arg: 'handle', key: 'slug' },
        },
      },
    );
    expect(badResolve.result.diagnostics.some((d) => d.code === 'FLM1047')).toBe(true);

    const badLocation = await compileProject(NODE_SCHEMA, {
      'src/BadOp.gql': `
        query BadOp($id: ID!) @refetchable(queryName: "Nope") {
          user(id: $id) {
            id
          }
        }
      `,
    });
    expect(badLocation.result.diagnostics.some((d) => d.code === 'FLM1008')).toBe(true);
  });

  it('emits batchField, batchArg, and batchArgType for resolveQuery bulk list fields and validates invalid batch config', async () => {
    const { result, readArtifact } = await compileProject(
      NON_NODE_SCHEMA,
      {
        'src/ProductCard.gql': `
          fragment ProductCard on Product {
            slug
            title
          }
        `,
        'src/ShopPage.gql': `
          query ShopPage($handle: String!) {
            product(handle: $handle) {
              slug
              ...ProductCard
            }
          }
        `,
      },
      {
        Product: {
          keys: ['slug'],
          resolveQuery: {
            field: 'product',
            arg: 'handle',
            key: 'slug',
            batchField: 'products',
            batchArg: 'handles',
          },
        },
      },
    );

    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const card = await readArtifact('artifacts/ProductCard.ts');
    expect(card).toContain('"batchField": "products"');
    expect(card).toContain('"batchArg": "handles"');
    expect(card).toContain('"batchArgType": "[String!]!"');

    const badBatch = await compileProject(
      NON_NODE_SCHEMA,
      {
        'src/ProductCard.gql': `
          fragment ProductCard on Product {
            slug
            title
          }
        `,
        'src/ShopPage.gql': `
          query ShopPage($handle: String!) {
            product(handle: $handle) {
              slug
              ...ProductCard
            }
          }
        `,
      },
      {
        Product: {
          keys: ['slug'],
          resolveQuery: {
            field: 'product',
            arg: 'handle',
            key: 'slug',
            batchField: 'product',
            batchArg: 'handle',
          },
        },
      },
    );
    const badBatchDiag = badBatch.result.diagnostics.find((d) => d.code === 'FLM1047');
    expect(badBatchDiag).toBeDefined();
    expect(badBatchDiag?.hint).toContain('batchField');
  });
});
