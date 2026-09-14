/**
 * `concepts.html`.
 *
 * The page's assertions are spread across the syntax-switch, banner, build tooling, renderer,
 * code-block, offline, header, composition and performance sections, because most of those checks run
 * over `PAGES`. They hand the concepts page's lines to this module instead, which prints them in one
 * block and in the order the page presents them.
 */

import { rustPage } from './performance.mjs';
import {
  BANNER,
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
  const { articleText, decoded, has, ok, section } = h;
  section('concepts.html (served)');
  // The syntax switch: the one nav-bar control, the groups it drives and their panels.
  switchPage(h, 'concepts.html');
  // The page-query surfaces, the inline-query rule and the page module are the simplification this
  // site documents, so the page names the rule it relies on.
  has('concepts: the inline query diagnostic is named', decoded('concepts.html'), 'FLM1027');
  has('concepts: the page module exports Page', decoded('concepts.html'), 'export const Page = graphql(');
  has('concepts: a shared document is re-exported as Page', decoded('concepts.html'), 'Species as Page');
  // The second document on one URL is a route group now, so the page's own limit is one query per
  // surface and the retired `+page.<handle>.gql` spelling must not reappear anywhere on the page.
  const conceptsText = articleText('concepts.html');
  has(
    'concepts: the second document is a route group',
    conceptsText,
    'a second document on the same URL is a route group',
  );
  has(
    'concepts: the limit is one query per surface',
    conceptsText,
    "One query per surface is the convention's limit",
  );
  ok(
    'concepts: the retired named-document spelling is gone',
    !decoded('concepts.html').includes('+page.<handle>.gql'),
    'the page still spells a second document +page.<handle>.gql',
  );
  // The site-wide checks that print one line about this page, in their own order.
  bannerPage(h, 'concepts.html');
  has('concepts: the banner convention is named', decoded('concepts.html'), BANNER);
  toolingPage(h, 'concepts.html');
  rendererPage(h, 'concepts.html');
  codeBlockPage(h, 'concepts.html');
  externalUrlPage(h, 'concepts.md');
  headerPage(h, 'concepts.md', headerContext(h));
  has(
    'concepts: the pointer to the composition section is present',
    articleText('concepts.html'),
    'leave as one document in one request',
  );
  rustPage(h, 'concepts.html');
}
