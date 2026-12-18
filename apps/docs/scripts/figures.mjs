/** Diagram nodes use grid coordinates in the wide and compact layouts. Links join the box edges. */
const figures = new Map([
  [
    'compile-pipeline',
    {
      title: 'The compile pipeline',
      desc: 'The four compiler stages turn source documents into typed artifacts. The browser imports those artifacts through $flamme.',
      nodes: [
        ['Source files', '.gql + .vue', 0, 0, 0, 0],
        ['Extract', 'Documents', 1, 0, 1, 0],
        ['Validate', 'Schema + rules', 2, 0, 1, 1],
        ['Build IR', 'Selection tree', 2, 1, 0, 1],
        ['Emit', '.flamme/', 1, 1, 0, 2],
        ['Vue runtime', '$flamme', 0, 1, 1, 2],
      ],
    },
  ],
  [
    'fragment-masking',
    {
      title: 'The masking boundary',
      desc: 'The parent sees its own id and a fragment reference. Only the SpriteInfo fragment selects the sprite image.',
      nodes: [
        ['Species:1', 'Cache record', 0, 0.5, 0.5, 0],
        ['Parent query', 'Info', 1, 0, 0, 1],
        ['Parent reads', 'id + $fragments', 2, 0, 0, 2],
        ['Child fragment', 'SpriteInfo', 1, 1, 1, 1],
        ['Child reads', 'sprites.front', 2, 1, 1, 2],
      ],
      links: [
        [0, 1],
        [1, 2],
        [0, 3],
        [3, 4],
      ],
    },
  ],
  [
    'nested-fragments',
    {
      title: 'Nested fragment references',
      desc: 'Info passes a masked object to the preview. The preview forwards the same object to Sprite, which reads the sprite field.',
      nodes: [
        ['Info query', 'Spread preview', 0, 0, 0, 0],
        ['SpeciesPreview', 'Read name', 1, 0, 1, 0],
        ['Forward key', 'Same object', 1, 1, 1, 1],
        ['SpriteInfo', 'Read image', 0, 1, 0, 1],
      ],
    },
  ],
  [
    'one-operation',
    {
      title: 'One operation, three spreads',
      desc: 'The three spreads compile into one page operation. A single response populates the cache for all three fragment readers.',
      nodes: [
        ['Sprite', 'SpriteInfo', 0, 0, 0, 0],
        ['Moves', 'MoveDisplay', 0, 1, 0, 1],
        ['Types', 'TypeBadges', 0, 2, 0, 2],
        ['Info query', 'One request', 1, 1, 1, 1],
        ['Cache write', 'Species:1', 2, 1, 1, 2],
        ['Three reads', 'No refetch', 2, 2, 1, 3],
      ],
      links: [
        [0, 3],
        [1, 3],
        [2, 3],
        [3, 4],
        [4, 5],
      ],
    },
  ],
  [
    'runtime-flow',
    {
      title: 'The runtime data flow',
      desc: 'useQuery subscribes through the document store. Only a cache miss needs a request. A write notifies the subscribed query and fragment together.',
      nodes: [
        ['useQuery', 'Read + subscribe', 0, 0, 0, 0],
        ['DocumentStore', 'Track fields', 1, 0, 1, 0],
        ['Cache', 'Fetch on miss', 2, 0, 1, 1],
        ['Cache write', 'Notify readers', 2, 1.5, 0.5, 2],
        ['SpeciesPanel', 'Refresh query', 0, 1, 0, 3],
        ['Sprite', 'Refresh fragment', 0, 2, 1, 3],
      ],
      links: [
        [0, 1],
        [1, 2],
        [2, 3],
        [3, 4],
        [3, 5],
      ],
    },
  ],
  [
    'route-loading',
    {
      title: 'Loading a route',
      desc: 'A navigation runs the generated loader before mount. The loader binds route variables and fills the cache. Children read their own fragments locally.',
      nodes: [
        ['Open link', '/species/2', 0, 0, 0, 0],
        ['Route loader', 'Bind id = 2', 1, 0, 1, 0],
        ['Run query', 'One request', 2, 0, 1, 1],
        ['Write cache', 'Species:2', 2, 1, 0, 1],
        ['Mount page', 'usePageQuery', 1, 1, 0, 2],
        ['Read fragments', 'No refetch', 0, 1, 1, 2],
      ],
    },
  ],
  [
    'scriptable-surfaces',
    {
      title: 'The compiler in CI',
      desc: 'Check returns diagnostics and an exit code without writing files. Generate writes a manifest and typed artifacts.',
      nodes: [
        ['Project', 'Config + source', 0, 0.5, 0.5, 0],
        ['flamme check', 'Read only', 1, 0, 0, 1],
        ['Diagnostics', 'JSON + exit code', 2, 0, 0, 2],
        ['flamme generate', 'Write files', 1, 1, 1, 1],
        ['Output', 'Types + manifest', 2, 1, 1, 2],
      ],
      links: [
        [0, 1],
        [1, 2],
        [0, 3],
        [3, 4],
      ],
    },
  ],
]);

export const FIGURE_NAMES = [...figures.keys()];
const width = 206;
const height = 84;
const margin = 12;
const stepX = width + 54;
const stepY = height + 48;

function label(value, baseline, size, kind) {
  const advance = value.length * size * (kind === 'detail' ? 0.64 : 0.63);
  if (advance > width - 26 || baseline - size < 10 || baseline + size / 3 > height - 10) {
    throw new Error(`Diagram label exceeds its padded box: ${value}`);
  }
  return `<text class="fig-${kind}" x="${width / 2}" y="${baseline}" text-anchor="middle" font-size="${size}">${value}</text>`;
}

function node({ x, y, title, detail }) {
  return `<g class="fig-node" transform="translate(${x} ${y})">
    <rect class="fig-shadow" y="4" width="${width}" height="${height}" rx="12"/>
    <rect class="fig-box" width="${width}" height="${height}" rx="12"/>
    <path class="fig-rim" d="M14 0H${width - 14}"/>
    <circle class="fig-light" cx="${width / 2}" r="3"/>
    ${label(title, 37, 18, 'title')}
    ${label(detail, 62, 15, 'detail')}
  </g>`;
}

function link(from, to, vertical, i) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const down = !dx || (dy && vertical);
  const direction = Math.sign(down ? dy : dx);
  const sx = from.x + width / 2 + (down ? 0 : (direction * width) / 2);
  const sy = from.y + height / 2 + (down ? (direction * height) / 2 : 0);
  const ex = to.x + width / 2 - (down ? 0 : direction * (width / 2 + 7));
  const ey = to.y + height / 2 - (down ? direction * (height / 2 + 7) : 0);
  const midX = (sx + ex) / 2;
  const midY = (sy + ey) / 2;
  const curve = down ? `${sx} ${midY} ${ex} ${midY}` : `${midX} ${sy} ${midX} ${ey}`;
  const path = `M${sx} ${sy}C${curve} ${ex} ${ey}`;
  return `<g class="fig-wire">
    <path class="fig-link" d="${path}"/>
    <path class="fig-pulse" pathLength="100" style="animation-delay:${i * 0.18}s" d="${path}"/>
    <path transform="translate(${ex} ${ey}) rotate(${(down ? 90 : 0) + (direction < 0 ? 180 : 0)})" d="M-7 -5L0 0L-7 5"/>
  </g>`;
}

function draw(name, figure, compact) {
  const nodes = figure.nodes.map(([title, detail, x, y, u, v]) => ({
    x: margin + (compact ? u : x) * stepX,
    y: margin + (compact ? v : y) * stepY,
    title,
    detail,
  }));
  const w = Math.max(...nodes.map((p) => p.x)) + width + margin;
  const h = Math.max(...nodes.map((p) => p.y)) + height + margin;
  const links = figure.links ?? nodes.slice(1).map((_, i) => [i, i + 1]);
  const mode = compact ? 'compact' : 'wide';
  return `<svg class="figure-svg fig-${mode}" data-figure="${name}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${figure.title}">
    <title>${figure.title}</title>
    <desc>${figure.desc}</desc>
    ${links.map(([a, b], i) => link(nodes[a], nodes[b], compact && name !== 'one-operation', i)).join('')}
    ${nodes.map(node).join('')}
  </svg>`;
}

export function renderFigure(name) {
  const figure = figures.get(name);
  if (!figure)
    throw new Error(
      `unknown figure ${JSON.stringify(name)}; known figures: ${FIGURE_NAMES.join(', ')}`,
    );
  return draw(name, figure, false) + draw(name, figure, true);
}
