/**
 * `@houdini-vue/core` — framework-agnostic compiler, IR and artifacts.
 *
 * Scaffolding placeholder: the real compiler pipeline lands here.
 */

/** A single generated artifact (document, fragment, or runtime module). */
export interface Artifact {
  /** Stable artifact identifier, used for cache keys and deduplication. */
  readonly name: string;
  /** Generated source code. */
  readonly code: string;
}

/** Version of the compiler, reported by the CLI and the Vite plugin. */
export const version: string = '0.0.0';

/** Creates an in-memory artifact. Pure, so it is trivially cacheable. */
export function createArtifact(name: string, code: string): Artifact {
  return { name, code };
}
