/**
 * Compiler coverage for `@partial` on queries and fragments, deep-optional type emission with
 * `PartialResult` + `$complete`, `@partial` + `@loading` rejection (`FLM1078`), `@cache(partial:)`
 * removal (`FLM1077`), and `defaultPartial` config removal (`FLM2001`) (FLM-163).
 */
import { describe, expect, it } from 'vitest';

import { ConfigError, resolveConfig } from '../src/config.js';
import { compileFixture } from './harness.js';

const SDL = `
scalar DateTime

type Query {
  species(id: Int!): Species
  roster: [Species!]!
  optionalRoster: [Species]
  tags: [String!]!
}

type Species {
  id: Int!
  name: String!
  bio: String
  seenAt: DateTime
  champions: Champion
}

type Champion {
  status: String!
}

type Mutation {
  touch(id: Int!): Boolean!
}
`;

describe('@partial directive and legacy partial removals (FLM-163)', () => {
  it('emits partial: true, $complete, and deep-optional PartialResult for @partial queries and fragments', async () => {
    const compiled = await compileFixture(
      {
        'schema.graphql': SDL,
        'src/SpeciesCard.gql': `
fragment SpeciesCard on Species @partial {
  name
  bio
}
`,
        'src/SpeciesPage.gql': `
query SpeciesPage($id: Int!, $withBio: Boolean!) @partial {
  species(id: $id) {
    id
    name
    bio @include(if: $withBio)
    seenAt
    champions {
      status
    }
    ...SpeciesCard
  }
  roster {
    id
    name
  }
  optionalRoster {
    id
  }
  tags
}
`,
      },
      {
        include: ['src/**/*.{gql,ts,vue}'],
        scalars: { DateTime: { type: 'Date' } },
        fragmentOwnership: 'off',
      },
    );

    const errors = compiled.diagnostics.filter((d) => d.severity === 'error');
    expect(errors).toEqual([]);

    const pageArtifact = compiled.file('artifacts/SpeciesPage.ts');
    expect(pageArtifact).toContain('"partial": true');
    expect(pageArtifact).toContain("PartialResult } from '@flamme-graphql/runtime'");
    expect(pageArtifact).toContain('export type SpeciesPage$complete = {');
    expect(pageArtifact).toContain('export type SpeciesPage$result = PartialResult<{');
    expect(pageArtifact).toContain('readonly species?: {');
    expect(pageArtifact).toContain('readonly name?: string;');
    expect(pageArtifact).toContain('readonly seenAt?: Date | null;');
    expect(pageArtifact).toContain('readonly status?: string;');
    expect(pageArtifact).toContain('| undefined>;');
    expect(pageArtifact).toContain('| null | undefined> | null;');
    expect(pageArtifact).toContain('readonly tags?: ReadonlyArray<string>;');

    const fragArtifact = compiled.file('artifacts/SpeciesCard.ts');
    expect(fragArtifact).toContain('"partial": true');
    expect(fragArtifact).toContain('export type SpeciesCard$complete = {');
    expect(fragArtifact).toContain('export type SpeciesCard$data = PartialResult<{');
    expect(fragArtifact).toContain('readonly name?: string;');
  });

  it('rejects @cache(partial: true) with FLM1077 naming @partial', async () => {
    const compiled = await compileFixture(
      {
        'schema.graphql': SDL,
        'src/Legacy.gql': `
query Legacy($id: Int!) @cache(policy: NetworkOnly, partial: true) {
  species(id: $id) {
    id
    name
  }
}
`,
      },
      { include: ['src/**/*.gql'], fragmentOwnership: 'off' },
    );

    const errors = compiled.diagnostics.filter((d) => d.severity === 'error');
    expect(errors.map((d) => d.code)).toEqual(['FLM1077']);
    expect(errors[0]?.message).toContain('@partial');
  });

  it('rejects @partial combined with @loading (document or field level) with FLM1078', async () => {
    const compiled = await compileFixture(
      {
        'schema.graphql': SDL,
        'src/ConflictDoc.gql': `
query ConflictDoc($id: Int!) @partial @loading {
  species(id: $id) {
    id
    name
  }
}
`,
        'src/ConflictField.gql': `
query ConflictField($id: Int!) @partial {
  species(id: $id) {
    id
    name @loading
  }
}
`,
      },
      { include: ['src/**/*.gql'], fragmentOwnership: 'off' },
    );

    const codes = compiled.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
    expect(codes).toEqual(['FLM1078', 'FLM1078']);
  });

  it('rejects @partial on mutations with FLM1008', async () => {
    const compiled = await compileFixture(
      {
        'schema.graphql': SDL,
        'src/BadMut.gql': `
mutation BadMut($id: Int!) @partial {
  touch(id: $id)
}
`,
      },
      { include: ['src/**/*.gql'], fragmentOwnership: 'off' },
    );

    const codes = compiled.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
    expect(codes).toContain('FLM1008');
  });

  it('rejects removed defaultPartial in flamme config with ConfigError naming @partial', () => {
    expect(() =>
      resolveConfig(
        {
          schema: SDL,
          ...({ defaultPartial: true } as Record<string, unknown>),
        },
        process.cwd(),
      ),
    ).toThrow(ConfigError);
    expect(() =>
      resolveConfig(
        {
          schema: SDL,
          ...({ defaultPartial: true } as Record<string, unknown>),
        },
        process.cwd(),
      ),
    ).toThrow(/@partial/);
  });
});
