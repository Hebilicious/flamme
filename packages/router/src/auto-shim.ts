/**
 * The one import of the generated `$flamme/auto-routes` shim.
 *
 * `@flamme/router` cannot statically import a file that does not exist when the package is
 * compiled, so {@link createFlammeRouter} imports the shim dynamically and the shim calls
 * `setGeneratedRoutes` once at import time. The Flamme Vite plugin answers that specifier from its
 * own `resolveId`/`load` hooks (`packages/vite/src/virtual.ts`), which is what puts the generated
 * tree in the bundle; outside that build the import fails and the router reports `FLM4011`.
 *
 * The import is a module of its own, with nothing else in it, so that a test can substitute it.
 * Mocking the `$flamme/auto-routes` specifier itself cannot intercept: the specifier resolves to
 * nothing outside a Flamme build, so the mocked module never loads. Whether a failure means "there
 * is no shim" or "the shim is broken" is `isMissingShimError`'s job in `auto.ts`.
 */

/** The `$flamme/auto-routes` specifier the Vite plugin generates and this module imports. */
export const GENERATED_SHIM_ID = '$flamme/auto-routes';

/**
 * Imports the generated shim, whose only job is to call `setGeneratedRoutes`; its namespace is not
 * read.
 *
 * The specifier is held in a variable on purpose. Vite resolves a dynamic import with a literal
 * specifier at build time, which would make `@flamme/router/auto` unresolvable in a project that
 * has no generated tree; a variable leaves the import to the runtime, where `@vite-ignore` keeps
 * Vite from warning about it.
 */
export async function importGeneratedShim(): Promise<void> {
  await import(/* @vite-ignore */ GENERATED_SHIM_ID);
}
