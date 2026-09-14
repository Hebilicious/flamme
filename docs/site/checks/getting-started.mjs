/**
 * `getting-started.html`: the routing step, the generated tree and the config table that introduce
 * routing and props. The page's performance figures are guarded by `performance.mjs`.
 */

export function run({ decoded, has, section }) {
  section('getting-started.html: routing and props (served)');
  const gs = decoded('getting-started.html');
  has('routing step exists', gs, 'id="_8-routing-and-data-loading"');
  has('the two-line setup is stated', gs, 'DataLoaderPlugin, dataLoader()');
  has('the generated tree lists props.ts', gs, '<code>props.ts</code>');
  has('the generated tree lists routes.ts', gs, '<code>routes.ts</code>');
  has('the config table lists routing', gs, '<code>routing</code>');
  has('the config table lists pagesDir', gs, '<code>pagesDir</code>');
}
