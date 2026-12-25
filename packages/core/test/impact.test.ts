import { createServer, type IncomingHttpHeaders } from 'node:http';

import { buildSchema, graphqlSync, introspectionFromSchema } from 'graphql';
import { afterEach, describe, expect, it } from 'vitest';

import { ManifestError, analyzeSchemaImpact, resolveConfig } from '../src/index.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

const fixtures: FixtureProject[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((fixture) => fixture.dispose()));
});

const CURRENT_SDL = `type Query {
  species(id: Int!): Species
}

type Species {
  id: ID!
  name: String!
}
`;

const NEXT_SDL = `type Query {
  species(id: Int!): Species
}

type Species {
  id: ID!
}
`;

async function startIntrospectionServer(
  sdl: string,
  onHeaders?: (headers: IncomingHttpHeaders) => void,
): Promise<{ readonly url: string; readonly close: () => Promise<void> }> {
  const schema = buildSchema(sdl);
  const server = createServer((req, res) => {
    onHeaders?.(req.headers);
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body: { readonly query: string } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const result = graphqlSync({ schema, source: body.query });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Expected TCP address');
  }
  return {
    url: `http://127.0.0.1:${address.port}/graphql`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

describe('analyzeSchemaImpact', () => {
  it('loads nextSchema from SDL files, introspection JSON, and URLs without leaking configured headers cross-origin', async () => {
    const project = await createFixtureProject({
      'server/schema.graphql': CURRENT_SDL,
      'server/next.graphql': NEXT_SDL,
      'server/next-introspection.json': JSON.stringify({
        data: introspectionFromSchema(buildSchema(NEXT_SDL)),
      }),
      'src/GetSpecies.gql': 'query GetSpecies {\n  species(id: 1) {\n    name\n  }\n}\n',
    });
    fixtures.push(project);

    const fileConfig = resolveConfig(
      {
        schemaPath: './server/schema.graphql',
        include: ['src/**/*.gql'],
        fragmentOwnership: 'off',
      },
      project.root,
    );

    const sdlReport = await analyzeSchemaImpact(fileConfig, {
      nextSchema: './server/next.graphql',
    });
    expect(sdlReport.ok).toBe(false);
    expect(sdlReport.summary.breaking).toBe(1);

    const introspectionReport = await analyzeSchemaImpact(fileConfig, {
      nextSchema: './server/next-introspection.json',
    });
    expect(introspectionReport.summary).toEqual(sdlReport.summary);

    const currentHeadersSeen: IncomingHttpHeaders[] = [];
    const proposedHeadersSeen: IncomingHttpHeaders[] = [];
    const currentServer = await startIntrospectionServer(CURRENT_SDL, (h) =>
      currentHeadersSeen.push(h),
    );
    const otherOriginServer = await startIntrospectionServer(NEXT_SDL, (h) =>
      proposedHeadersSeen.push(h),
    );
    try {
      const urlConfig = resolveConfig(
        {
          url: currentServer.url,
          headers: { authorization: 'Bearer workspace-secret' },
          include: ['src/**/*.gql'],
          fragmentOwnership: 'off',
        },
        project.root,
      );
      const urlReport = await analyzeSchemaImpact(urlConfig, {
        nextSchema: otherOriginServer.url,
      });
      expect(urlReport.summary).toEqual(sdlReport.summary);
      expect(currentHeadersSeen[0]?.authorization).toBe('Bearer workspace-secret');
      expect(proposedHeadersSeen[0]?.authorization).toBeUndefined();
    } finally {
      await currentServer.close();
      await otherOriginServer.close();
    }
  });

  it('throws ManifestError (FLM2013) for malformed or unreadable persisted manifests', async () => {
    const project = await createFixtureProject({
      'server/schema.graphql': CURRENT_SDL,
      'server/next.graphql': CURRENT_SDL,
      'deployed/broken.json': '{not-valid-json',
      'src/GetSpecies.gql': 'query GetSpecies { species(id: 1) { name } }\n',
    });
    fixtures.push(project);

    const config = resolveConfig(
      {
        schemaPath: './server/schema.graphql',
        include: ['src/**/*.gql'],
        fragmentOwnership: 'off',
      },
      project.root,
    );

    await expect(
      analyzeSchemaImpact(config, {
        nextSchema: './server/next.graphql',
        manifests: ['./deployed/broken.json'],
      }),
    ).rejects.toMatchObject({ name: 'ManifestError', code: 'FLM2013' });

    await expect(
      analyzeSchemaImpact(config, {
        nextSchema: './server/next.graphql',
        manifests: ['./deployed/missing.json'],
      }),
    ).rejects.toThrow(ManifestError);
  });
});
