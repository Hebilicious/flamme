/**
 * `document.fixture` (`flamme fixture`): read-only deterministic IR test fixture
 * generator for operations and fragments.
 */

import { fail, ok, type Result } from '@acid-cat/core-ts';
import { generateDocumentFixture } from '@flamme-graphql/core';

import type {
  DocumentFixtureInput,
  DocumentFixtureOutput,
  FailureCompileFailed,
  FailureConfigError,
  FailureNotFound,
  FailureSchemaError,
} from '../acidcatgen/catalog.js';
import { clientScopeOf } from '../client-scope.js';
import { mapCoreError, schemaFailureOf } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { jsonDiagnostics } from './report.js';

/** Runs `document.fixture` and returns its AcidCat outcome. */
export async function executeFixture(
  cwd: string,
  input: DocumentFixtureInput,
): Promise<
  Result<
    DocumentFixtureOutput,
    FailureConfigError | FailureSchemaError | FailureCompileFailed | FailureNotFound
  >
> {
  try {
    const project = await loadProjectConfig(cwd, input.config);
    const scope = clientScopeOf(project, input.client);
    const isFragment = input.fragment === true;
    const result = await generateDocumentFixture(scope, input.name, {
      fragment: isFragment,
      type: input.type,
      seed: input.seed,
      client: input.client,
    });
    const diagnostics = jsonDiagnostics(result.diagnostics);
    const schemaFailure = schemaFailureOf(result.diagnostics);
    if (schemaFailure !== undefined) {
      return fail(schemaFailure);
    }
    const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
    if (errors.length > 0) {
      return fail({
        _tag: 'CompileFailed',
        message: `${errors.length} error diagnostic(s).`,
        diagnostics,
      });
    }
    if (result.invalidType !== undefined) {
      return fail({
        _tag: 'NotFound',
        kind: 'type',
        name: result.invalidType.requested,
        available: [...result.invalidType.possibleTypes],
      });
    }
    if (result.fixture === undefined) {
      return fail({
        _tag: 'NotFound',
        kind: isFragment ? 'fragment' : 'document',
        name: input.name,
        available: [...result.available],
      });
    }
    const client = input.client ?? result.client;
    return ok({
      name: result.fixture.name,
      kind: result.fixture.kind,
      rootType: result.fixture.rootType,
      seed: result.fixture.seed,
      data: result.fixture.data,
      ...(result.fixture.variables === undefined ? {} : { variables: result.fixture.variables }),
      customScalars: [...result.fixture.customScalars],
      selectedTypes: { ...result.fixture.selectedTypes },
      diagnostics,
      ...(client === undefined ? {} : { client }),
    });
  } catch (error) {
    return fail(mapCoreError(error));
  }
}
