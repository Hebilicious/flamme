/**
 * `agents-and-ci.html`: the JSON contract, the two-command type loop, the persisted-query id rule,
 * the manifest and APQ shapes, and the one paragraph that is allowed to name this repository's task
 * runner.
 */

export function run({ decoded, has, ok, section }) {
  section('agents-and-ci.html (served)');
  const a = decoded('agents-and-ci.html');

  // The JSON contract: the exact record keys, the exit codes, and what a caller may conclude.
  has('the JSON contract section exists', a, 'The JSON contract');
  for (const key of ['code', 'severity', 'message', 'file', 'line', 'column', 'hint']) {
    has(`the record key ${key} is documented`, a, `<code>${key}</code>`);
  }
  has('the null hint is explained', a, 'The key is always present');
  has('the error-only gate is stated', a, 'is the only thing that fails the run');
  has('the warning exit code is stated', a, 'the exit code stays <code>0</code>');
  has('the stable-code filter is shown', a, 'select(.code == "FLM1031")');
  has('the schema exit code is named', a, 'Exit <code>3</code> is the schema failure');
  has('the record is bounded', a, "is not the compiler's full internal object");
  has('check --json is documented', a, 'check --json');
  has('explain --json is documented', a, 'explain --json');
  has('refs --json is documented', a, 'refs --json');

  // The type loop, and the finding that makes vue-tsc the authority.
  has('the type loop section exists', a, 'The type loop, with no editor');
  has('the two commands are named', a, 'vue-tsc --noEmit --pretty false');
  has('the two commands have distinct jobs', a, 'Neither substitutes for the other');
  has(
    'the tsc finding is stated',
    a,
    'language-service plugin, and the CLI reference states that <code>tsc</code> and other compiler',
  );
  has(
    'the worked round shows the vue-tsc line',
    a,
    "src/components/Sprite.vue(6,36): error TS2339: Property 'pokedexNumber' does not exist on type 'SpriteInfo$key'.",
  );
  has('the output grammar is given', a, '<file>(<line>,<column>): error TS<code>: <message>');
  has('the parsing regex is given', a, 'error TS(?<code>\\d+)');
  has('the order rule is stated', a, 'A document error means the generated tree was not rewritten');
  has('the deprecation is described as a warning', a, 'A deprecation is a warning');

  // The persisted-query half.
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

  ok('types.html is linked as the type-surface page', a.includes('/types'), 'no link to /types');
}

