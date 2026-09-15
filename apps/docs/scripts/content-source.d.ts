/**
 * The two plain `.mjs` modules the content pipeline imports.
 *
 * Both are hand-written JavaScript rather than TypeScript, and both are read, never written: the site
 * facts in `content-source/site.mjs` and the figures in `scripts/figures.mjs`. They came over from the
 * retired VitePress site when it was deleted, so these declarations are the whole description
 * TypeScript has of their shapes.
 */

declare module '*/content-source/site.mjs' {
  export const appDir: string;
  export const repoRoot: string;
  export const SITE: {
    readonly name: string;
    readonly version: string;
    readonly tagline: string;
    readonly description: string;
    readonly repo: string;
  };
}

declare module '*/figures.mjs' {
  export const FIGURE_NAMES: readonly string[];
  export function renderFigure(name: string): string;
}
