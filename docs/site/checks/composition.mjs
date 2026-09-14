/**
 * Composition: one operation, one request. The prose assertions are on the page's text with the tags
 * taken out, because the claim is a sentence rather than a code block; the artifact assertions are on
 * the fenced blocks, because a JSON literal inside Shiki's markup is split across spans.
 */

export function run({ articleText, codeBlocks, decode, has, section }) {
  section('composition: one operation, one request (served)');
  // The owner's question, and the page that answers it: a page query and the fragments it spreads are
  // ONE GraphQL document in ONE request.
  const frText = articleText('fragments.html');
  const frCode = codeBlocks('fragments.html').map(decode).join('\n');
  has(
    'fragments: the compiler emits one operation and the wire carries one request',
    frText,
    'compile to a single GraphQL operation, sent as a single request',
  );
  has(
    'fragments: the rule is stated per document, not per fragment',
    frText,
    'one document, one request',
  );
  has(
    'fragments: the response is written once',
    frText,
    'The response is written once into the normalized cache',
  );
  has(
    'fragments: each component reads with zero further requests',
    frText,
    'any number of useFragment readers, at zero further requests',
  );
  has(
    'fragments: a fragment is never fetched on its own',
    frText,
    'A fragment is never fetched on its own',
  );
  has(
    'fragments: the layout case adds a document, not a fragment request',
    frText,
    'A layout can own a document too',
  );
  has(
    'fragments: the component read is a cache read, not a fetch',
    frText,
    'a cache read against the same record the page',
  );
  has(
    'fragments: Houdini is credited with the same mechanism',
    frText,
    "Houdini's compiler inlines fragments into the operation",
  );
  has(
    'fragments: Relay is credited with the same mechanism',
    frText,
    "Relay's compiler prints the operation",
  );
  // The before/after pair itself: what you write, the printed document with the definition appended,
  // and the selection with the spread's fields inlined but invisible.
  has('fragments: the page query is shown as a document file', frCode, 'query UserPage($id: ID!) {');
  has('fragments: the appended definition is in the printed raw', frCode, 'fragment UserAvatar on User {');
  has('fragments: the appended definition is printed sorted', frCode, 'avatarUrl\n    initials');
  has('fragments: the spread fields are inlined as invisible', frCode, '"initials": { "type": "String", "keyRaw": "initials", "visible": false }');
  has('fragments: the parent field stays visible', frCode, '"id": { "type": "ID", "keyRaw": "id", "visible": true }');
  has('fragments: the fragment reference is emitted', frCode, '"UserAvatar": { "arguments": {} }');
  for (const row of ['What you write', 'What the wire document contains', 'What the cache stores', 'What each component reads']) {
    has(`fragments: the composition table has a ${row} row`, frText, row);
  }
  has(
    'concepts: the pointer to the composition section is present',
    articleText('concepts.html'),
    'leave as one document in one request',
  );
  has(
    'architecture: the composition claim is stated on the architecture page',
    articleText('architecture.html'),
    'one GraphQL document in one HTTP request',
  );
}
