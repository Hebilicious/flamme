#!/usr/bin/env node
/**
 * The hand-written sources of the documentation's figures.
 *
 * Every `::: diagram` block in `docs/` names one figure here; the build renders that figure to
 * inline SVG and wraps it in the numbered `<figure class="diagram">` frame. The drawing is
 * therefore real HTML: boxes with rounded corners, directional arrows with arrowheads, nested
 * groupings, real `<text>` nodes (selectable and searchable) and a `<title>`/`<desc>` pair per
 * figure. No client JavaScript and no image file is involved.
 *
 * Theme: every fill, stroke and text colour is one of the site's CSS custom properties, applied
 * through a class (`fig-box--accent`, `fig-t.fig-accent-2`, ...). The stylesheet in
 * `docs/site/assets/style.css` owns those classes, so a figure inherits `[data-theme]` the same
 * way the Shiki token colours and the callout colours do. Nothing here knows which theme is
 * active, and there is no second palette to keep in sync.
 *
 * Layout: each figure is authored against a fixed viewBox with explicit coordinates. The
 * primitive set is deliberately small (rect, text, straight arrow, filleted polyline, framed
 * group) because a diagram that needs more than that should be redrawn, not given more
 * machinery. `renderFigure` also returns the estimated text bounds so the build can fail on a
 * label that runs past the canvas instead of letting it clip silently.
 *
 * Usage:  import { renderFigure, FIGURE_NAMES } from './figures.mjs';
 */

/** Colours a text run or a link may use. Each maps to a class pair defined in `style.css`. */
const TONES = new Set(['ink', 'strong', 'soft', 'faint', 'accent', 'accent-2', 'danger', 'ok']);

/** Box fills: the text tones plus the two neutral surfaces a box may sit on. */
const BOX_TONES = new Set([...TONES, 'plain', 'sunken']);

/**
 * How much larger a label is drawn than the figure's original 12.5-unit scale.
 *
 * A figure is authored against a ~1000-unit canvas and displayed at the width of the content
 * column, which is 656px at a 1280px viewport: every label reaches the reader at about 0.64 of the
 * size it was drawn at, so an unscaled 12.5-unit label renders at 8px and a 10.5-unit header at
 * under 7px. A quarter larger is the most the drawings take without labels colliding inside their
 * boxes, so the bump is paired with the labels that had to be shortened in the figures themselves
 * (`TEXT_SCALE` is not a free parameter: raise it and `renderFigure` will report the canvas
 * overflows, but box collisions are a drawing problem the check cannot see). `style.css` no longer holds the figure at a legible minimum width (that was what put
 * a horizontal scrollbar inside the figure frame), so the size is paid for in the drawing instead:
 * labels are drawn larger and the line heights grow with them, which keeps a diagram readable at
 * the width the page actually gives it. `renderFigure` still fails the build when a label drawn at
 * this size runs past the canvas, so the bump cannot silently clip a caption.
 */
const TEXT_SCALE = 1.25;

/** The size, in viewBox units, that an authored font size is drawn at. */
const drawnSize = (size) => Math.round((size ?? 12.5) * TEXT_SCALE * 10) / 10;

/** The distance between two baselines of a run, scaled the same way as the text. */
const drawnLineHeight = (lineHeight, size) =>
  lineHeight === undefined ? Math.round(size * 1.45) : Math.round(lineHeight * TEXT_SCALE);


/** Human labels for the build's error message when a `::: diagram` names an unknown figure. */
export const FIGURE_NAMES = [
  'compile-pipeline',
  'fragment-masking',
  'nested-fragments',
  'one-operation',
  'runtime-flow',
  'route-loading',
  'scriptable-surfaces',
];

const escapeText = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const escapeAttr = (value) => escapeText(value).replace(/"/g, '&quot;');

/**
 * A rough advance width, used only to catch a label that would run off the canvas. It is not
 * typography: the faces are the reader's system fonts, so the estimate tracks the widest common
 * monospace (0.6em) and a generous sans average (0.55em) and the check allows a margin.
 */
function estimateWidth(value, size, mono) {
  return String(value).length * size * (mono ? 0.6 : 0.55);
}

/**
 * Builds one figure.
 *
 * Returned element strings are collected in call order, so later calls draw on top. Every method
 * returns the geometry it drew where that is useful for chaining (for example `textInBox`
 * returns the baseline of the last line).
 */
function createFigure({ id, title, desc, width, height }) {
  const body = [];
  const texts = [];
  const usedTones = new Set();
  const linkTones = new Set();

  const tone = (value, allowed = TONES) => {
    const name = value ?? 'ink';
    if (!allowed.has(name)) throw new Error(`figure ${id}: unknown tone ${JSON.stringify(name)}`);
    usedTones.add(name);
    return name;
  };

  /** A `<text>` run. `xml:space="preserve"` keeps the indentation of quoted source lines. */
  const text = (x, y, value, options = {}) => {
    const cls = ['fig-t'];
    if (options.mono) cls.push('fig-mono');
    cls.push(`fig-${tone(options.tone)}`);
    if (options.header) cls.push('fig-header');
    const attrs = [
      `x="${x}"`,
      `y="${y}"`,
      `class="${cls.join(' ')}"`,
      'xml:space="preserve"',
    ];
    const size = drawnSize(options.size);
    if (options.size !== undefined) attrs.push(`font-size="${size}"`);
    if (options.weight !== undefined) attrs.push(`font-weight="${options.weight}"`);
    if (options.anchor !== undefined && options.anchor !== 'start') {
      attrs.push(`text-anchor="${options.anchor}"`);
    }
    if (options.opacity !== undefined) attrs.push(`opacity="${options.opacity}"`);
    if (options.rotate !== undefined) {
      attrs.push(`transform="rotate(${options.rotate} ${x} ${y})"`);
    }
    body.push(`<text ${attrs.join(' ')}>${escapeText(value)}</text>`);
    texts.push({
      x,
      y,
      value: String(value),
      size,
      mono: options.mono === true,
      anchor: options.anchor ?? 'start',
      rotate: options.rotate,
    });
    return y;
  };

  /**
   * A run of lines from a top baseline, one `<text>` per line. A line is a string, a
   * `[string, tone]` pair, or an object `{ text, tone, mono, size, weight }`, so a listing can
   * colour one line (a masked field, a ` $fragments` reference) without a second call.
   *
   * The authored sizes travel down to `text`, which is the one place that scales them; the metrics
   * here are the drawn ones, so the baselines are spaced for the size the label is drawn at.
   */
  const lines = (x, y, entries, options = {}) => {
    const size = drawnSize(options.size);
    const lineHeight = drawnLineHeight(options.lineHeight, size);
    let cursor = y;
    for (const entry of entries) {
      const line =
        typeof entry === 'string'
          ? { text: entry }
          : Array.isArray(entry)
            ? typeof entry[1] === 'string'
              ? { text: entry[0], tone: entry[1] }
              : { text: entry[0], ...entry[1] }
            : entry;
      text(x, cursor, line.text, {
        ...options,
        ...line,
        // The authored size, scaled once inside `text`; `options.size` is what a line without its
        // own size inherits.
        size: line.size ?? options.size,
      });
      cursor += lineHeight;
    }
    return cursor - lineHeight;
  };

  /** The drawing height of a run of lines, for centring it in a box. */
  const runHeight = (entries, options = {}) => {
    const size = drawnSize(options.size);
    const lineHeight = drawnLineHeight(options.lineHeight, size);
    return (entries.length - 1) * lineHeight + size;
  };

  /** A run of lines centred inside a box. Returns the last baseline. */
  const textInBox = (box, entries, options = {}) => {
    const size = options.size ?? 12.5;
    const drawn = drawnSize(size);
    const lineHeight = drawnLineHeight(options.lineHeight, drawn);
    const anchor = options.anchor ?? 'start';
    const x = anchor === 'middle' ? box.x + box.w / 2 : anchor === 'end' ? box.x + box.w - 16 : box.x + 16;
    const top = box.y + (box.h - runHeight(entries, { size, lineHeight })) / 2 + drawn * 0.82;
    return lines(x, top, entries, { ...options, size, lineHeight, anchor });
  };

  /** A rounded box. Tones pick the fill/stroke pair; `dash` draws it as a cut or a group. */
  const box = ({ x, y, w, h, rx = 9, tone: boxTone = 'plain', dash = false, width: stroke }) => {
    const cls = ['fig-box', `fig-box--${tone(boxTone, BOX_TONES)}`];
    if (dash) cls.push('fig-dash');
    const attrs = [
      `x="${x}"`,
      `y="${y}"`,
      `width="${w}"`,
      `height="${h}"`,
      `rx="${rx}"`,
      `class="${cls.join(' ')}"`,
    ];
    if (stroke !== undefined) attrs.push(`stroke-width="${stroke}"`);
    body.push(`<rect ${attrs.join(' ')} />`);
    return { x, y, w, h, right: x + w, bottom: y + h, cx: x + w / 2, cy: y + h / 2 };
  };

  /** A dashed grouping frame with an optional label in its top-left corner. */
  const frame = ({ x, y, w, h, label, tone: frameTone = 'soft' }) => {
    box({ x, y, w, h, rx: 12, tone: frameTone, dash: true, width: 1.2 });
    if (label !== undefined) text(x + 14, y + 20, label, { size: 10.5, tone: frameTone, header: true });
    return { x, y, w, h, right: x + w, bottom: y + h, cx: x + w / 2, cy: y + h / 2 };
  };

  /** A headless connector; used by `arrow` and `elbow`. */
  const link = (d, { tone: linkTone = 'soft', dash = false, head = true, width: strokeWidth = 1.6 }) => {
    const name = tone(linkTone);
    linkTones.add(name);
    const cls = ['fig-link', `fig-link--${name}`];
    if (dash) cls.push('fig-dash');
    const marker = head ? ` marker-end="url(#${id}-head-${name})"` : '';
    body.push(
      `<path d="${d}" class="${cls.join(' ')}" fill="none" stroke-width="${strokeWidth}"${marker} />`,
    );
  };

  /** A straight arrow between two points. */
  const arrow = (x1, y1, x2, y2, options = {}) =>
    link(`M${x1} ${y1} L${x2} ${y2}`, options);

  /**
   * A polyline with filleted corners, which is what a return path or a fan-out needs. The fillet
   * radius shrinks to fit a short segment so a tight turn stays a turn rather than an artefact.
   */
  const elbow = (points, { radius = 10, ...options } = {}) => {
    if (points.length < 2) throw new Error(`figure ${id}: an elbow needs two points`);
    let d = `M${points[0][0]} ${points[0][1]}`;
    for (let i = 1; i < points.length - 1; i += 1) {
      const [px, py] = points[i - 1];
      const [cx, cy] = points[i];
      const [nx, ny] = points[i + 1];
      const inLength = Math.hypot(cx - px, cy - py);
      const outLength = Math.hypot(nx - cx, ny - cy);
      const r = Math.min(radius, inLength / 2, outLength / 2);
      const inX = cx - ((cx - px) / (inLength || 1)) * r;
      const inY = cy - ((cy - py) / (inLength || 1)) * r;
      const outX = cx + ((nx - cx) / (outLength || 1)) * r;
      const outY = cy + ((ny - cy) / (outLength || 1)) * r;
      d += ` L${inX} ${inY} Q${cx} ${cy} ${outX} ${outY}`;
    }
    const [lx, ly] = points[points.length - 1];
    d += ` L${lx} ${ly}`;
    link(d, options);
  };

  /** An arrowhead per link tone, so a head never has to guess its colour from the stroke. */
  const defs = () =>
    [...linkTones]
      .map(
        (name) =>
          `<marker id="${id}-head-${name}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" class="fig-head fig-head--${name}" /></marker>`,
      )
      .join('\n      ');

  /** Text that would run past the canvas; the build turns this into a failure. */
  const overflow = () => {
    const problems = [];
    for (const run of texts) {
      const estimated = estimateWidth(run.value, run.size, run.mono) * 1.08;
      const start =
        run.anchor === 'middle'
          ? run.x - estimated / 2
          : run.anchor === 'end'
            ? run.x - estimated
            : run.x;
      const end = start + estimated;
      if (run.rotate === undefined && (start < 0 || end > width)) {
        problems.push(
          `"${run.value.slice(0, 40)}" spans x=${Math.round(start)}..${Math.round(end)} (canvas 0..${width})`,
        );
      }
    }
    return problems;
  };

  const svg = () => `<svg
  class="figure-svg"
  viewBox="0 0 ${width} ${height}"
  width="${width}"
  height="${height}"
  role="img"
  aria-labelledby="${id}-title ${id}-desc"
  preserveAspectRatio="xMidYMid meet"
>
  <title id="${id}-title">${escapeText(title)}</title>
  <desc id="${id}-desc">${escapeText(desc)}</desc>
  <defs>
      ${defs()}
  </defs>
${body.map((element) => `  ${element}`).join('\n')}
</svg>`;

  return { id, box, frame, text, lines, textInBox, arrow, elbow, link, svg, overflow };
}

// ---------------------------------------------------------------------------------------
// The figures
// ---------------------------------------------------------------------------------------

/** Getting started: what you write, what the compiler writes, what the app imports. */
function compilePipeline() {
  const f = createFigure({
    id: 'compile-pipeline',
    title: 'The compile pipeline',
    desc:
      'Left to right: your source documents feed a four-stage compiler that extracts, validates, builds the IR and emits the .flamme tree. The generated tree is what the browser runtime imports through the $flamme alias; the app never imports the source.',
    width: 1000,
    height: 410,
  });

  f.text(30, 26, 'SOURCE · WHAT YOU WRITE', { header: true, size: 10.5, tone: 'soft' });
  const source = f.box({ x: 30, y: 40, w: 186, h: 112, tone: 'plain' });
  f.textInBox(source, ['+page.gql / +page.ts', 'Info.gql / info.ts', 'Sprite.vue (fragment)', 'flamme.config.ts'], {
    size: 11.5,
    lineHeight: 18,
    mono: true,
    tone: 'ink',
  });

  f.text(258, 26, 'COMPILER · BUILD TIME', { header: true, size: 10.5, tone: 'soft' });
  const stages = [
    ['extract', '→ Document'],
    ['validate', '→ diagnostics'],
    ['IR', '→ selection + ops'],
    ['emit', '→ .flamme/**'],
  ];
  const stageBoxes = stages.map(([name, output], index) => {
    const stage = f.box({ x: 258 + index * 176, y: 64, w: 152, h: 72, tone: 'accent-2' });
    f.textInBox(stage, [[name, { size: 13, tone: 'strong', weight: 650 }], [output, { mono: true, size: 11, tone: 'soft' }]], {
      anchor: 'middle',
      lineHeight: 19,
    });
    if (index > 0) {
      f.arrow(258 + index * 176 - 24, 100, 258 + index * 176, 100, { tone: 'accent-2' });
    }
    return stage;
  });
  f.arrow(source.right, 96, stageBoxes[0].x, 96, { tone: 'accent-2' });

  const generated = f.box({ x: 560, y: 196, w: 410, h: 150, tone: 'accent' });
  f.text(576, 220, 'GENERATED · .flamme/**', { header: true, size: 10.5, tone: 'accent' });
  f.lines(576, 244, ['artifacts/Info.ts', 'index.ts (barrel + graphql())', 'schema.graphql, manifest.json', 'tsconfig.json ($flamme paths)'], {
    mono: true,
    size: 11.5,
    lineHeight: 19,
    tone: 'ink',
  });
  f.elbow(
    [
      [stageBoxes[3].cx, stageBoxes[3].bottom],
      [stageBoxes[3].cx, generated.y],
    ],
    { tone: 'accent' },
  );

  const runtime = f.box({ x: 30, y: 196, w: 470, h: 150, tone: 'plain' });
  f.text(46, 220, 'RUNTIME (BROWSER)', { header: true, size: 10.5, tone: 'soft' });
  const composables = f.box({ x: 46, y: 234, w: 250, h: 96, tone: 'sunken' });
  f.textInBox(composables, ['createFlamme({ fetch })', 'useQuery(Info, vars)', 'useFragment(key, doc)', 'useMutation(doc)'], {
    mono: true,
    size: 11,
    lineHeight: 19,
    tone: 'ink',
  });
  const cache = f.box({ x: 310, y: 234, w: 174, h: 96, tone: 'sunken' });
  f.textInBox(cache, ['normalized cache', 'records by Type:key', 'subscriptions per read'], {
    size: 11,
    lineHeight: 19,
    tone: 'soft',
  });
  f.arrow(generated.x, 271, runtime.right, 271, { tone: 'accent' });
  f.text(529, 262, '$flamme', { anchor: 'middle', size: 11, mono: true, tone: 'accent' });

  f.text(
    30,
    382,
    'You write the left column; the compiler writes the middle; the app imports the middle.',
    { size: 11.5, tone: 'soft' },
  );

  return f;
}

/** Fragments: the parent's read, the child's fragment and the masked-away field. */
function fragmentMasking() {
  const f = createFigure({
    id: 'fragment-masking',
    title: 'The fragment masking boundary',
    desc:
      'A parent document marks its own fields visible and the fields it spreads from SpriteInfo masked. The child fragment declares sprites.front visible to itself. The parent read returns id, name and a $fragments reference, while sprites is cut from the projection and is undefined at runtime.',
    width: 1000,
    height: 552,
  });

  const parent = f.box({ x: 30, y: 38, w: 420, h: 160, tone: 'plain' });
  f.text(30, 26, 'PARENT DOCUMENT · Info.gql', { header: true, size: 10.5, tone: 'soft' });
  f.lines(
    46,
    70,
    ['query Info {', '  species(id: $id) {', '    id', '    name', '    ...SpriteInfo', '  }', '}'],
    { mono: true, size: 12, lineHeight: 18, tone: 'ink' },
  );
  // The per-field annotations sit in a right-aligned column so the quoted document stays intact.
  f.text(434, 106, 'visible: true', { anchor: 'end', size: 11, mono: true, tone: 'accent-2' });
  f.text(434, 124, 'visible: true', { anchor: 'end', size: 11, mono: true, tone: 'accent-2' });
  f.text(434, 142, 'masked', { anchor: 'end', size: 11, mono: true, tone: 'accent', weight: 650 });

  const child = f.box({ x: 560, y: 38, w: 410, h: 160, tone: 'plain' });
  f.text(560, 26, 'CHILD FRAGMENT · Sprite.vue', { header: true, size: 10.5, tone: 'soft' });
  f.lines(
    576,
    70,
    [
      'fragment SpriteInfo on Species {',
      '  name',
      '  sprites {',
      '    front',
      '  }',
      '}',
    ],
    { mono: true, size: 12, lineHeight: 18, tone: 'ink' },
  );
  f.text(954, 106, 'visible: true', { anchor: 'end', size: 11, mono: true, tone: 'accent-2' });
  f.text(954, 142, 'visible: true', { anchor: 'end', size: 11, mono: true, tone: 'accent-2' });

  // The boundary itself: a dashed rule between the two boxes, plus the spread that crosses it.
  // Its label runs up the rule, because the two box headers already own the space above them.
  f.link('M505 34 L505 198', { tone: 'soft', dash: true, head: false, width: 1.2 });
  f.text(497, 116, 'read-time boundary', {
    anchor: 'middle',
    size: 10.5,
    tone: 'soft',
    rotate: -90,
  });
  f.elbow(
    [
      [parent.cx, parent.bottom],
      [parent.cx, 214],
      [child.cx, 214],
      [child.cx, child.bottom],
    ],
    { tone: 'accent', dash: true },
  );
  f.text(505, 234, 'spread, then masked at read time', {
    anchor: 'middle',
    size: 11,
    mono: true,
    tone: 'accent',
  });

  const read = f.box({ x: 30, y: 250, w: 600, h: 230, tone: 'accent-2' });
  f.text(46, 274, "THE PARENT'S READ · data.species", { header: true, size: 10.5, tone: 'accent-2' });
  f.lines(
    50,
    298,
    [
      '{',
      '  id: 1,',
      '  name: "Bulbasaur",',
      ["  ' $fragments': {", { tone: 'accent-2' }],
      "    SpriteInfo: { parent: 'Species:1', variables: {} }",
      '  },',
      '}',
    ],
    { mono: true, size: 12, lineHeight: 19, tone: 'ink' },
  );
  f.text(614, 356, '← a reference, not data', {
    anchor: 'end',
    size: 11,
    tone: 'accent-2',
  });

  // The masked-away field: a dashed element with a cut through it, because the read never had it.
  f.box({ x: 44, y: 414, w: 572, h: 34, rx: 6, tone: 'danger', dash: true, width: 1.4 });
  f.text(58, 436, 'sprites: undefined', { mono: true, size: 12, tone: 'danger' });
  f.text(600, 436, 'cut from the read by the mask', { anchor: 'end', size: 11, tone: 'danger' });
  f.link('M44 448 L616 414', { tone: 'danger', dash: true, head: false, width: 1.4 });

  const typed = f.box({ x: 660, y: 250, w: 310, h: 104, tone: 'sunken' });
  f.text(676, 274, 'TYPED', { header: true, size: 10.5, tone: 'accent-2' });
  f.lines(676, 298, ["Info$result['species']", '= { id, name } & SpriteInfo$key'], {
    mono: true,
    size: 11.5,
    lineHeight: 18,
    tone: 'ink',
  });

  const runtime = f.box({ x: 660, y: 370, w: 310, h: 110, tone: 'sunken' });
  f.text(676, 394, 'RUNTIME', { header: true, size: 10.5, tone: 'danger' });
  f.lines(
    676,
    418,
    [
      ['data.species.sprites', { tone: 'danger' }],
      ['= undefined', { tone: 'danger' }],
      ['FLM4007 is reserved for this', { size: 11, tone: 'soft' }],
    ],
    { mono: true, size: 11.5, lineHeight: 18 },
  );

  f.text(
    30,
    512,
    'Masking is a read-time projection: the record still holds sprites.front because Info selected it.',
    { size: 11.5, tone: 'soft' },
  );
  f.text(30, 532, "The parent's read just does not project it, which is why reading .sprites is undefined.", {
    size: 11.5,
    tone: 'soft',
  });

  return f;
}

/** Fragments: one masked object handed down one level at a time. */
function nestedFragments() {
  const f = createFigure({
    id: 'nested-fragments',
    title: 'Nested fragments hand off one level at a time',
    desc:
      'The Info query spreads SpeciesPreview, so the generated SpeciesPreview key lists SpeciesPreview and SpriteInfo. The preview component reads its own fields and passes the same object down; the sprite reads sprites.front from it. The $fragments reference on the object carries both entries, so the middle component never resolves the leaf.',
    width: 980,
    height: 470,
  });

  const query = f.box({ x: 40, y: 40, w: 420, h: 110, tone: 'plain' });
  f.text(56, 64, 'INFO · QUERY', { header: true, size: 10.5, tone: 'soft' });
  f.lines(56, 88, ['selects id, name', 'spreads SpeciesPreview'], {
    mono: true,
    size: 11.5,
    lineHeight: 18,
    tone: 'ink',
  });
  f.text(56, 130, 'SpeciesPreview$key = { SpeciesPreview, SpriteInfo }', {
    mono: true,
    size: 11,
    tone: 'accent-2',
  });

  const preview = f.box({ x: 40, y: 196, w: 420, h: 110, tone: 'plain' });
  f.text(56, 220, 'SPECIESPREVIEW.VUE', { header: true, size: 10.5, tone: 'soft' });
  f.lines(56, 244, ['reads name, pokedexNumber', 'passes its own data down unchanged'], {
    mono: true,
    size: 11.5,
    lineHeight: 18,
    tone: 'ink',
  });

  const sprite = f.box({ x: 40, y: 352, w: 420, h: 96, tone: 'plain' });
  f.text(56, 376, 'SPRITE.VUE', { header: true, size: 10.5, tone: 'soft' });
  f.lines(56, 400, ['reads sprites.front'], { mono: true, size: 11.5, lineHeight: 18, tone: 'ink' });

  f.arrow(query.cx, query.bottom, preview.cx, preview.y, { tone: 'accent-2' });
  f.text(query.cx + 14, 178, 'hands the object down', { size: 11, tone: 'soft' });
  f.arrow(preview.cx, preview.bottom, sprite.cx, sprite.y, { tone: 'accent-2' });
  f.text(preview.cx + 14, 334, 'hands the same object down', { size: 11, tone: 'soft' });

  const key = f.box({ x: 530, y: 196, w: 410, h: 252, tone: 'accent-2' });
  f.text(546, 220, " $fragments ON SPECIESPREVIEW'S DATA", {
    header: true,
    size: 10.5,
    tone: 'accent-2',
  });
  f.lines(
    546,
    250,
    [
      '{',
      '  SpeciesPreview: {',
      "    parent: 'Species:1', variables: {} },",
      '  SpriteInfo:     {',
      "    parent: 'Species:1', variables: {} }",
      '}',
    ],
    { mono: true, size: 11.5, lineHeight: 18, tone: 'ink' },
  );
  f.lines(546, 386, ['One masked object satisfies both keys, so the', 'middle component never resolves the leaf.'], {
    size: 11.5,
    lineHeight: 18,
    tone: 'soft',
  });
  f.elbow(
    [
      [query.right, 110],
      [500, 110],
      [500, 240],
      [key.x, 240],
    ],
    { tone: 'accent-2', dash: true, radius: 12 },
  );

  return f;
}

/** Cache: component to composable to store to cache, and the notification back. */
function runtimeFlow() {
  const f = createFigure({
    id: 'runtime-flow',
    title: 'The runtime data flow',
    desc:
      'A component calls useQuery, which reads through the document store into the normalized cache and registers a subscription. A cache write marks the read fields dirty, the store notifies the subscription once per microtask, and useQuery re-reads with the previous snapshot and publishes a shallowRef update. The component re-renders and a child fragment re-reads through its own subscription. A request is issued only on a cache miss.',
    width: 1000,
    height: 500,
  });

  const row = [
    ['SpeciesPanel.vue', 'setup() → render', false],
    ['useQuery(Info, vars)', 'read + subscribe', true],
    ['DocumentStore', 'subscribe(key, selection)', true],
    ['Cache', 'read(selection)', true],
  ].map(([name, sub, mono], index) => {
    const box = f.box({ x: 30 + index * 256, y: 56, w: 196, h: 88, tone: 'plain' });
    f.textInBox(box, [[name, { size: 12.5, tone: 'strong', weight: 650, mono }], [sub, { size: 11, tone: 'soft', mono: true }]], {
      anchor: 'middle',
      lineHeight: 19,
    });
    return box;
  });

  const between = ['reads', 'subscribes', 'reads'];
  row.slice(0, -1).forEach((box, index) => {
    f.arrow(box.right, 100, row[index + 1].x, 100, { tone: 'accent' });
    f.text(box.right + 30, 92, between[index], { anchor: 'middle', size: 10.5, tone: 'soft' });
  });

  const notes = f.box({ x: 30, y: 250, w: 216, h: 100, tone: 'accent', dash: true });
  f.text(46, 274, 'ON A MISS ONLY', { header: true, size: 10.5, tone: 'accent' });
  f.lines(46, 296, ['The client checks the', 'cache for the selection', 'first and sends when', 'nothing answers.'], {
    size: 11,
    lineHeight: 16,
    tone: 'soft',
  });

  const reread = f.box({ x: 286, y: 250, w: 256, h: 100, tone: 'accent-2' });
  f.text(302, 274, 'RE-READ', { header: true, size: 10.5, tone: 'accent-2' });
  f.lines(302, 296, ['re-reads the document', 'selection with the last', 'snapshot as previous'], {
    size: 11,
    lineHeight: 16,
    tone: 'soft',
  });

  const sprite = f.box({ x: 570, y: 250, w: 400, h: 100, tone: 'plain' });
  f.text(586, 274, 'SPRITE.VUE · USEFRAGMENT(KEY, DOC)', {
    header: true,
    size: 10.5,
    tone: 'soft',
  });
  f.lines(586, 296, ['reads through its own subscription:', 'no request, the write already landed', 'in the cache'], {
    size: 11,
    lineHeight: 16,
    tone: 'soft',
  });

  f.elbow(
    [
      [row[3].cx, row[3].bottom],
      [row[3].cx, 224],
      [reread.cx, 224],
      [reread.cx, reread.y],
    ],
    { tone: 'accent-2', radius: 12 },
  );
  f.text(650, 214, 'notify: the write marked these fields dirty (coalesced per microtask)', {
    anchor: 'middle',
    size: 11,
    tone: 'accent-2',
  });
  f.arrow(row[2].cx, row[2].bottom, sprite.cx + 200, sprite.y, { tone: 'accent-2' });

  const panel = f.box({ x: 30, y: 390, w: 430, h: 84, tone: 'sunken' });
  f.textInBox(panel, [['SpeciesPanel.vue re-renders', { size: 12, tone: 'strong', weight: 650 }], ['shallowRef update, identical data keeps its identity', { size: 10.5, tone: 'soft' }]], {
    anchor: 'middle',
    lineHeight: 18,
  });
  const child = f.box({ x: 540, y: 390, w: 430, h: 84, tone: 'sunken' });
  f.textInBox(child, [['Sprite.vue re-reads its fragment', { size: 12, tone: 'strong', weight: 650 }], ['the same masked reference, a new snapshot', { size: 10.5, tone: 'soft' }]], {
    anchor: 'middle',
    lineHeight: 18,
  });
  f.elbow(
    [
      [reread.cx, reread.bottom],
      [reread.cx, 370],
      [panel.cx, 370],
      [panel.cx, panel.y],
    ],
    { tone: 'accent-2', radius: 12 },
  );
  f.arrow(sprite.cx + 200, sprite.bottom, child.cx, child.y, { tone: 'accent-2' });

  return f;
}

/** Router: the navigation guard, the loader, the cache and the mount. */
function routeLoading() {
  const f = createFigure({
    id: 'route-loading',
    title: 'The route-loading sequence',
    desc:
      'A sequence with time running down: a link is pushed, the router resolves the route and runs the generated loader, the loader coerces the route params into variables, subscribes to the document cache read and issues one request, the response is written into the cache, the navigation commits and the page mounts and renders from the cache. Fragment children read from the cache and issue nothing.',
    width: 1020,
    height: 730,
  });

  const lanes = [
    ['YOU · A LINK', 120],
    ['ROUTER', 380],
    ['GENERATED LOADER', 680],
    ['CACHE · NETWORK', 920],
  ];
  for (const [label, cx] of lanes) {
    const head = f.box({ x: cx - 95, y: 26, w: 190, h: 54, tone: 'sunken' });
    f.textInBox(head, [[label, { size: 11, tone: 'strong', weight: 650 }]], {
      anchor: 'middle',
      lineHeight: 16,
    });
    f.link(`M${cx} ${head.bottom} L${cx} 556`, { tone: 'soft', dash: true, head: false, width: 1.2 });
  }
  const [you, router, loader, cache] = lanes.map(([, cx]) => cx);

  // The time axis: the sequence is read downward, so the axis is drawn downward too.
  f.arrow(16, 90, 16, 552, { tone: 'faint' });
  f.text(14, 330, 'time', { size: 10.5, tone: 'faint', rotate: -90, anchor: 'middle' });

  const message = (y, from, to, label, options = {}) => {
    f.arrow(from, y, to, y, options);
    f.text((from + to) / 2, y - 8, label, {
      anchor: 'middle',
      size: 11,
      tone: options.tone === 'accent' ? 'accent' : 'ink',
      mono: options.mono === true,
    });
  };
  const self = (y, text) => {
    f.elbow(
      [
        [loader, y],
        [loader + 36, y],
        [loader + 36, y + 16],
        [loader, y + 16],
      ],
      { tone: 'accent-2', radius: 7 },
    );
    f.text(loader + 44, y + 12, text, { size: 11, tone: 'soft' });
  };

  message(112, you, router, "push('/2')", { tone: 'accent', mono: true });
  f.elbow(
    [
      [router, 152],
      [router + 40, 152],
      [router + 40, 168],
      [router, 168],
    ],
    { tone: 'accent-2', radius: 7 },
  );
  f.text(router + 48, 164, 'resolve the route', { size: 11, tone: 'soft' });
  message(206, router, loader, 'the navigation guard runs the loader', { tone: 'accent' });

  self(246, 'coerce(params) → { id: 2 }');
  self(288, "subscribe to the cache read");

  message(346, loader, cache, 'client.query(Info, { id: 2 })', { tone: 'accent', mono: true });
  f.text((loader + cache) / 2, 366, '1 request (POST)', {
    anchor: 'middle',
    size: 11,
    tone: 'accent',
    weight: 650,
  });
  message(412, cache, loader, 'the response is written into the cache', {
    dash: true,
    tone: 'accent-2',
  });
  f.text((loader + cache) / 2, 432, 'data = cache read', {
    anchor: 'middle',
    size: 11,
    mono: true,
    tone: 'accent-2',
  });

  message(486, loader, router, 'the navigation commits', { dash: true, tone: 'accent-2' });
  message(536, router, you, 'SpeciesPage mounts', { dash: true, tone: 'accent-2' });

  const mounted = f.box({ x: 30, y: 566, w: 960, h: 76, tone: 'accent-2' });
  f.textInBox(mounted, [
    ['usePageQuery() renders from the cache — no request', { size: 12, tone: 'strong', weight: 650 }],
    ['Sprite.vue, SpeciesPreview.vue, MoveBrowser.vue: useFragment(...) → cache hit', { size: 11, mono: true, tone: 'soft' }],
  ], { anchor: 'middle', lineHeight: 19 });

  f.text(
    30,
    668,
    'A second navigation aborts the first request (context.signal); back/forward re-render from the cache.',
    { size: 11.5, tone: 'soft' },
  );
  f.text(30, 688, 'Fragment children issue nothing: their data is already in the cache.', {
    size: 11.5,
    tone: 'soft',
  });
  f.text(30, 708, 'src/pages/** is the route table: the generator writes this record, its params and its loader.', {
    size: 11.5,
    tone: 'soft',
  });

  return f;
}

/** Agents and CI: the scriptable surfaces and the exit codes. */
function scriptableSurfaces() {
  const f = createFigure({
    id: 'scriptable-surfaces',
    title: 'Where the scriptable surfaces come from',
    desc:
      'The config and the source tree go into one entry point, generate with check mode, which writes nothing in check mode and fans out to diagnostics, the manifest document index and the compiled artifact modules. The exit code is the contract: 0 ok, 1 compile error, 2 config or usage, 3 schema load, 4 internal.',
    width: 980,
    height: 440,
  });

  f.text(30, 50, 'YOUR PROJECT', { header: true, size: 10.5, tone: 'soft' });
  const project = f.box({ x: 30, y: 60, w: 250, h: 80, tone: 'plain' });
  f.textInBox(project, ['flamme.config.ts', 'src/**'], {
    mono: true,
    size: 12,
    lineHeight: 20,
    tone: 'ink',
  });
  f.arrow(project.right, 100, 330, 100, { tone: 'accent' });
  f.text(305, 92, 'run', { anchor: 'middle', size: 10.5, tone: 'soft' });

  f.text(330, 34, 'THE COMPILER', { header: true, size: 10.5, tone: 'soft' });
  const generate = f.box({ x: 330, y: 44, w: 320, h: 112, tone: 'accent' });
  f.textInBox(generate, [
    ['generate(config, { check })', { mono: true, size: 12, tone: 'strong', weight: 650 }],
    ['one entry point', { size: 11, tone: 'soft' }],
    ['writes nothing in check mode', { size: 11, tone: 'soft' }],
  ], { anchor: 'middle', lineHeight: 20 });

  const outputs = [
    ['diagnostics[]', ['file:line:col  FLMxxxx  message', '{ file, line, column, code }', '(--json, planned)']],
    ['.flamme/manifest.json', ['the document index', 'an agent can read', ['ids are sha256(raw)', { tone: 'accent-2' }]]],
    ['.flamme/artifacts/*.ts', ['the selection each', 'document compiled to', 'typed modules']],
  ].map(([name, lines], index) => {
    const box = f.box({ x: 30 + index * 320, y: 206, w: 280, h: 104, tone: 'sunken' });
    f.text(box.cx, 230, name, { anchor: 'middle', size: 12, mono: true, tone: 'strong', weight: 650 });
    f.lines(box.x + 16, 254, lines, { size: 10.5, lineHeight: 16, tone: 'soft', mono: true });
    return box;
  });

  // One entry point fans out to three surfaces: a bus keeps the three arrows from crossing.
  f.elbow(
    [
      [generate.cx, generate.bottom],
      [generate.cx, 186],
    ],
    { tone: 'accent', radius: 8, head: false },
  );
  f.link(`M${outputs[0].cx} 186 L${outputs[2].cx} 186`, { tone: 'accent', head: false });
  for (const output of outputs) {
    f.arrow(output.cx, 186, output.cx, output.y, { tone: 'accent' });
  }

  const exit = f.box({ x: 30, y: 344, w: 920, h: 56, tone: 'accent-2' });
  f.textInBox(exit, ['exit code  0 ok  ·  1 compile error  ·  2 config/usage  ·  3 schema load  ·  4 internal'], {
    anchor: 'middle',
    lineHeight: 18,
    mono: true,
    size: 12,
    tone: 'ink',
  });
  for (const output of outputs) {
    f.arrow(output.cx, output.bottom, output.cx, exit.y, { tone: 'accent-2' });
  }

  f.text(
    30,
    426,
    'Everything an editor shows has a non-interactive equivalent here: a file tree and an exit code.',
    { size: 11.5, tone: 'soft' },
  );

  return f;
}

/**
 * Composition: the page query and its spreads become one operation, one request, one cache write.
 *
 * This is the answer to the question the other figures leave implicit. `fragment-masking` draws the
 * boundary from the parent's read, and `nested-fragments` draws the handoff from a middle component
 * down; neither says what leaves the machine. The drawing here is deliberately four bands: what the
 * reader writes (one document plus one fragment per component), what the compiler emits (one
 * artifact, whose `raw` is the operation with the fragment definitions appended and whose `selection`
 * has the spread fields inlined), the single POST, and the three reads that follow it with nothing
 * on the wire.
 */
function oneOperation() {
  const f = createFigure({
    id: 'one-operation',
    title: 'One operation, three spreads, one request',
    desc:
      'A page query spreads three component fragments and each component owns one fragment in its own file. The compiler emits one artifact for the page operation: its raw is the operation followed by the three fragment definitions, printed in name order, and its selection inlines each spread at the position it was written, with every field the spread contributed marked visible false and one fragments marker entry per spread. A single POST carries that whole document. The response is written once into the normalized cache. Each component then reads its own fields from the record through useFragment, with no further request.',
    width: 1000,
    height: 566,
  });

  // What the reader writes. The page document is one file; each fragment is declared in the
  // component that reads it, and nothing imports one from the other.
  f.frame({ x: 20, y: 34, w: 960, h: 176, label: 'WHAT YOU WRITE' });

  f.box({ x: 40, y: 64, w: 440, h: 140, tone: 'plain' });
  f.text(56, 88, 'src/pages/[id]/+page.gql', { size: 11, tone: 'strong', mono: true, weight: 650 });
  f.lines(
    56,
    108,
    [
      'query Info($id: Int!) {',
      '  species(id: $id) {',
      '    ...SpriteInfo',
      '    ...MoveDisplay',
      '    ...TypeBadges',
      '  }',
      '}',
    ],
    { size: 11, lineHeight: 14, tone: 'ink', mono: true },
  );

  f.box({ x: 520, y: 64, w: 440, h: 140, tone: 'plain' });
  f.text(536, 88, 'Sprite.vue  MoveList.vue  Types.vue', {
    size: 11,
    tone: 'strong',
    mono: true,
    weight: 650,
  });
  f.lines(
    536,
    108,
    [
      'fragment SpriteInfo on Species {',
      '  name',
      '  sprites { front }',
      '}',
      'one fragment in the component that',
      'reads it; nothing is imported',
    ],
    { size: 11, lineHeight: 14, tone: 'ink', mono: true },
  );

  f.arrow(500, 210, 500, 252, { tone: 'accent' });
  f.text(516, 236, 'the compiler puts them back together', { size: 10.5, tone: 'soft' });

  // What the compiler emits: ONE artifact for the page operation. The two halves are the two keys
  // the runtime reads, `raw` for the wire and `selection` for the cache.
  f.frame({
    x: 20,
    y: 252,
    w: 960,
    h: 176,
    label: 'WHAT THE COMPILER EMITS · ONE ARTIFACT FOR THE PAGE OPERATION',
    tone: 'accent',
  });

  f.box({ x: 40, y: 282, w: 440, h: 128, tone: 'accent' });
  f.text(56, 304, 'raw', { size: 10.5, tone: 'accent', mono: true, header: true });
  f.lines(
    56,
    328,
    [
      'query Info($id: Int!) { ... }',
      'fragment MoveDisplay on SpeciesMove',
      'fragment SpriteInfo on Species',
      'fragment TypeBadges on Species',
    ],
    { size: 10.5, lineHeight: 16, tone: 'ink', mono: true },
  );
  f.text(56, 404, 'one document, printed in name order', { size: 10.5, tone: 'soft' });

  f.box({ x: 520, y: 282, w: 440, h: 128, tone: 'accent-2' });
  f.text(536, 304, 'selection', { size: 10.5, tone: 'accent-2', mono: true, header: true });
  f.lines(
    536,
    328,
    [
      'the spread fields inlined where the',
      'spread was written, every one of them',
      'visible: false, plus one  $fragments',
      'entry per spread for the child to read',
    ],
    { size: 10.5, lineHeight: 16, tone: 'ink' },
  );

  f.arrow(175, 428, 175, 466, { tone: 'accent' });
  f.text(192, 452, 'one POST for the whole document, not four', { size: 10.5, tone: 'soft' });

  // The runtime: one request, one write, and the reads that need no request of their own.
  f.box({ x: 30, y: 466, w: 290, h: 80, tone: 'accent' });
  f.text(46, 490, 'ONE REQUEST', { size: 10.5, tone: 'accent', mono: true, header: true });
  f.lines(46, 512, ['POST /graphql: the page document,', 'fragment definitions included'], {
    size: 10.5,
    lineHeight: 16,
    tone: 'ink',
  });

  f.arrow(320, 506, 370, 506, { tone: 'accent' });

  f.box({ x: 370, y: 466, w: 290, h: 80, tone: 'accent-2' });
  f.text(386, 490, 'ONE CACHE WRITE', { size: 10.5, tone: 'accent-2', mono: true, header: true });
  f.lines(386, 512, ['Species:1 and the root record,', 'every selected field on them'], {
    size: 10.5,
    lineHeight: 16,
    tone: 'ink',
  });

  f.arrow(660, 506, 710, 506, { tone: 'accent-2' });

  f.box({ x: 710, y: 466, w: 260, h: 80, tone: 'plain' });
  f.text(726, 490, 'THREE READS', { size: 10.5, tone: 'strong', mono: true, header: true });
  f.lines(726, 512, ['one useFragment per component,', 'zero further requests'], {
    size: 10.5,
    lineHeight: 16,
    tone: 'ink',
  });

  return f;
}

const BUILDERS = new Map([
  ['compile-pipeline', compilePipeline],
  ['fragment-masking', fragmentMasking],
  ['nested-fragments', nestedFragments],
  ['one-operation', oneOperation],
  ['runtime-flow', runtimeFlow],
  ['route-loading', routeLoading],
  ['scriptable-surfaces', scriptableSurfaces],
]);

/**
 * Renders one figure to inline SVG.
 *
 * Throws on an unknown name rather than emitting an empty figure, so a typo in a `::: diagram`
 * body fails `pnpm docs:site` with the list of names that do exist.
 */
export function renderFigure(name) {
  const build = BUILDERS.get(name);
  if (build === undefined) {
    throw new Error(
      `unknown figure ${JSON.stringify(name)}; known figures: ${FIGURE_NAMES.join(', ')}`,
    );
  }
  const figure = build();
  const overflow = figure.overflow();
  if (overflow.length > 0) {
    throw new Error(`figure ${name} draws outside its canvas: ${overflow.join('; ')}`);
  }
  return figure.svg();
}
