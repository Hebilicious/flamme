/**
 * The persisted plugin (`apps/docs/content/plugins.md`): `persisted.json`, the Apollo-shaped
 * manifest of `sha256(raw)` ids, and the CI check that a committed manifest is
 * still current (`FLM1025`).
 *
 * The plugin is registered by `defaultPlugins({ persisted: true })`, which is
 * what `flamme generate --persisted` and `flamme check --persisted` pass, so a
 * plain run produces exactly the tree it produced before persisted queries
 * existed. In check mode it writes nothing and reports the drift instead.
 */

import { readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { COMPILER_VERSION } from '../emit.js';
import { toPosix } from '../offsets.js';
import {
  PERSISTED_MANIFEST_FILE,
  emitPersistedManifest,
  persistedManifestDiagnostic,
} from '../persisted.js';
import { definePlugin, type CompilerPlugin } from './host.js';

/** `persisted.json`, and the `FLM1025` check in check mode. */
export function persistedPlugin(): CompilerPlugin {
  return definePlugin({
    name: 'flamme:persisted',
    beforeEmit: async (context) => {
      const schema = context.schema;
      if (schema === undefined) {
        return;
      }
      const path = join(context.runtimeDir, PERSISTED_MANIFEST_FILE);
      if (!context.options.check) {
        context.emit.add(
          PERSISTED_MANIFEST_FILE,
          emitPersistedManifest(context.documents, COMPILER_VERSION),
        );
        return;
      }
      // A project that does not compile keeps its ordinary diagnostics only: the
      // drift check runs once the documents themselves are sound.
      if (context.hasErrors) {
        return;
      }
      const committed = await readFile(path, 'utf8').catch(() => undefined);
      const diagnostic = persistedManifestDiagnostic(
        context.documents,
        toPosix(relative(context.config.projectDir, path)),
        committed,
      );
      if (diagnostic !== undefined) {
        context.report(diagnostic);
      }
    },
  });
}
