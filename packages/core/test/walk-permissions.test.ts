/**
 * `walkFiles` over a directory that cannot be read: the message must be the same
 * on both backends. Node's `readdir` prints libuv's errno text
 * (`EACCES: permission denied, scandir '<path>'`), which Rust cannot reproduce
 * portably, so both sides report one stable sentence that carries the path and no
 * platform text. The Rust half of this fixture is
 * `crates/flamme-core/tests/compile_project_contract.rs`.
 */

import { chmod } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { walkFiles } from '../src/glob.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { createFixtureProject } from './fixtures.js';

describe('walkFiles on an unreadable directory', () => {
  // Running as root bypasses permission bits (`geteuid() == 0`): `chmod 0o000`
  // cannot make the directory unreadable, so the walk succeeds and there is no
  // diagnostic to assert. Windows `chmod` only toggles the read-only attribute, so
  // the fixture is not unreadable there either.
  it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')(
    'reports FLM2001 with the stable message',
    async () => {
      const project = await createFixtureProject({
        'src/locked/query.gql': 'query Locked { ok }',
      });
      const locked = join(project.root, 'src/locked');
      await chmod(locked, 0o000);
      try {
        const diagnostics: Diagnostic[] = [];
        const files = await walkFiles(project.root, ['**/*.gql'], [], diagnostics);
        expect(files).toEqual([]);
        expect(diagnostics).toEqual([
          {
            code: 'FLM2001',
            severity: 'error',
            message: `Cannot read directory "${locked}"`,
            location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
          },
        ]);
      } finally {
        // Restore the bits first: `rm -rf` cannot descend into a mode-0 directory.
        await chmod(locked, 0o755);
        await project.dispose();
      }
    },
  );
});
