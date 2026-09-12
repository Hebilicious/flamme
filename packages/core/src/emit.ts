/**
 * The emitter (`spec/spec.md` §3.3, §3.4, §4.7): one `.ts` module per artifact,
 * byte-compatible with the worked examples, plus the rest of the generated tree.
 *
 * The artifact literal is written by a small layout printer rather than
 * `JSON.stringify` because the golden files specify 4-space indentation, a blank
 * line between map entries and next to selected sections, and a template literal
 * for `raw`.
 */

import { Kind, parseType, type TypeNode } from 'graphql';

import type {
  DeferredSpec,
  FieldSpec,
  FragmentSpec,
  GraphQLValue,
  InputObject,
  SubscriptionSelection,
} from './contract.js';
import { BUILT_IN_SCALARS, type ResolvedConfig } from './config.js';
import { compareNames, isIdentifier, isUsableDocumentName } from './naming.js';
void isUsableDocumentName;
import { SCHEMA_DIRECTIVE_DEFINITIONS, type SchemaIndex } from './schema.js';
import { isInjectedTypename, type IrDocument } from './ir.js';
import { emitPropsModule, type FragmentPropSpec } from './props.js';
import {
  PERSISTED_ID_RULE,
  PERSISTED_MANIFEST_FILE,
  emitPersistedManifest,
  persistedIdMap,
} from './persisted.js';

/** Compiler version stamped into `manifest.json` and `runtime/index.ts`. */
export const COMPILER_VERSION = '0.0.0';
/** Runtime version stamped into `manifest.json` and `runtime/index.ts`. */
export const RUNTIME_VERSION = '0.0.0';

// ---------------------------------------------------------------------------
// Literal printer
// ---------------------------------------------------------------------------

type Lit =
  | { readonly kind: 'raw'; readonly text: string }
  | { readonly kind: 'str'; readonly value: string }
  | { readonly kind: 'num'; readonly value: number }
  | { readonly kind: 'bool'; readonly value: boolean }
  | { readonly kind: 'obj'; readonly entries: readonly LitEntry[] }
  | { readonly kind: 'arr'; readonly items: readonly Lit[] };

interface LitEntry {
  readonly key: string;
  readonly value: Lit;
  /** Emit a blank line before this entry (unless it is the first of its object). */
  readonly sep?: boolean;
}

const raw = (text: string): Lit => ({ kind: 'raw', text });
const str = (value: string): Lit => ({ kind: 'str', value });
const obj = (entries: readonly LitEntry[]): Lit => ({ kind: 'obj', entries });
const arr = (items: readonly Lit[]): Lit => ({ kind: 'arr', items });

const INDENT = '    ';

function serialize(lit: Lit, depth: number): string {
  switch (lit.kind) {
    case 'raw':
      return lit.text;
    case 'str':
      return JSON.stringify(lit.value);
    case 'num':
      return String(lit.value);
    case 'bool':
      return String(lit.value);
    case 'arr':
      if (lit.items.length === 0) {
        return '[]';
      }
      if (lit.items.every((item) => item.kind !== 'obj' && item.kind !== 'arr')) {
        return `[${lit.items.map((item) => serialize(item, depth)).join(', ')}]`;
      }
      return `[\n${lit.items
        .map((item) => `${INDENT.repeat(depth + 1)}${serialize(item, depth + 1)},`)
        .join('\n')}\n${INDENT.repeat(depth)}]`;
    default: {
      const exhaustive: never = lit;
      return exhaustive;
    }
    case 'obj': {
      if (lit.entries.length === 0) {
        return '{}';
      }
      const lines: string[] = [];
      lit.entries.forEach((entry, index) => {
        if (index > 0 && entry.sep === true) {
          lines.push('');
        }
        lines.push(`${INDENT.repeat(depth + 1)}${JSON.stringify(entry.key)}: ${serialize(entry.value, depth + 1)},`);
      });
      return `{\n${lines.join('\n')}\n${INDENT.repeat(depth)}}`;
    }
  }
}

function literalToText(value: unknown, depth: number): Lit {
  if (typeof value === 'string') {
    return str(value);
  }
  if (typeof value === 'number') {
    return num(value);
  }
  if (typeof value === 'boolean') {
    return bool(value);
  }
  if (value === null || value === undefined) {
    return raw('null');
  }
  if (Array.isArray(value)) {
    return arr(value.map((item) => literalToText(item, depth)));
  }
  if (!isRecord(value)) {
    return raw('null');
  }
  return obj(
    Object.entries(value).map(([key, entry]) => ({
      key,
      value: literalToText(entry, depth + 1),
    })),
  );
}

/** True for a plain object, the only shape `literalToText` recurses into. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

const num = (value: number): Lit => ({ kind: 'num', value });
const bool = (value: boolean): Lit => ({ kind: 'bool', value });

/** A GraphQL value in the artifact's flat encoding (§3.2). */
function graphqlValueLit(value: GraphQLValue): Lit {
  switch (value.kind) {
    case 'Variable':
      return obj([
        { key: 'kind', value: str('Variable') },
        { key: 'name', value: str(value.name) },
      ]);
    case 'BooleanValue':
      return obj([
        { key: 'kind', value: str('BooleanValue') },
        { key: 'value', value: bool(value.value) },
      ]);
    case 'NullValue':
      return obj([{ key: 'kind', value: str('NullValue') }]);
    case 'ListValue':
      return obj([
        { key: 'kind', value: str('ListValue') },
        { key: 'values', value: arr(value.values.map(graphqlValueLit)) },
      ]);
    case 'ObjectValue':
      return obj([
        { key: 'kind', value: str('ObjectValue') },
        {
          key: 'fields',
          value: obj(
            Object.entries(value.fields)
              .toSorted(([a], [b]) => compareNames(a, b))
              .map(([name, entry]) => ({ key: name, value: graphqlValueLit(entry) })),
          ),
        },
      ]);
    default:
      return obj([
        { key: 'kind', value: str(value.kind) },
        { key: 'value', value: str(value.value) },
      ]);
  }
}

function selectionLit(selection: SubscriptionSelection): Lit {
  const fields = Object.entries(selection.fields ?? {}).toSorted(([a], [b]) => compareNames(a, b));
  const fragments = Object.entries(selection.fragments ?? {}).toSorted(([a], [b]) =>
    compareNames(a, b),
  );
  const entries: LitEntry[] = [
    {
      key: 'fields',
      value: obj(
        fields.map(([name, field], index) =>
          index === 0
            ? { key: name, value: fieldLit(field) }
            : { key: name, value: fieldLit(field), sep: true },
        ),
      ),
    },
  ];
  if (fragments.length > 0) {
    entries.push({
      key: 'fragments',
      sep: true,
      value: obj(
        fragments.map(([name, fragment], index) =>
          index === 0
            ? { key: name, value: fragmentLit(fragment) }
            : { key: name, value: fragmentLit(fragment), sep: true },
        ),
      ),
    });
  }
  return obj(entries);
}

function fragmentLit(spec: FragmentSpec): Lit {
  const entries: LitEntry[] = [
    {
      key: 'arguments',
      value: obj(
        Object.entries(spec.arguments)
          .toSorted(([a], [b]) => compareNames(a, b))
          .map(([name, entry]) => ({ key: name, value: graphqlValueLit(entry) })),
      ),
    },
  ];
  if (spec.loading === true) {
    entries.push({ key: 'loading', value: bool(true) });
  }
  if (spec.when !== undefined && spec.when.length > 0) {
    entries.push({
      key: 'when',
      value: arr(
        spec.when.map((condition) =>
          obj([
            { key: 'variable', value: str(condition.variable) },
            { key: 'polarity', value: bool(condition.polarity) },
          ]),
        ),
      ),
    });
  }
  if (spec.defer !== undefined) {
    entries.push({ key: 'defer', value: deferredLit(spec.defer), sep: true });
  }
  return obj(entries);
}

function fieldLit(spec: FieldSpec): Lit {
  const entries: LitEntry[] = [
    { key: 'type', value: str(spec.type) },
    { key: 'modifiers', value: str(spec.modifiers) },
    { key: 'keyRaw', value: str(spec.keyRaw) },
  ];
  if (spec.nullable !== undefined) {
    entries.push({ key: 'nullable', value: bool(spec.nullable) });
  }
  if (spec.required === true) {
    entries.push({ key: 'required', value: bool(true) });
  }
  if (spec.abstractHasRequired === true) {
    entries.push({ key: 'abstractHasRequired', value: bool(true) });
  }
  const earlyLoading = spec.loading !== undefined && spec.loading.list !== undefined;
  if (spec.selection !== undefined && !earlyLoading) {
    entries.push({ key: 'selection', value: selectionLit(spec.selection), sep: true });
  }
  if (spec.loading !== undefined) {
    entries.push({
      key: 'loading',
      sep: spec.selection !== undefined && !earlyLoading,
      value: obj([
        { key: 'kind', value: str(spec.loading.kind) },
        ...(spec.loading.list === undefined
          ? []
          : [
              {
                key: 'list',
                value: obj([
                  { key: 'depth', value: num(spec.loading.list.depth) },
                  { key: 'count', value: num(spec.loading.list.count) },
                ]),
              },
            ]),
      ]),
    });
  }
  if (!isInjectedTypename(spec)) {
    entries.push({ key: 'visible', value: bool(spec.visible === true) });
  }
  if (spec.selection !== undefined && earlyLoading) {
    entries.push({ key: 'selection', value: selectionLit(spec.selection), sep: true });
  }
  if (spec.list !== undefined) {
    entries.push({
      key: 'list',
      value: obj([
        { key: 'name', value: str(spec.list.name) },
        { key: 'connection', value: bool(spec.list.connection) },
        { key: 'type', value: str(spec.list.type) },
      ]),
    });
  }
  if (spec.filters !== undefined) {
    entries.push({
      key: 'filters',
      value: obj(
        Object.entries(spec.filters)
          .toSorted(([a], [b]) => compareNames(a, b))
          .map(([name, entry]) => ({ key: name, value: graphqlValueLit(entry) })),
      ),
    });
  }
  if (spec.defer !== undefined) {
    entries.push({ key: 'defer', value: deferredLit(spec.defer), sep: true });
  }
  if (spec.pagination !== undefined) {
    const pagination = spec.pagination;
    entries.push({
      key: 'pagination',
      value: obj([
        { key: 'path', value: arr(pagination.path.map((part) => str(part))) },
        { key: 'method', value: str(pagination.method) },
        { key: 'mode', value: str(pagination.mode) },
        { key: 'pageSize', value: num(pagination.pageSize) },
        { key: 'embedded', value: bool(pagination.embedded) },
        { key: 'targetType', value: str(pagination.targetType) },
        { key: 'paginated', value: bool(pagination.paginated) },
        { key: 'direction', value: str(pagination.direction) },
        { key: 'supportsForward', value: bool(pagination.supportsForward) },
        { key: 'supportsBackward', value: bool(pagination.supportsBackward) },
        ...(pagination.cursorType === undefined
          ? []
          : [{ key: 'cursorType', value: str(pagination.cursorType) }]),
      ]),
    });
  }
  if (spec.updates !== undefined) {
    entries.push({ key: 'updates', value: arr(spec.updates.map((entry) => str(entry))) });
  }
  if (spec.directives !== undefined && spec.directives.length > 0) {
    entries.push({
      key: 'directives',
      value: arr(
        spec.directives.map((directive) =>
          obj([
            { key: 'name', value: str(directive.name) },
            {
              key: 'arguments',
              value: obj(
                Object.entries(directive.arguments)
                  .toSorted(([a], [b]) => compareNames(a, b))
                  .map(([name, entry]) => ({ key: name, value: graphqlValueLit(entry) })),
              ),
            },
          ]),
        ),
      ),
    });
  }
  if (spec.operations !== undefined && spec.operations.length > 0) {
    entries.push({
      key: 'operations',
      value: arr(
        spec.operations.map((operation) =>
          obj([
            { key: 'action', value: str(operation.action) },
            { key: 'list', value: str(operation.list) },
            ...(operation.position === undefined
              ? []
              : [{ key: 'position', value: str(operation.position) }]),
            ...(operation.target === undefined ? [] : [{ key: 'target', value: str(operation.target) }]),
          ]),
        ),
      ),
    });
  }
  return obj(entries);
}

function inputLit(input: InputObject): Lit {
  return obj([
    {
      key: 'fields',
      value: obj(
        Object.entries(input.fields)
          .toSorted(([a], [b]) => compareNames(a, b))
          .map(([name, type]) => ({ key: name, value: str(type) })),
      ),
    },
    {
      key: 'types',
      sep: true,
      value: obj(
        Object.entries(input.types)
          .toSorted(([a], [b]) => compareNames(a, b))
          .map(([name, fields]) => ({
            key: name,
            value: obj(
              Object.entries(fields)
                .toSorted(([a], [b]) => compareNames(a, b))
                .map(([field, type]) => ({ key: field, value: str(type) })),
            ),
          })),
      ),
    },
    {
      key: 'defaults',
      sep: true,
      value: obj(
        Object.keys(input.defaults)
          .toSorted()
          .map((name) => ({ key: name, value: literalToText(input.defaults[name], 3) })),
      ),
    },
    { key: 'runtimeScalars', sep: true, value: obj([]) },
  ]);
}

/** One artifact module, byte-compatible with §3.3/§3.4. */
export function emitArtifact(
  document: IrDocument,
  schema: SchemaIndex,
  config: ResolvedConfig,
): string {
  const name = document.name;
  const isFragment = document.kind === 'fragment';

  const typeContext: TypeContext = { schema, config, document };

  // Render the type blocks first: the import line depends on which runtime types
  // the file actually references (ruling: artifacts import what they use).
  const blocks: string[] = [];
  const keyBlock = isFragment
    ? [
        '/**',
        ' * The masked marker a parent must carry to hand this fragment to a child. A plain object shape',
        ' * (no conditional/mapped type) because `defineProps<...>()` resolves through a fixed node set',
        ' * (§8.4, §8.9), and a `FragmentReference` payload rather than gql.tada\'s all-optional brand, so',
        ' * `{}` and a raw unmasked object are both rejected.',
        ' */',
        `export type ${name}$key = {`,
        '\treadonly " $fragments": {',
        ...keyRefs(document).map((ref) => `\t\treadonly ${ref}: FragmentRef;`),
        '\t};',
        '};',
        '',
        "/** The fragment's own view: what the component that declares it may read. */",
      ].join('\n')
    : '';
  const dataBlock = isFragment
    ? `export type ${name}$data = ${renderType(document.selection, document.rootType, 'data', typeContext, 0, true)};`
    : '';
  const handleBlock = isFragment
    ? `export type ${name} = Artifact<'fragment', ${name}$data, never, ${name}$key>`
    : `export type ${name} = Artifact<'${document.kind}', ${name}$result, ${name}$input, never>`;
  const resultBlock = isFragment
    ? ''
    : `export type ${name}$result = ${resultType(document, typeContext)};`;
  const inputBlock = isFragment ? '' : `export type ${name}$input = ${inputType(document.input, typeContext)};`;
  const unmaskedBlock = isFragment
    ? ''
    : `export type ${name}$unmasked = ${renderType(document.selection, document.rootType, 'unmasked', typeContext, 0, false)};`;
  const optimisticBlock =
    !isFragment && document.kind === 'mutation'
      ? `export type ${name}$optimistic = ${renderType(document.selection, document.rootType, 'optimistic', typeContext, 0, false)};`
      : '';
  const deferredBlock = emitDeferredHelpers(document, name, isFragment);
  blocks.push(
    keyBlock,
    dataBlock,
    resultBlock,
    inputBlock,
    unmaskedBlock,
    optimisticBlock,
    deferredBlock,
    handleBlock,
  );

  const body = blocks.filter((block) => block.length > 0).join('\n\n');
  const imports = emittedImports(body, config, schema.inputTypes);

  const lines: string[] = [
    '// GENERATED by @flamme/core — do not edit.',
    `// source: ${document.source}`,
    ...imports,
    '',
    'const artifact = {',
    ...trimLastComma(serialize(artifactLit(document), 0).split('\n').slice(1, -1)),
    '} as const',
    '',
    `export type ${name}$artifact = typeof artifact`,
    '',
  ];

  if (isFragment) {
    lines.push(
      keyBlock,
      '',
      dataBlock,
      '',
      handleBlock,
      '',
      `const document: ${name} = artifact as unknown as ${name}`,
      '',
      'export default document',
    );
    return `${lines.join('\n')}\n`;
  }

  lines.push(
    `/** Runtime handle for \`${name}\`. This is what a \`.gql\` import or the generated barrel yields. */`,
    handleBlock,
    '',
    resultBlock,
    '',
    inputBlock,
    '',
    unmaskedBlock,
  );
  if (optimisticBlock.length > 0) {
    lines.push('', optimisticBlock);
  }
  if (deferredBlock.length > 0) {
    lines.push('', deferredBlock);
  }
  lines.push('', `const document: ${name} = artifact as unknown as ${name}`, '', 'export default document');
  return `${lines.join('\n')}\n`;
}

/**
 * The `@defer`/`@stream` helpers of one artifact (§7.13).
 *
 * Two predicates per target, modelled on graphql-codegen's `isFragmentReady`/`__meta__.deferredFields`
 * pair: `is<Label>Ready(result)` is the result-status predicate (the label literal is checked by the
 * compiler, so a typo cannot pass), and `has<Label>(value)` proves the fields are present on the
 * object the target lives on, narrowing the optional view the generated types use to the loaded one. The second is only emitted when the document has a type that carries the fields
 * (an inline fragment, or a spread in `$unmasked`); a masked spread keeps them out of every readable
 * type, which is what masking means, and `is<Label>Ready` is the check there.
 */
function emitDeferredHelpers(document: IrDocument, name: string, isFragment: boolean): string {
  const deferred = document.deferred ?? [];
  if (deferred.length === 0) {
    return '';
  }
  const baseType = isFragment ? `${name}$data` : `${name}$unmasked`;
  const used = new Set<string>();
  const blocks: string[] = [];
  for (const spec of deferred) {
    const helper = deferredHelperName(spec.label, used);
    const target = deferredTarget(document, spec);
    const pathType = pathObjectType(baseType, document.selection, target.objectPath);
    const resultTypeName = isFragment ? `${name}$data` : `${name}$result`;
    blocks.push(
      [
        '/**',
        ` * \`true\` once the incremental data for \`@${spec.kind === 'list' ? 'stream' : 'defer'}(label: "${spec.label}")\` has been merged into`,
        ...(spec.kind === 'list'
          ? [
              ' * this result. Until then the list holds the items the server already sent, and',
              ' * `result.hasNext` says whether more of them are on the way.',
            ]
          : [
              " * this result. Until then the target's fields are optional (or, for a masked spread, absent by",
              ' * construction), and `result.hasNext` says whether more patches are still on the way.',
            ]),
        ' */',
        `export function is${helper}Ready(result: QueryResult<${resultTypeName}>): boolean {`,
        `\treturn result.deferred[${JSON.stringify(spec.label)}] === 'ready';`,
        '}',
      ].join('\n'),
    );
    if (target.keys.length === 0) {
      continue;
    }
    const present = target.keys
      .map((key) => `\treadonly ${quoteIfNeeded(key)}: NonNullable<${pathType}[${JSON.stringify(key)}]>;`)
      .join('\n');
    const checks = target.keys
      .map((key) => `value[${JSON.stringify(key)}] !== undefined`)
      .join(' && ');
    blocks.push(
      [
        '/**',
        ` * \`true\` when every key \`@${spec.kind === 'list' ? 'stream' : 'defer'}(label: "${spec.label}")\` delivers is present on the object`,
        ` * at \`${target.objectPath.length === 0 ? '<root>' : target.objectPath.join('.')}\`. Accepts the incremental view (\`Incremental<T>\`, what a`,
        ' * read produces before the patch) and narrows it to the loaded one. Use it on an unmasked read;',
        ` * a masked spread keeps these fields out of the parent's own type, and \`is${helper}Ready\` is the`,
        ' * predicate there.',
        ' */',
        `export function has${helper}(`,
        `\tvalue: Incremental<${pathType}>,\n): value is ${pathType} & {\n${present}\n} {`,
        `\treturn ${checks};`,
        '}',
      ].join('\n'),
    );
  }
  return blocks.join('\n\n');
}

/** The object a target's fields live on and the response keys that arrive with its patch. */
function deferredTarget(
  document: IrDocument,
  spec: DeferredSpec,
): { readonly objectPath: readonly string[]; readonly keys: readonly string[] } {
  if (spec.kind === 'list') {
    const field = spec.path.at(-1);
    return { objectPath: spec.path.slice(0, -1), keys: field === undefined ? [] : [field] };
  }
  const selection = selectionAtPath(document.selection, spec.path);
  const keys: string[] = [];
  for (const [key, field] of Object.entries(selection?.fields ?? {})) {
    if (field.defer?.label === spec.label) {
      keys.push(key);
    }
  }
  return { objectPath: spec.path, keys };
}

/** The selection a response-key path resolves to, or `undefined` when it leaves the tree. */
function selectionAtPath(
  selection: SubscriptionSelection,
  path: readonly string[],
): SubscriptionSelection | undefined {
  let current: SubscriptionSelection | undefined = selection;
  for (const part of path) {
    const field: FieldSpec | undefined = current?.fields?.[part];
    if (field === undefined) {
      return undefined;
    }
    current = field.selection;
  }
  return current;
}

/**
 * The TypeScript type of the object at `path` inside `baseType`, stepping through
 * `NonNullable<…['key']>` and `[number]` for list levels so the expression is valid for a target
 * nested under a list (a deferred fragment inside `evolution_chain`, say).
 */
function pathObjectType(
  baseType: string,
  selection: SubscriptionSelection,
  path: readonly string[],
): string {
  let expression = baseType;
  let current: SubscriptionSelection | undefined = selection;
  for (const part of path) {
    const field: FieldSpec | undefined = current?.fields?.[part];
    expression = `NonNullable<${expression}[${JSON.stringify(part)}]>`;
    if (field !== undefined && field.modifiers.includes(']')) {
      expression = `${expression}[number]`;
    }
    current = field?.selection;
  }
  return expression;
}

/** `evolutionChain` → `EvolutionChain`, `stream_moves` → `StreamMoves`, `0x` → `Defer0x`. */
function deferredHelperName(label: string, used: Set<string>): string {
  const pascal = label
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part.length > 0)
    .map((part) => `${(part[0] ?? '').toUpperCase()}${part.slice(1)}`)
    .join('');
  const base = /^[A-Za-z]/.test(pascal) ? pascal : `Defer${pascal}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base}${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

/**
 * The `import type` lines an artifact needs: the runtime types it references, the
 * generated enum unions and input interfaces (`../graphql/…`), and any configured
 * scalar module (§2.4 rule 3: generated modules import each other by relative path).
 */
export function emittedImports(
  body: string,
  config: ResolvedConfig,
  inputTypes: Readonly<Record<string, unknown>> = {},
): readonly string[] {
  const runtime = ['Artifact'];
  if (body.includes('FragmentRef')) {
    runtime.push('FragmentRef');
  }
  if (body.includes('LoadingType')) {
    runtime.push('LoadingType');
  }
  if (/\bIncremental</.test(body)) {
    runtime.push('Incremental');
  }
  if (/\bQueryResult</.test(body)) {
    runtime.push('QueryResult');
  }
  const lines = [`import type { ${runtime.join(', ')} } from '@flamme/runtime'`];
  const enums = [...body.matchAll(/\b(\w+)\$options\b/g)].map((match) => match[1] ?? '');
  const uniqueEnums = [...new Set(enums)].toSorted();
  if (uniqueEnums.length > 0) {
    lines.push(
      `import type { ${uniqueEnums.map((entry) => `${entry}$options`).join(', ')} } from '../graphql/enums'`,
    );
  }
  const scalars = Object.values(config.scalars)
    .filter((scalar) => scalar.module !== undefined && isIdentifier(scalar.type) && body.includes(scalar.type))
    .toSorted((a, b) => compareNames(a.type, b.type));
  for (const scalar of scalars) {
    lines.push(
      scalar.default === true
        ? `import type ${scalar.type} from '${scalar.module ?? ''}'`
        : `import type { ${scalar.type} } from '${scalar.module ?? ''}'`,
    );
  }
  const inputs = Object.keys(inputTypes)
    .filter((name) => isIdentifier(name) && new RegExp(`\\b${name}\\b`).test(body))
    .toSorted();
  if (inputs.length > 0) {
    lines.push(`import type { ${inputs.join(', ')} } from '../graphql/inputs'`);
  }
  return lines;
}

/**
 * Escapes a document for inclusion in a template literal: backslashes first, then
 * backticks, then `${`. Missing the last one makes the emitted `raw` interpolate
 * (or throw `ReferenceError`) when the artifact module is imported, while `hash`
 * keeps the digest of the real document (F1).
 */
function escapeTemplateLiteral(text: string): string {
  return text
    .replaceAll('\\', '\\\\')
    .replaceAll('`', '\\`')
    .replaceAll('${', '\\${');
}

function trimLastComma(lines: readonly string[]): string[] {
  const copy = [...lines];
  const last = copy.length - 1;
  const text = copy[last];
  if (text !== undefined && text.endsWith(',')) {
    copy[last] = text.slice(0, -1);
  }
  return copy;
}

function artifactLit(document: IrDocument): Lit {
  const isQuery = document.kind === 'query';
  const entries: LitEntry[] = [
    { key: 'name', value: str(document.name) },
    { key: 'kind', value: str(document.kind) },
    { key: 'hash', value: str(document.hash) },
    { key: 'raw', value: raw(`\`${escapeTemplateLiteral(document.raw)}\``) },
    { key: 'rootType', value: str(document.rootType), sep: true },
    { key: 'stripVariables', value: raw('[] as Array<string>') },
    { key: 'selection', value: selectionLit(document.selection), sep: true },
  ];
  if (document.kind !== 'fragment' || Object.keys(document.input.fields).length > 0) {
    entries.push({ key: 'input', value: inputLit(document.input), sep: true });
  }
  if (document.refetch !== undefined) {
    const refetch = document.refetch;
    entries.push({
      key: 'refetch',
      sep: true,
      value: obj([
        { key: 'path', value: arr(refetch.path.map((part) => str(part))) },
        { key: 'method', value: str(refetch.method) },
        { key: 'mode', value: str(refetch.mode) },
        { key: 'pageSize', value: num(refetch.pageSize) },
        { key: 'embedded', value: bool(refetch.embedded) },
        { key: 'targetType', value: str(refetch.targetType) },
        { key: 'paginated', value: bool(refetch.paginated) },
        { key: 'direction', value: str(refetch.direction) },
      ]),
    });
  }
  entries.push({ key: 'pluginData', value: obj([]), sep: true });
  if (document.deferred !== undefined && document.deferred.length > 0) {
    // §7.13: the recorded `@defer`/`@stream` targets, in source order. The directive itself is in
    // `raw` too (the server applies it); this is what the runtime merges a patch against.
    entries.push({
      key: 'deferred',
      sep: true,
      value: arr(document.deferred.map(deferredLit)),
    });
  }
  if (document.enableLoadingState !== undefined) {
    entries.push({ key: 'enableLoadingState', value: str(document.enableLoadingState) });
  }
  if (isQuery) {
    entries.push({ key: 'policy', value: str(document.policy ?? 'CacheOrNetwork') });
    entries.push({ key: 'partial', value: bool(document.partial ?? false) });
  }
  return obj(entries);
}

/** One recorded `@defer`/`@stream` target, as the artifact literal spells it (§7.13). */
function deferredLit(spec: DeferredSpec): Lit {
  return obj([
    { key: 'label', value: str(spec.label) },
    { key: 'kind', value: str(spec.kind) },
    { key: 'path', value: arr(spec.path.map((part) => str(part))), sep: true },
    ...(spec.fragment === undefined ? [] : [{ key: 'fragment', value: str(spec.fragment) }]),
    ...(spec.initialCount === undefined ? [] : [{ key: 'initialCount', value: num(spec.initialCount) }]),
    ...(spec.if === undefined ? [] : [{ key: 'if', value: graphqlValueLit(spec.if), sep: true }]),
  ]);
}

// ---------------------------------------------------------------------------
// Type generation
// ---------------------------------------------------------------------------

interface TypeContext {
  readonly schema: SchemaIndex;
  readonly config: ResolvedConfig;
  readonly document: IrDocument;
}

type Mode = 'masked' | 'frame' | 'data' | 'unmasked' | 'optimistic';

/** The type an empty selection renders to; used to prune invisible subtrees. */
const EMPTY_OBJECT = 'Record<string, never>';

function tab(depth: number): string {
  return '\t'.repeat(depth);
}

/** The `$result` alias: the masked flatten, unioned with its loading frame. */
function resultType(document: IrDocument, context: TypeContext): string {
  const isFragment = document.kind === 'fragment';
  const loaded = renderType(
    document.selection,
    document.rootType,
    'masked',
    context,
    0,
    isFragment,
    false,
    true,
  );
  if (document.enableLoadingState === undefined) {
    return loaded;
  }
  return `${loaded} | ${renderType(document.selection, document.rootType, 'frame', context, 0, false, false, true)}`;
}

function inputType(input: InputObject, context: TypeContext): string {
  const names = Object.keys(input.fields).toSorted();
  if (names.length === 0) {
    return 'Record<string, never>';
  }
  const lines = names.map((name) => {
    const type = input.fields[name] ?? 'String';
    const optional = input.defaults[name] !== undefined || !type.endsWith('!');
    return `${tab(1)}readonly ${quoteIfNeeded(name)}${optional ? '?' : ''}: ${tsTypeOfTypeString(type, context)};`;
  });
  return `{\n${lines.join('\n')}\n}`;
}

function quoteIfNeeded(name: string): string {
  return isIdentifier(name) ? name : JSON.stringify(name);
}

/** The immutable fields of the fragment's `$key` alias: own name plus transitive spreads. */
function keyRefs(document: IrDocument): readonly string[] {
  const names = new Set<string>([document.name]);
  const walk = (selection: SubscriptionSelection): void => {
    for (const spread of Object.keys(selection.fragments ?? {})) {
      if (!names.has(spread)) {
        names.add(spread);
        const nested = document.fragmentSelections.get(spread);
        if (nested !== undefined) {
          walk(nested);
        }
      }
    }
  };
  walk(document.selection);
  return [...names].toSorted();
}

/**
 * Renders one selection as a TypeScript object type. `root` adds the frame
 * discriminant to the document's own object (§8.7) and nothing else.
 *
 * `branchType` renders the selection as one branch of the §9.2 abstract union: the
 * `__typename` discriminant is the literal branch name, and it is emitted even in
 * the masked modes (it is what makes the union discriminable).
 *
 * `addressable` is `false` once the selection sits inside an embedded composite
 * (§4.5.1): such an object is stored inline and has no record id, so no ` $fragments`
 * reference can be produced for it and none may be promised (K1/K1b).
 */
function renderType(
  selection: SubscriptionSelection,
  typeName: string,
  mode: Mode,
  context: TypeContext,
  depth: number,
  root: boolean,
  frameObject = false,
  topLevel = false,
  branchType?: string,
  addressable = true,
): string {
  const abstract = Object.keys(selection.abstractFields ?? {});
  if (branchType === undefined && abstract.length > 0) {
    return renderAbstractUnion(
      selection,
      typeName,
      mode,
      context,
      depth,
      root,
      frameObject,
      topLevel,
      addressable,
    );
  }
  const lines: string[] = [];
  if (branchType !== undefined) {
    lines.push(`${tab(depth + 1)}readonly __typename: ${JSON.stringify(branchType)};`);
  }
  for (const [name, field] of Object.entries(selection.fields ?? {})) {
    // Only the compiler-injected `__typename` is meta: a user field aliased *to*
    // `__typename` is a normal selected field and renders in every mode (A15).
    const injected = isInjectedTypename(field);
    if (name === '__typename' && injected && (mode !== 'unmasked' || branchType !== undefined)) {
      continue;
    }
    if (name === '__typename' && injected && branchType === undefined && mode === 'unmasked') {
      lines.push(`${tab(depth + 1)}readonly __typename: ${typenameType(typeName, context)};`);
      continue;
    }
    const rendered = renderField(
      name,
      field,
      mode,
      context,
      depth + 1,
      topLevel && context.document.kind !== 'fragment',
      addressable,
    );
    if (rendered !== undefined) {
      lines.push(rendered);
    }
  }
  if (mode === 'unmasked') {
    for (const spread of Object.keys(selection.fragments ?? {})) {
      const nested = context.document.fragmentSelections.get(spread);
      const condition = context.document.fragmentTypes.get(spread);
      if (nested === undefined || condition === undefined) {
        continue;
      }
      const inlined = inlineSelection(nested, new Set(Object.keys(selection.fields ?? {})));
      for (const [name, field] of Object.entries(inlined.fields ?? {})) {
        const rendered = renderField(
      name,
      field,
      mode,
      context,
      depth + 1,
      topLevel && context.document.kind !== 'fragment',
      addressable,
    );
        if (rendered !== undefined) {
          lines.push(rendered);
        }
      }
    }
  } else if (addressable) {
    // A spread on an inlined composite has no record to reference, so it is not promised here; an
    // unmasked read still inlines its fields (above), which is how such a spread stays readable.
    const refs = collectRefs(selection, typeName, context);
    if (refs.length > 0) {
      // §7.1/§8.7: a frame keeps its `FragmentRef`s, so a frame is assignable to a child's `$key`
      // prop; only the child's own read of the not-yet-loaded record is what reports pending (K1c).
      lines.push(`${tab(depth + 1)}readonly " $fragments": {`);
      for (const ref of refs) {
        lines.push(`${tab(depth + 2)}${ref}: FragmentRef;`);
      }
      lines.push(`${tab(depth + 1)}};`);
    }
  }
  // The discriminant marks the object that can be either a loaded value or a
  // frame: a fragment's own object, or an operation's root field objects (§8.7).
  if (root && (mode === 'masked' || mode === 'data')) {
    lines.push(`${tab(depth + 1)}readonly " $loadingFrame"?: undefined;`);
  }
  if (frameObject && mode === 'frame') {
    lines.push(`${tab(depth + 1)}readonly " $loadingFrame": true;`);
  }
  if (lines.length === 0) {
    return EMPTY_OBJECT;
  }
  return `{\n${lines.join('\n')}\n${tab(depth)}}`;
}

/** A spread's fields with the parent's keys kept first (the unmasked merge rule). */
function inlineSelection(
  selection: SubscriptionSelection,
  present: ReadonlySet<string>,
): SubscriptionSelection {
  const fields: Record<string, FieldSpec> = {};
  for (const [name, field] of Object.entries(selection.fields ?? {})) {
    if (present.has(name)) {
      continue;
    }
    fields[name] = field;
  }
  return { fields };
}

/** The `__typename` type of a selection on `typeName`: a literal for concrete types (§9.2). */
function typenameType(typeName: string, context: TypeContext): string {
  const possible = context.schema.possibleTypes[typeName];
  return possible !== undefined && possible.length === 1 && possible[0] === typeName
    ? JSON.stringify(typeName)
    : 'string';
}

/** The concrete types an inline fragment's condition covers. */
function concreteConditions(condition: string, context: TypeContext): readonly string[] {
  const possible = context.schema.possibleTypes[condition];
  return possible === undefined || possible.length === 0 ? [condition] : possible;
}

/**
 * The §9.2 total discriminated union for an abstract selection: the concrete branch
 * selections produced by the IR (`abstractFields`) plus an explicit `%other` fallback,
 * so an exhaustive `switch` needs no default and a new schema type cannot silently
 * change a component's behaviour.
 */
function renderAbstractUnion(
  selection: SubscriptionSelection,
  typeName: string,
  mode: Mode,
  context: TypeContext,
  depth: number,
  root: boolean,
  frameObject: boolean,
  topLevel: boolean,
  addressable = true,
): string {
  const branches = selection.abstractFields ?? {};
  const parts: string[] = [];
  for (const [condition, branch] of Object.entries(branches)) {
    if (condition === '%other') {
      continue;
    }
    const merged = mergeRenderSelection(branch, selection);
    for (const concrete of concreteConditions(condition, context)) {
      // each concrete branch decides its own addressability: an interface may mix keyed and
      // key-less implementations, and only the keyed ones can carry a fragment reference
      parts.push(
        renderType(
          merged,
          concrete,
          mode,
          context,
          depth,
          root,
          frameObject,
          topLevel,
          concrete,
          addressable && !context.schema.isEmbedded(concrete),
        ),
      );
    }
  }
  const other: SubscriptionSelection = branches['%other'] ?? { fields: selection.fields ?? {} };
  parts.push(renderType(other, typeName, mode, context, depth, root, frameObject, topLevel, '%other', addressable));
  return parts.join(' | ');
}

/** `branch` plus any of `parent`'s fields the branch does not already have; no branches. */
function mergeRenderSelection(
  branch: SubscriptionSelection,
  parent: SubscriptionSelection,
): SubscriptionSelection {
  const fields: Record<string, FieldSpec> = { ...branch.fields };
  for (const [name, field] of Object.entries(parent.fields ?? {})) {
    if (name === '__typename' || fields[name] !== undefined) {
      continue;
    }
    fields[name] = field;
  }
  const fragments: Record<string, FragmentSpec> = { ...branch.fragments, ...parent.fragments };
  return {
    ...(Object.keys(fields).length === 0 ? {} : { fields }),
    ...(Object.keys(fragments).length === 0 ? {} : { fragments }),
  };
}

/**
 * Fragment references visible on a composite of `typeName` (§9.2, ` $fragments`).
 *
 * Only the selection's **own** spreads count, plus the transitive spreads of those
 * fragments (a `$key` handed to a child carries its own transitive refs). Walking
 * into descendant selections would hoist a marker onto an ancestor record that
 * never wrote the fragment's fields, which is exactly the bug a child composable
 * then trips over (A7).
 */
function collectRefs(
  selection: SubscriptionSelection,
  typeName: string,
  context: TypeContext,
): readonly string[] {
  const found = new Set<string>();
  const visited = new Set<string>();
  const walk = (current: SubscriptionSelection, nested: boolean): void => {
    for (const spread of Object.keys(current.fragments ?? {})) {
      const condition = context.document.fragmentTypes.get(spread);
      if (!nested && condition !== undefined && intersects(condition, typeName, context)) {
        found.add(spread);
      }
      if (visited.has(spread)) {
        continue;
      }
      visited.add(spread);
      const inner = context.document.fragmentSelections.get(spread);
      if (inner !== undefined) {
        walk(inner, true);
      }
    }
  };
  walk(selection, false);
  return [...found].toSorted();
}

/** True when two type conditions can describe the same runtime object. */
function intersects(a: string, b: string, context: TypeContext): boolean {
  const left = context.schema.possibleTypes[a] ?? [a];
  const right = context.schema.possibleTypes[b] ?? [b];
  return left.some((name) => right.includes(name));
}

function renderField(
  name: string,
  field: FieldSpec,
  mode: Mode,
  context: TypeContext,
  depth: number,
  rootField = false,
  addressable = true,
): string | undefined {
  const visible = field.visible === true || name === '__typename';
  if (mode !== 'unmasked' && !visible && field.selection === undefined) {
    return undefined;
  }
  if (
    mode === 'frame' &&
    field.loading !== undefined &&
    (field.selection === undefined || field.loading.kind === 'value')
  ) {
    // §7.1/§7.2: a `kind: 'value'` field is the `Pending` sentinel itself, whatever its
    // shape. That includes a list field under a cascade with no `@loading(count:)`: the
    // frame is a single `Pending`, not an array of frames (D3).
    return visible || name === '__typename'
      ? `${tab(depth)}readonly ${quoteIfNeeded(name)}: LoadingType;`
      : undefined;
  }

  const optional = (field.directives ?? []).some(
    (directive) =>
      directive.name === 'include' ||
      directive.name === 'skip' ||
      directive.name === 'when' ||
      directive.name === 'when_not',
  );
  // §7.13: a `@defer`/`@stream` field is absent from the initial payload and arrives in a patch, so
  // it is optional in every type that can read it — the codegen `Incremental<T>` rule, spelled as a
  // `?` at the use site. `has<Label>` proves it is there.
  const deferred = field.defer?.kind === 'fragment';
  const body = renderFieldType(field, mode, context, depth, rootField, addressable);
  // A masked selection keeps an invisible field only when it carries at least one
  // rendered descendant (the injected `pageInfo` around user-selected leaves).
  if (mode !== 'unmasked' && !visible && body === EMPTY_OBJECT) {
    return undefined;
  }
  const comment = keyComment(name, field, context);
  const prefix = comment === undefined ? '' : `${tab(depth)}${comment}\n`;
  return `${prefix}${tab(depth)}readonly ${quoteIfNeeded(name)}${optional || deferred || mode === 'optimistic' ? '?' : ''}: ${body};`;
}

/** The doc comment the injected key field carries in `$data` (§3.5, `SpriteInfo$data`). */
function keyComment(name: string, _field: FieldSpec, context: TypeContext): string | undefined {
  if (!context.document.document.kind.startsWith('f')) {
    return undefined;
  }
  if (context.document.injectedKeys.get(name) === undefined) {
    return undefined;
  }
  const typeName = context.document.injectedKeys.get(name) ?? '';
  return `/** Injected key field: present and visible because \`${typeName}\` has an \`${name}\` (§3.5, §6.1). */`;
}


/** Applies the artifact's type-modifier string to produce the field's TS type. */
function renderFieldType(
  field: FieldSpec,
  mode: Mode,
  context: TypeContext,
  depth: number,
  rootField: boolean,
  addressable: boolean,
): string {
  const type = safeParseType(field.modifiers);
  const base = (named: string): string => {
    if (field.selection !== undefined && context.schema.possibleTypes[named] !== undefined) {
      const nestedMode = mode === 'data' && field.loading !== undefined ? 'data' : mode;
      // A composite that is itself under a loading state is a frame object: that includes the
      // elements of an `@loading(count: n)` list, which are frames at runtime but were typed as
      // loaded objects (K1d).
      const frameObject =
        mode === 'frame' && field.visible === true && field.loading?.kind === 'continue';
      const childAddressable = addressable && !context.schema.isEmbedded(named);
      const branches = field.abstractFields ?? {};
      if (field.abstract === true && Object.keys(branches).length > 0) {
        return renderAbstractUnion(
          { ...field.selection, abstractFields: branches },
          named,
          nestedMode,
          context,
          depth,
          rootField,
          frameObject,
          false,
          addressable,
        );
      }
      return renderType(
        field.selection,
        named,
        nestedMode,
        context,
        depth,
        rootField,
        frameObject,
        false,
        undefined,
        childAddressable,
      );
    }
    const leaf = leafTsType(named, context);
    if (mode === 'data' && field.loading !== undefined && field.selection === undefined) {
      return `LoadingType | ${leaf}`;
    }
    return leaf;
  };
  // The frame branch of a document's own root field is the frame itself and drops
  // nullability; every nested frame keeps `| null` because it can be absent.
  const keepNullable = !(mode === 'frame' && rootField && context.document.kind !== 'fragment');
  return applyWrappers(type, base, keepNullable ? 'unmasked' : 'frame', outermostNullability(field));
}

/**
 * The artifact's decision about the field's **outermost** nullability, which overrides the schema
 * type string: `@required` makes the field non-null, and `nullable: true` on a schema-non-null
 * field is the compiler's mark on the direct parent of a required field (the position the null
 * bubbles to, which the runtime really can return as null).
 */
function outermostNullability(field: FieldSpec): 'schema' | 'non-null' | 'nullable' {
  if (field.required === true) {
    return 'non-null';
  }
  return field.nullable === true ? 'nullable' : 'schema';
}

function safeParseType(text: string): TypeNode {
  try {
    return parseType(text);
  } catch {
    return { kind: Kind.NAMED_TYPE, name: { kind: Kind.NAME, value: 'Unknown' } };
  }
}

/**
 * Applies the type wrappers of `node` to `base`. `outermost` overrides the nullability of the
 * field's own position (depth 0); list-element positions always follow the schema.
 */
function applyWrappers(
  node: TypeNode,
  base: (named: string) => string,
  mode: Mode,
  outermost: 'schema' | 'non-null' | 'nullable' = 'schema',
): string {
  const walk = (current: TypeNode, nullable: boolean, depth: number): string => {
    if (current.kind === Kind.NON_NULL_TYPE) {
      return walk(current.type, false, depth);
    }
    if (current.kind === Kind.LIST_TYPE) {
      const inner = walk(current.type, true, depth + 1);
      const list = `ReadonlyArray<${inner}>`;
      const nullableHere =
        depth === 0 && outermost !== 'schema' && mode !== 'frame'
          ? outermost === 'nullable'
          : nullable;
      return nullableHere && mode !== 'frame' ? `${list} | null` : list;
    }
    const named = current.name.value;
    const text = base(named);
    // Nullability comes from the `TypeNode`, never from the rendered text: an
    // object type whose body contains `| null` for a nested field is still a
    // non-nullable object (A8/B2).
    const nullableHere =
      depth === 0 && outermost !== 'schema' && mode !== 'frame'
        ? outermost === 'nullable'
        : nullable;
    return nullableHere && mode !== 'frame' ? `${text} | null` : text;
  };
  return walk(node, true, 0);
}

/** A named type's TypeScript rendering (§9.1). */
function leafTsType(name: string, context: TypeContext): string {
  const configured = context.config.scalars[name];
  if (configured !== undefined) {
    return configured.type;
  }
  const builtIn = BUILT_IN_SCALARS[name];
  if (builtIn !== undefined) {
    return builtIn;
  }
  if (context.schema.enums[name] !== undefined) {
    return `${name}$options`;
  }
  if (context.schema.inputTypes[name] !== undefined) {
    return name;
  }
  return 'unknown';
}

/** The TS type of a GraphQL type string (`Int!`), used by `$input`. */
function tsTypeOfTypeString(text: string, context: TypeContext | undefined): string {
  const node = safeParseType(text);
  return applyWrappers(
    node,
    (named) => {
      if (context === undefined) {
        return BUILT_IN_SCALARS[named] ?? 'unknown';
      }
      return leafTsType(named, context);
    },
    'unmasked',
  );
}

// ---------------------------------------------------------------------------
// The rest of the generated tree
// ---------------------------------------------------------------------------

/** The generated `tsconfig.json`, verbatim from §2.4. */
export function emitTsconfig(): string {
  const config = {
    compilerOptions: {
      baseUrl: '.',
      paths: { '$flamme': ['./index.ts'], '$flamme/*': ['./*'] },
      rootDirs: ['..', '.'],
      target: 'ES2023',
      lib: ['ES2023'],
      module: 'ESNext',
      moduleResolution: 'bundler',
      moduleDetection: 'force',
      resolveJsonModule: true,
      types: [],
      strict: true,
      noUncheckedIndexedAccess: true,
      exactOptionalPropertyTypes: true,
      noImplicitOverride: true,
      noImplicitReturns: true,
      noFallthroughCasesInSwitch: true,
      noUnusedLocals: true,
      noUnusedParameters: true,
      useUnknownInCatchVariables: true,
      verbatimModuleSyntax: true,
      isolatedModules: true,
      noEmit: true,
      skipLibCheck: true,
      forceConsistentCasingInFileNames: true,
    },
    include: [
      'ambient.d.ts',
      'index.ts',
      'props.ts',
      'runtime/index.ts',
      'artifacts/**/*.ts',
      'graphql/**/*.ts',
      '../src/**/*.ts',
      '../src/**/*.vue',
      '../test/**/*.ts',
      '../vite.config.ts',
    ],
  };
  return `${JSON.stringify(config, null, 2)}\n`;
}

/** The barrel users import documents from (§4.7). */
export function emitIndex(documents: readonly IrDocument[]): string {
  const sorted = [...documents].toSorted((a, b) => compareNames(a.name, b.name));
  const lines: string[] = ["export * from './runtime/index'", ''];
  const keys: string[] = [];
  for (const document of sorted) {
    lines.push(`export { default as ${document.name} } from './artifacts/${document.name}'`);
    const types =
      document.kind === 'fragment'
        ? [`${document.name}$data`, `${document.name}$key`, `${document.name}$artifact`]
        : [`${document.name}$result`, `${document.name}$input`, `${document.name}$unmasked`, `${document.name}$artifact`];
    lines.push(`export type { ${types.join(', ')} } from './artifacts/${document.name}'`);
    keys.push(JSON.stringify(document.document.raw));
  }
  lines.push(
    '',
    '/** Typed `graphql()`: a keyed lookup, not an overload table. */',
    'export interface DocumentMap {',
  );
  const seen = new Set<string>();
  for (const key of keys) {
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const name = sorted[keys.indexOf(key)]?.name ?? 'unknown';
    lines.push(`  ${key}: typeof import('./artifacts/${name}').default`);
  }
  lines.push(
    '}',
    '',
    '/**',
    ' * The `graphql()` fallback: the template text is not a key in `DocumentMap`.',
    ' *',
    ' * This type exists to be *named* in the error. A stale template (the document',
    ' * was edited without running `flamme generate`) is the cause, so the fallback',
    ' * type says so; a `never` fallback instead type-checked silently at the call',
    ' * site and produced a misleading downstream error ("Property … does not exist',
    ' * on type \'never\'").',
    ' */',
    'export interface FLM_DocumentNotInGeneratedMap {',
    "  readonly ' $documentNotInGeneratedMap': 'run `flamme generate`: this document text is not in DocumentMap'",
    '}',
    '',
    'export function graphql<T extends keyof DocumentMap>(source: T): DocumentMap[T]',
    'export function graphql(source: string): FLM_DocumentNotInGeneratedMap',
    'export function graphql(source: string): never {',
    "  throw new Error(`graphql() must be compiled away: ${source.slice(0, 40)}`)",
    '}',
  );
  return `${lines.join('\n')}\n`;
}

/** `runtime/index.ts`: the runtime re-export plus the generated constants (§4.7). */
export function emitRuntimeIndex(schema: SchemaIndex, config: ResolvedConfig): string {
  const keys = Object.keys(schema.keyFields).toSorted();
  const lines = [
    "export * from '@flamme/runtime'",
    '',
    `export const COMPILER_VERSION = '${COMPILER_VERSION}'`,
    `export const RUNTIME_VERSION = '${RUNTIME_VERSION}'`,
    '',
    '/** Key fields per type, as resolved from the schema and the config. */',
    'export const cacheKeys: Readonly<Record<string, readonly string[]>> = {',
    ...keys.map((name) => `  ${JSON.stringify(name)}: [${(schema.keyFields[name] ?? []).map((field) => JSON.stringify(field)).join(', ')}],`),
    '}',
    '',
    `export const defaultKeys: readonly string[] = [${config.defaultKeys.map((key) => JSON.stringify(key)).join(', ')}]`,
  ];
  return `${lines.join('\n')}\n`;
}

/** The schema this artifact set was compiled against, with the compiler's directives (§7). */
export function emitSchemaFile(schema: SchemaIndex): string {
  const base = schema.sdl.endsWith('\n') ? schema.sdl : `${schema.sdl}\n`;
  if (schema.hasKeyDirective) {
    return base;
  }
  const missing = SCHEMA_DIRECTIVE_DEFINITIONS.filter((definition) => {
    const name = /(?:directive\s+@|enum\s+)(\w+)/.exec(definition)?.[1] ?? '';
    return !new RegExp(`(^|\\n)\\s*(?:directive\\s+@|enum\\s+)${name}\\b`).test(base);
  });
  return missing.length === 0 ? base : `${base}\n${missing.join('\n')}\n`;
}

/** Enum unions, one per enum in the schema (§9.1). */
export function emitEnums(schema: SchemaIndex): string {
  const lines = ['// GENERATED by @flamme/core — do not edit.', ''];
  for (const name of Object.keys(schema.enums).toSorted()) {
    const values = schema.enums[name] ?? [];
    lines.push(`export type ${name}$options =`);
    for (const value of values) {
      lines.push(`  | ${JSON.stringify(value)}`);
    }
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** Input object interfaces for every input type (§9.1). */
export function emitInputs(schema: SchemaIndex): string {
  const lines = ['// GENERATED by @flamme/core — do not edit.', ''];
  for (const name of Object.keys(schema.inputTypes).toSorted()) {
    lines.push(`export interface ${name} {`);
    for (const field of Object.keys(schema.inputTypes[name] ?? {}).toSorted()) {
      const text = (schema.inputTypes[name] ?? {})[field] ?? 'String';
      const optional = !text.endsWith('!');
      lines.push(`  readonly ${field}${optional ? '?' : ''}: ${tsInputType(text, schema)};`);
    }
    lines.push('}', '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

function tsInputType(text: string, schema: SchemaIndex): string {
  return applyWrappers(
    safeParseType(text),
    (named) => {
      // An input object is an interface in this very file, so a nested input
      // object types as its own name rather than `unknown` (A9).
      if (schema.inputTypes[named] !== undefined) {
        return named;
      }
      if (schema.enums[named] !== undefined) {
        return `${named}$options`;
      }
      return BUILT_IN_SCALARS[named] ?? 'unknown';
    },
    'unmasked',
  );
}

/** Module declarations for `.gql`/`.graphql` imports, one per basename (§4.7). */
export function emitAmbient(documents: readonly IrDocument[]): string {
  const lines = ['// GENERATED by @flamme/core — do not edit.', ''];
  const seen = new Set<string>();
  for (const document of [...documents].toSorted((a, b) => compareNames(a.name, b.name))) {
    if (document.kind === 'fragment' || seen.has(document.name)) {
      continue;
    }
    seen.add(document.name);
    lines.push(
      `declare module '*/${document.name}.gql' {`,
      `\tconst document: typeof import('./artifacts/${document.name}')['default']`,
      '\texport default document',
      '}',
      '',
    );
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** The machine-readable index for the runtime, HMR and the CLI (§4.7). */
export function emitManifest(
  documents: readonly IrDocument[],
  schema: SchemaIndex,
  config: ResolvedConfig,
  persisted = false,
): string {
  const sorted = [...documents].toSorted((a, b) => compareNames(a.name, b.name));
  const lists: Record<string, { type: string; connection: boolean }> = {};
  for (const [name, list] of [...schemaLists(documents)].toSorted((a, b) => compareNames(a[0], b[0]))) {
    lists[name] = { type: list.type, connection: list.connection };
  }
  const fragments: Record<string, string> = {};
  for (const document of sorted) {
    if (document.kind !== 'fragment') {
      continue;
    }
    fragments[document.name] = document.rootType;
  }
  const paginated: Record<string, string[]> = {};
  for (const document of sorted) {
    if (document.paginated.length === 0) {
      continue;
    }
    paginated[document.name] = document.paginated.map((path) => path[path.length - 1] ?? '');
  }
  const manifest = {
    version: 1,
    compiler: COMPILER_VERSION,
    runtime: RUNTIME_VERSION,
    schemaHash: schema.hash,
    documents: sorted.map((document) => ({
      name: document.name,
      kind: document.kind,
      hash: document.hash,
      file: `artifacts/${document.name}.ts`,
      sources: [document.source],
    })),
    lists,
    fragments,
    paginated,
    ...(persisted
      ? {
          persisted: {
            file: PERSISTED_MANIFEST_FILE,
            idRule: PERSISTED_ID_RULE,
            operations: persistedIdMap(documents),
          },
        }
      : {}),
    defaultKeys: config.defaultKeys,
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function schemaLists(documents: readonly IrDocument[]): Map<string, { type: string; connection: boolean }> {
  const lists = new Map<string, { type: string; connection: boolean }>();
  for (const document of documents) {
    for (const field of allFields(document.selection)) {
      if (field.list !== undefined) {
        lists.set(field.list.name, { type: field.list.type, connection: field.list.connection });
      }
    }
  }
  return lists;
}

function* allFields(selection: SubscriptionSelection): Generator<FieldSpec> {
  for (const field of Object.values(selection.fields ?? {})) {
    yield field;
    if (field.selection !== undefined) {
      yield* allFields(field.selection);
    }
  }
}

/** The fragments `props.ts` describes: one runtime prop descriptor per fragment document. */
function fragmentPropSpecs(documents: readonly IrDocument[]): readonly FragmentPropSpec[] {
  return documents
    .filter((document) => document.kind === 'fragment')
    .map((document) => ({ name: document.name, rootType: document.rootType }));
}

/** Every file of the generated tree, keyed by its path relative to `runtimeDir`. */
export function emitTree(
  documents: readonly IrDocument[],
  schema: SchemaIndex,
  config: ResolvedConfig,
  options: { readonly persisted?: boolean } = {},
): ReadonlyMap<string, string> {
  const files = new Map<string, string>();
  for (const document of documents) {
    files.set(`artifacts/${document.name}.ts`, emitArtifact(document, schema, config));
  }
  files.set('tsconfig.json', emitTsconfig());
  files.set('index.ts', emitIndex(documents));
  files.set('props.ts', emitPropsModule(fragmentPropSpecs(documents)));
  files.set('runtime/index.ts', emitRuntimeIndex(schema, config));
  files.set('graphql/enums.ts', emitEnums(schema));
  files.set('graphql/inputs.ts', emitInputs(schema));
  files.set('ambient.d.ts', emitAmbient(documents));
  files.set('schema.graphql', emitSchemaFile(schema));
  files.set('manifest.json', emitManifest(documents, schema, config, options.persisted === true));
  if (options.persisted === true) {
    files.set(PERSISTED_MANIFEST_FILE, emitPersistedManifest(documents, COMPILER_VERSION));
  }
  return files;
}
