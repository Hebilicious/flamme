/**
 * The two modules the content pipeline imports from the VitePress site.
 *
 * They are `.mjs` files with no type declarations, and they are read, never written: the page table
 * and the site facts stay in one place while both sites exist, so `docs/` and this app cannot
 * disagree about what a page is or which order it is read in. `figures.mjs` renders the hand-written
 * inline SVG figures the VitePress build uses, unchanged, which is why a migrated page keeps them.
 */

declare module '*/site.mjs' {
  export const docsDir: string;
  export const repoRoot: string;
  export const SITE: {
    readonly name: string;
    readonly version: string;
    readonly tagline: string;
    readonly description: string;
    readonly repo: string;
  };
  export const PAGES: readonly {
    readonly file: string;
    readonly nav: string;
    readonly group: string;
    readonly order: number;
    readonly hero?: boolean;
  }[];
  export const UNRENDERED: ReadonlySet<string>;
  export function pageTitle(page: { readonly hero?: boolean; readonly nav: string }): string;
  export function pageDescription(page: { readonly hero?: boolean; readonly nav: string }): string;
}

declare module '*/site/figures.mjs' {
  export const FIGURE_NAMES: readonly string[];
  export function renderFigure(name: string): string;
}
