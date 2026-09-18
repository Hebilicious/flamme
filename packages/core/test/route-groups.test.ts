/**
 * A parenthesised directory shares a layout; it declares no page (FLM1050).
 *
 * `(name)/+page.gql` (with `(name)/+page.vue`, or a `(name)/+page.ts` exporting `Page`) used to be
 * the route-group-as-second-document form. A group directory may declare a layout and its document;
 * a selection a component renders is a fragment (`useFragment`) or a component-owned query
 * (`useQuery`). The Rust half is `crates/flamme-core/tests/route_groups.rs`.
 */
import { describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import { extractProject } from '../src/extract.js';
import { createFixtureProject } from './fixtures.js';

const SCHEMA = `type Query { species(id: Int!): Species }
type Species { id: ID! name: String! }
`;

/** Extracts one fixture project and returns its diagnostics. */
async function diagnosticsOf(
  files: Readonly<Record<string, string>>,
): Promise<Awaited<ReturnType<typeof extractProject>>['diagnostics']> {
  const project = await createFixtureProject({ 'server/schema.graphql': SCHEMA, ...files });
  try {
    const config = resolveConfig(
      { schemaPath: './server/schema.graphql', include: ['src/**/*'] },
      project.root,
    );
    const extraction = await extractProject(config);
    return extraction.diagnostics;
  } finally {
    await project.dispose();
  }
}

describe('a parenthesised directory declares no page', () => {
  it('reports a page document directly inside a group as FLM1050, at the file', async () => {
    const diagnostics = await diagnosticsOf({
      'src/pages/[[id]].vue': '<template><RouterView /></template>\n',
      'src/pages/[[id]]/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }\n',
      'src/pages/[[id]]/(types)/+page.gql':
        'query SpeciesTypes($id: Int! = 1) { species(id: $id) { name } }\n',
    });
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['FLM1050']);
    const [diagnostic] = diagnostics;
    expect(diagnostic?.location).toMatchObject({
      file: 'src/pages/[[id]]/(types)/+page.gql',
      line: 1,
      column: 1,
    });
    expect(diagnostic?.message).toContain('src/pages/[[id]]/(types)/+page.gql');
    expect(diagnostic?.message).toContain('(types)');
    expect(diagnostic?.hint).toContain('useFragment');
    expect(diagnostic?.hint).toContain('useQuery');
  });

  it('reports the component and the page module spelling too', async () => {
    const component = await diagnosticsOf({
      'src/pages/[[id]].vue': '<template><RouterView /></template>\n',
      'src/pages/[[id]]/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }\n',
      'src/pages/[[id]]/(types)/+page.vue': '<template><ul /></template>\n',
    });
    expect(component.map((diagnostic) => diagnostic.code)).toEqual(['FLM1050']);
    expect(component[0]?.location.file).toBe('src/pages/[[id]]/(types)/+page.vue');

    const module = await diagnosticsOf({
      'src/pages/[[id]].vue': '<template><RouterView /></template>\n',
      'src/pages/[[id]]/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }\n',
      'src/pages/[[id]]/(types)/+page.ts':
        "import { graphql } from '$flamme'\n\nexport const Page = graphql`query SpeciesTypes($id: Int! = 1) { species(id: $id) { name } }`\n",
    });
    expect(module.map((diagnostic) => diagnostic.code)).toEqual(['FLM1050']);
    expect(module[0]?.location.file).toBe('src/pages/[[id]]/(types)/+page.ts');
  });

  it('leaves a group layout and the pages below the group alone', async () => {
    const diagnostics = await diagnosticsOf({
      'src/pages/+layout.vue': '<template><RouterView /></template>\n',
      'src/pages/index.vue': '<template><h1>Home</h1></template>\n',
      'src/pages/(shell)/+layout.vue': '<template><main><slot /></main></template>\n',
      'src/pages/(shell)/+layout.gql': 'query Chrome { species(id: 1) { id } }\n',
      'src/pages/(shell)/about/+page.vue': '<template><h1>About</h1></template>\n',
      'src/pages/(shell)/about/+page.gql': 'query About { species(id: 2) { id } }\n',
    });
    expect(diagnostics).toEqual([]);
  });
});
