/**
 * `getting-started.html`: the routing step, the generated tree and the config table that introduce
 * routing and props. The page's performance figures are guarded by `performance.mjs`.
 */

export function run({ decoded, codeBlocks, decode, has, section }) {
  section('getting-started.html: routing and props (served)');
  const gs = decoded('getting-started.html');
  const gsCode = codeBlocks('getting-started.html').map(decode).join('\n');
  has('routing step exists', gs, 'id="_8-routing-and-data-loading"');
  has('the two-line setup is stated', gs, 'DataLoaderPlugin, dataLoader()');
  has('the generated tree lists props.ts', gs, '<code>props.ts</code>');
  has('the generated tree lists routes.ts', gs, '<code>routes.ts</code>');
  has('the config table lists routing', gs, '<code>routing</code>');
  has('the config table lists pagesDir', gs, '<code>pagesDir</code>');
  // The CLI synopsis is the real usage text (`packages/cli/src/args.ts`), not only the three
  // commands the page used to name, and `init` writes the array form of `extends`.
  has('the CLI synopsis has explain', gsCode, 'flamme explain  <Document>');
  has('the CLI synopsis has refs', gsCode, 'flamme refs     <Fragment>');
  has('generate takes --persisted', gsCode, '[--silent] [--persisted]');
  has('check takes --json and --persisted', gsCode, '[--json] [--persisted]');
  has('init writes the array form of extends', gsCode, '"extends": ["./.flamme/tsconfig.json"]');
}
