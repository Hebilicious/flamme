/**
 * The figures: one inline SVG per `::: diagram` block, drawn at build time from
 * `docs/site/figures.mjs`. A real drawing, a screen-reader title/description, selectable text and
 * no literal colour (every fill and stroke comes from a themed CSS custom property).
 */

export function run({ decoded, has, ok, section }) {
  section('figures (served)');
  const figures = [
    ['getting-started.html', 'compile-pipeline', ['extract', 'validate', 'emit', '.flamme/**']],
    ['fragments.html', 'fragment-masking', ['PARENT DOCUMENT', 'CHILD FRAGMENT', "' $fragments'", 'sprites: undefined', 'SpriteInfo$key']],
    ['fragments.html', 'nested-fragments', ['INFO · QUERY', 'SPECIESPREVIEW.VUE', 'SPRITE.VUE', 'SpeciesPreview: {']],
    ['fragments.html', 'one-operation', ['WHAT YOU WRITE', 'WHAT THE COMPILER EMITS', 'fragment MoveDisplay on SpeciesMove', 'visible: false', 'ONE REQUEST', 'THREE READS']],
    ['cache.html', 'runtime-flow', ['DocumentStore', 'subscribe(key, selection)', 'ON A MISS ONLY', 'RE-READ']],
    ['routing.html', 'route-loading', ['time', "push('/2')", 'the navigation guard runs the loader', 'usePageQuery()', 'src/pages/** is the route table']],
    ['agents-and-ci.html', 'scriptable-surfaces', ['generate(config, { check })', 'diagnostics[]', 'manifest.json', 'exit code']],
  ];
  const figureOf = (page, id) => {
    const text = decoded(page);
    const start = text.indexOf(`<title id="${id}-title">`);
    return start === -1 ? '' : text.slice(start, text.indexOf('</svg>', start));
  };
  for (const [page, id, needles] of figures) {
    const text = decoded(page);
    const figure = figureOf(page, id);
    has(`${page}: ${id} renders inline SVG`, text, `<title id="${id}-title">`);
    has(`${page}: ${id} has a <desc> for screen readers`, figure, `<desc id="${id}-desc">`);
    has(`${page}: ${id} uses real text nodes`, figure, '<text ');
    has(`${page}: ${id} draws boxes`, figure, '<rect ');
    has(`${page}: ${id} draws an arrowhead`, figure, '<marker ');
    ok(
      `${page}: ${id} has no literal colour (themed by CSS variables)`,
      !/\b(?:fill|stroke)="#/.test(figure),
    );
    for (const needle of needles) has(`${page}: ${id} shows ${JSON.stringify(needle)}`, figure, needle);
  }
  // The masking boundary is the page's central idea: the masked field must be visibly cut, the
  // $fragments entry must be present, and the child box must exist as its own group.
  const masking = figureOf('fragments.html', 'fragment-masking');
  has('masking: the cut element is dashed', masking, 'fig-box--danger fig-dash');
  has('masking: the boundary is a dashed rule', masking, 'fig-link--soft fig-dash');
  has('masking: the parent read names the child reference', masking, 'SpriteInfo: { parent:');
  has('masking: the read is typed as a fragment key', masking, 'SpriteInfo$key');
  has('masking: runtime undefined is stated', masking, '= undefined');
}
