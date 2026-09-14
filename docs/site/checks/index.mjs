/**
 * `index.html`, the landing page.
 *
 * Without this module the page's assertions are scattered through the syntax-switch, banner, build
 * tooling, renderer, code-block, offline, header and performance sections, because those checks run
 * over `PAGES`. They hand the landing page's lines to this module instead, which prints them in one
 * block and in the order the page presents them.
 */

import { rustPage } from './performance.mjs';
import {
  bannerPage,
  codeBlockPage,
  externalUrlPage,
  headerContext,
  headerPage,
  rendererPage,
  toolingPage,
} from './site.mjs';
import { switchPage } from './syntax-switch.mjs';

export function run(h) {
  const { articleText, codeBlocks, contentOf, decode, decoded, has, ok, section } = h;
  section('index.html (served)', false);
  // The syntax switch: the one nav-bar control, the groups it drives and their panels.
  switchPage(h, 'index.html');
  // The landing page's first example is the honest shape: a parent query that spreads two component
  // fragments, and the two components that own them. The test names the exact lines a reader needs.
  const landing = decoded('index.html');
  const landingCode = codeBlocks('index.html').map(decode).join('\n');
  has('landing: the parent query spreads the avatar fragment', landing, '...UserAvatar');
  has('landing: the parent query spreads the second fragment', landing, '...UserStats');
  has('landing: the page query is shown as a document file', landing, '+page.gql');
  has('landing: the page query is shown as a TypeScript module', landing, 'export const Page = graphql(');
  has('landing: the avatar owns its fragment', landing, 'fragment UserAvatar on User');
  has('landing: the second child owns its fragment', landing, 'fragment UserStats on User');
  has('landing: the children declare the generated key props', landing, 'readonly user: UserAvatar$key');
  has('landing: the second child declares its key prop', landing, 'readonly user: UserStats$key');
  has('landing: the page reads its own query with no argument', landing, 'usePageQuery()');
  has('landing: the mask is stated as the reason callers do not change', landing, 'Adding <code>email</code> to <code>UserAvatar</code> is one edit to one file');
  // The waterfall section quotes the generated table, and the second document is a route group now:
  // a pathless record nested under the page, with its own loader and its own component. The retired
  // named-document spelling (`handle: 'types'`) must not come back.
  has('landing: the generated table gives the group its own record', landingCode, "name: '[[id]]/(types)'");
  has('landing: the group record is pathless', landingCode, "path: ''");
  has('landing: the group record nests under the page', landingCode, "parent: '[[id]]'");
  has('landing: the group record carries its own loader', landingCode, 'createPageLoader(client, DocSpeciesTypes');
  has(
    'landing: the group record carries its own component',
    landingCode,
    "component: () => import('../src/pages/[[id]]/(types)/+page.vue')",
  );
  ok(
    'landing: the retired named-document loader is gone',
    !landingCode.includes("handle: 'types'"),
    "the excerpt still shows the retired handle: 'types' loader",
  );
  has('landing: the route-group runtime test is named', landing, 'route-groups-runtime.test.ts');
  has('landing: the comparison list names Relay', articleText('index.html'), 'Houdini, Relay, urql');
  // The comparison matrix has to be findable from the landing page, not only from the gaps list.
  has(
    'landing: the comparison is offered as a feature, not only under "not finished yet"',
    articleText('index.html'),
    'Comparison with other clients',
  );
  ok(
    'landing: the comparison link points at /parity',
    contentOf('index.html').includes('href="/parity"'),
  );
  // The site-wide checks that print one line about this page, in their own order.
  bannerPage(h, 'index.html');
  toolingPage(h, 'index.html');
  rendererPage(h, 'index.html');
  codeBlockPage(h, 'index.html');
  externalUrlPage(h, 'index.md');
  headerPage(h, 'index.md', headerContext(h));
  rustPage(h, 'index.html');
}
