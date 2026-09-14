/**
 * `agents-and-ci.html`: the persisted-query id rule, the manifest and APQ shapes, and the one
 * paragraph that is allowed to name this repository's task runner.
 */

export function run({ decoded, has, section }) {
  section('agents-and-ci.html (served)');
  const a = decoded('agents-and-ci.html');
  has('id-rule section', a, 'The id rule, and why it is not Apollo');
  has('sha256(raw) stated', a, 'sha256(raw)');
  has('Apollo rule contrasted', a, 'sortTopLevelDefinitions');
  has('one-id rationale', a, 'One id, not two');
  has('retry coherence rationale', a, 'retry stays coherent');
  has('formatting-neutral rationale', a, 'Formatting-neutral, semantics-sensitive');
  has('FLM1025 documented', a, 'FLM1025');
  has('manifest persisted member documented', a, 'also adds a <code>persisted</code> member');
  has('APQ shape documented', a, 'extensions.persistedQuery = { version: 1, sha256Hash }');
  has('internal task runner labelled as internal', a, 'internal task runner');
}
