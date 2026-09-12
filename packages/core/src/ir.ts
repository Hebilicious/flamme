/**
 * The normalized artifact IR (`spec/spec.md` §3, §4.6). One pass over a validated
 * document produces the `selection` tree the artifact literal stores, the printed
 * `raw` string whose exact bytes the hash is taken over, and the metadata the
 * type generator needs.
 *
 * Two orderings coexist on purpose (§4.6): the artifact's maps are emitted sorted,
 * while the generated *types* follow insertion (source) order.
 */

import {
  Kind,
  type ArgumentNode,
  getNamedType,
  isLeafType,
  isListType,
  isNonNullType,
  print as printAst,
  type DirectiveNode,
  type DocumentNode,
  type FieldNode,
  type FragmentDefinitionNode,
  type GraphQLType,
  type OperationDefinitionNode,
  type SelectionNode,
  type SelectionSetNode,
  type TypeNode,
  type ValueNode,
} from 'graphql';

import type {
  ArtifactKind,
  CachePolicy,
  DirectiveSpec,
  FieldSpec,
  FragmentSpec,
  GraphQLValue,
  InputObject,
  ListOperation,
  ListSpec,
  LoadingSpec,
  PaginationSpec,
  RefetchSpec,
  SubscriptionSelection,
} from './contract.js';
import type { ResolvedConfig } from './config.js';
import type { RawDocument } from './extract.js';
import { hashDocument } from './hash.js';
import { listDepth, typeRefString, type SchemaIndex } from './schema.js';
import { findDirective, listFragmentAction, type DocumentIndex } from './validate.js';

/** A compiled document: everything the emitter and `manifest.json` need. */
export interface IrDocument {
  readonly name: string;
  readonly kind: ArtifactKind;
  /** The operation plus every transitively referenced fragment, printed (§4.4a). */
  readonly raw: string;
  /** `sha256(raw)` over the exact bytes above, trailing newline included. */
  readonly hash: string;
  readonly file: string;
  readonly source: string;
  readonly rootType: string;
  readonly selection: SubscriptionSelection;
  readonly input: InputObject;
  readonly refetch?: RefetchSpec;
  readonly pluginData: Readonly<Record<string, unknown>>;
  readonly enableLoadingState?: 'local' | 'global';
  readonly policy?: CachePolicy;
  readonly partial?: boolean;
  readonly paginated: readonly (readonly string[])[];
  readonly lists: readonly string[];
  /** `<selection path>.<key field>` → the type whose key field was injected there. */
  readonly injectedKeys: ReadonlyMap<string, string>;
  readonly fragmentTypes: ReadonlyMap<string, string>;
  /** Fragment name → its artifact selection, for the unmasked flatten. */
  readonly fragmentSelections: ReadonlyMap<string, SubscriptionSelection>;
  readonly ast: DocumentNode;
  readonly document: RawDocument;
}

interface PaginatedField {
  readonly path: readonly string[];
  readonly mode: 'SinglePage' | 'Infinite';
  readonly parentType: string;
  readonly pageSize: number;
}

interface State {
  readonly schema: SchemaIndex;
  readonly config: ResolvedConfig;
  readonly index: DocumentIndex;
  readonly isFragment: boolean;
  readonly injectedKeys: Map<string, string>;
  readonly paginated: PaginatedField[];
  readonly lists: string[];
  readonly operations: Map<string, ListOperation[]>;
}

const key = (path: readonly string[]): string => path.join('.');
const keyOf = (path: readonly string[], name: string): string => [...path, name].join('.');

/** Builds the IR for one validated document. */
export function buildIr(
  document: RawDocument,
  index: DocumentIndex,
  schema: SchemaIndex,
  config: ResolvedConfig,
): IrDocument {
  const definition = document.ast.definitions[0];
  if (
    definition === undefined ||
    (definition.kind !== Kind.OPERATION_DEFINITION && definition.kind !== Kind.FRAGMENT_DEFINITION)
  ) {
    throw new Error(`Document "${document.name}" has no operation or fragment definition.`);
  }
  const isFragment = definition.kind === Kind.FRAGMENT_DEFINITION;
  const state: State = {
    schema,
    config,
    index,
    isFragment,
    injectedKeys: new Map(),
    paginated: [],
    lists: [],
    operations: new Map(),
  };
  const rootType = isFragment
    ? definition.typeCondition.name.value
    : rootTypeOf(document.kind, schema);
  const loading = documentLoading(definition);
  let selection = buildSelection(definition.selectionSet, state, {
    parentType: rootType,
    path: [],
    cascade: loading === 'global',
    root: isFragment,
  });
  if (isFragment) {
    selection = injectKeys(selection, state, rootType, [], loading === 'global');
    selection = propagateFragments(selection, rootType, state, loading === 'global');
  }

  const fragmentSelections = new Map<string, SubscriptionSelection>();
  for (const name of transitiveSpreads(definition, index)) {
    const fragment = index.fragments.get(name);
    if (fragment === undefined) {
      continue;
    }
    fragmentSelections.set(
      name,
      buildSelection(fragment.ast.selectionSet, state, {
        parentType: fragment.typeCondition,
        path: [name],
        cascade: false,
        root: true,
      }),
    );
  }

  const paginated = state.paginated.find((entry) => entry.mode === 'SinglePage');
  const raw = printRaw(document, definition, index, schema, state.paginated.length > 0 ? state.paginated : []);

  return {
    name: document.name,
    kind: document.kind,
    raw,
    hash: hashDocument(raw),
    file: document.file,
    source: document.relativePath,
    rootType,
    selection,
    input: buildInput(definition, schema),
    ...(paginated === undefined ? {} : { refetch: refetchOf(state, paginated) }),
    pluginData: buildPluginData(definition),
    ...(loading === undefined ? {} : { enableLoadingState: loading }),
    ...(document.kind === 'query'
      ? { policy: policyOf(definition, config), partial: partialOf(definition, config) }
      : {}),
    paginated: state.paginated.map((entry) => entry.path),
    lists: state.lists,
    injectedKeys: state.injectedKeys,
    fragmentTypes: new Map([...index.fragments].map(([name, value]) => [name, value.typeCondition])),
    fragmentSelections,
    ast: document.ast,
    document,
  };
}

function rootTypeOf(kind: ArtifactKind, schema: SchemaIndex): string {
  const root =
    kind === 'mutation'
      ? schema.schema.getMutationType()
      : kind === 'subscription'
        ? schema.schema.getSubscriptionType()
        : schema.schema.getQueryType();
  return root?.name ?? 'Query';
}

function documentLoading(
  definition: OperationDefinitionNode | FragmentDefinitionNode,
): 'local' | 'global' | undefined {
  if (findDirective(definition, 'loading') !== undefined) {
    return 'global';
  }
  return hasLoading(definition.selectionSet) ? 'local' : undefined;
}

function hasLoading(selectionSet: SelectionSetNode): boolean {
  for (const selection of selectionSet.selections) {
    if (findDirective(selection, 'loading') !== undefined) {
      return true;
    }
    if (
      (selection.kind === Kind.FIELD || selection.kind === Kind.INLINE_FRAGMENT) &&
      selection.selectionSet !== undefined &&
      hasLoading(selection.selectionSet)
    ) {
      return true;
    }
  }
  return false;
}

function policyOf(definition: DocumentNode['definitions'][number], config: ResolvedConfig): CachePolicy {
  const directive = 'directives' in definition ? findDirective(definition, 'cache') : undefined;
  const value = directive?.arguments?.find((entry) => entry.name.value === 'policy')?.value;
  const text = value?.kind === Kind.ENUM ? value.value : undefined;
  return text === 'CacheOrNetwork' ||
    text === 'NetworkOnly' ||
    text === 'CacheAndNetwork' ||
    text === 'CacheOnly'
    ? text
    : config.defaultCachePolicy;
}

function partialOf(definition: DocumentNode['definitions'][number], config: ResolvedConfig): boolean {
  const directive = 'directives' in definition ? findDirective(definition, 'cache') : undefined;
  const value = directive?.arguments?.find((entry) => entry.name.value === 'partial')?.value;
  return value?.kind === Kind.BOOLEAN ? value.value : config.defaultPartial;
}

function buildPluginData(definition: DocumentNode['definitions'][number]): Readonly<Record<string, unknown>> {
  const directive = 'directives' in definition ? findDirective(definition, 'dedupe') : undefined;
  if (directive === undefined) {
    return {};
  }
  const cancelFirst = directive.arguments?.find((entry) => entry.name.value === 'cancelFirst')?.value;
  const match = directive.arguments?.find((entry) => entry.name.value === 'match')?.value;
  return {
    dedupe: {
      cancelFirst: cancelFirst?.kind === Kind.BOOLEAN ? cancelFirst.value : false,
      match: match?.kind === Kind.ENUM && match.value === 'all' ? 'all' : 'variables',
    },
  };
}

/** Every fragment a definition reaches through spreads, sorted by name. */
export function transitiveSpreads(
  definition: OperationDefinitionNode | FragmentDefinitionNode,
  index: DocumentIndex,
): readonly string[] {
  const found = new Set<string>();
  const walk = (name: string): void => {
    if (found.has(name)) {
      return;
    }
    found.add(name);
    for (const spread of index.spreadGraph.get(name) ?? []) {
      walk(spread);
    }
  };
  for (const spread of spreadNames(definition.selectionSet)) {
    walk(spread);
  }
  if (definition.kind === Kind.FRAGMENT_DEFINITION) {
    found.delete(definition.name.value);
  }
  return [...found].toSorted();
}

function spreadNames(selectionSet: SelectionSetNode): readonly string[] {
  const names: string[] = [];
  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FRAGMENT_SPREAD) {
      names.push(selection.name.value);
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      names.push(...spreadNames(selection.selectionSet));
    } else if (selection.selectionSet !== undefined) {
      names.push(...spreadNames(selection.selectionSet));
    }
  }
  return names;
}

function buildInput(
  definition: OperationDefinitionNode | FragmentDefinitionNode,
  schema: SchemaIndex,
): InputObject {
  const fields: Record<string, string> = {};
  const defaults: Record<string, unknown> = {};
  const types: Record<string, Record<string, string>> = {};
  if (definition.kind === Kind.OPERATION_DEFINITION) {
    for (const variable of definition.variableDefinitions ?? []) {
      const name = variable.variable.name.value;
      fields[name] = printAst(variable.type);
      if (variable.defaultValue !== undefined) {
        defaults[name] = valueFromAst(variable.defaultValue);
      }
      collectInputTypes(variable.type, schema, types);
    }
  }
  return { fields, types, defaults, runtimeScalars: {} };
}

function collectInputTypes(
  type: TypeNode,
  schema: SchemaIndex,
  types: Record<string, Record<string, string>>,
): void {
  let current: TypeNode = type;
  while (current.kind === Kind.NON_NULL_TYPE || current.kind === Kind.LIST_TYPE) {
    current = current.type;
  }
  if (current.kind !== Kind.NAMED_TYPE) {
    return;
  }
  const fields = schema.inputTypes[current.name.value];
  if (fields !== undefined && types[current.name.value] === undefined) {
    types[current.name.value] = fields;
  }
}

function valueFromAst(node: ValueNode): unknown {
  switch (node.kind) {
    case Kind.INT:
      return Number.parseInt(node.value, 10);
    case Kind.FLOAT:
      return Number.parseFloat(node.value);
    case Kind.STRING:
    case Kind.ENUM:
      return node.value;
    case Kind.BOOLEAN:
      return node.value;
    case Kind.NULL:
      return null;
    case Kind.LIST:
      return node.values.map(valueFromAst);
    case Kind.OBJECT: {
      const result: Record<string, unknown> = {};
      for (const field of node.fields) {
        result[field.name.value] = valueFromAst(field.value);
      }
      return result;
    }
    default:
      return null;
  }
}

function toGraphQLValue(node: ValueNode): GraphQLValue {
  switch (node.kind) {
    case Kind.VARIABLE:
      return { kind: 'Variable', name: node.name.value };
    case Kind.INT:
      return { kind: 'IntValue', value: node.value };
    case Kind.FLOAT:
      return { kind: 'FloatValue', value: node.value };
    case Kind.STRING:
      return { kind: 'StringValue', value: node.value };
    case Kind.ENUM:
      return { kind: 'EnumValue', value: node.value };
    case Kind.BOOLEAN:
      return { kind: 'BooleanValue', value: node.value };
    case Kind.NULL:
      return { kind: 'NullValue' };
    case Kind.LIST:
      return { kind: 'ListValue', values: node.values.map(toGraphQLValue) };
    case Kind.OBJECT: {
      const fields: Record<string, GraphQLValue> = {};
      for (const field of node.fields) {
        fields[field.name.value] = toGraphQLValue(field.value);
      }
      return { kind: 'ObjectValue', fields };
    }
    default:
      return { kind: 'NullValue' };
  }
}

// ---------------------------------------------------------------------------
// Selection building
// ---------------------------------------------------------------------------

interface Context {
  readonly parentType: string;
  readonly path: readonly string[];
  readonly cascade: boolean;
  readonly root: boolean;
  /** True inside the element selection of a list field that is itself a frame. */
  readonly frameList?: boolean;
}

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };
const CURSOR_ARGUMENTS = ['after', 'last', 'before'] as const;

/** Builds one selection set; insertion order is the source order (§4.6). */
function buildSelection(
  selectionSet: SelectionSetNode,
  state: State,
  context: Context,
): SubscriptionSelection {
  const fields: Record<string, FieldSpec> = {};
  const fragments: Record<string, FragmentSpec> = {};
  const injections: Record<string, FieldSpec> = {};
  if (context.root || context.path.length > 0) {
    fields['__typename'] = TYPENAME;
  }

  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      const responseKey = selection.alias?.value ?? selection.name.value;
      const spec = buildField(selection, state, { ...context, responseKey });
      if (spec !== undefined) {
        fields[responseKey] = spec;
      }
      continue;
    }
    if (selection.kind === Kind.FRAGMENT_SPREAD) {
      const action = listFragmentAction(selection.name.value);
      if (action !== undefined) {
        const operations = state.operations.get(key(context.path)) ?? [];
        operations.push({
          action: action.action,
          list: action.list,
          position:
            findDirective(selection, 'prepend') !== undefined
              ? 'first'
              : state.config.defaultListPosition,
          target: state.config.defaultListTarget,
        });
        state.operations.set(key(context.path), operations);
        continue;
      }
      if (state.index.fragments.get(selection.name.value) === undefined) {
        continue;
      }
      const loading = context.cascade || findDirective(selection, 'loading') !== undefined;
      fragments[selection.name.value] = {
        arguments: {},
        ...(loading ? { loading: true } : {}),
      };
      continue;
    }
    const nested = buildSelection(selection.selectionSet, state, context);
    for (const [name, spec] of Object.entries(nested.fields ?? {})) {
      if (name !== '__typename' && fields[name] === undefined) {
        fields[name] = spec;
      }
    }
    for (const [name, spec] of Object.entries(nested.fragments ?? {})) {
      fragments[name] = spec;
    }
  }

  // Injections sit directly after `__typename` (§3.5, and the golden layout).
  const parentPath = context.path.slice(0, -1);
  const fieldName = context.path[context.path.length - 1] ?? '';
  if (fieldName === 'edges' && isPaginated(state, parentPath)) {
    const cursor = state.schema.fieldType(context.parentType, 'cursor');
    injections['cursor'] = {
      type: cursor === undefined ? 'String' : getNamedType(cursor).name,
      modifiers: cursor === undefined ? 'String' : typeRefString(cursor),
      keyRaw: 'cursor',
      ...(cursor === undefined ? {} : isNonNullType(cursor) ? {} : { nullable: true }),
      ...(context.cascade ? { loading: { kind: 'value' as const } } : {}),
      visible: false,
    };
  }
  if (fieldName === 'pageInfo' && isPaginated(state, parentPath)) {
    const ordered: Record<string, FieldSpec> = { __typename: TYPENAME };
    for (const name of ['endCursor', 'hasNextPage', 'hasPreviousPage', 'startCursor']) {
      ordered[name] = pageInfoField(state, name, fields[name], context.cascade);
    }
    return {
      fields: ordered,
      ...(Object.keys(fragments).length === 0 ? {} : { fragments }),
    };
  }

  const operations = state.operations.get(key(context.path));
  return {
    fields: withInjections(fields, injections),
    ...(Object.keys(fragments).length === 0 ? {} : { fragments }),
    ...(operations === undefined ? {} : { operations }),
  };
}

function withInjections(
  fields: Record<string, FieldSpec>,
  injections: Record<string, FieldSpec>,
): Record<string, FieldSpec> {
  if (Object.keys(injections).length === 0) {
    return fields;
  }
  const result: Record<string, FieldSpec> = {};
  if (fields['__typename'] !== undefined) {
    result['__typename'] = TYPENAME;
  }
  Object.assign(result, injections);
  for (const [name, spec] of Object.entries(fields)) {
    if (name !== '__typename' && result[name] === undefined) {
      result[name] = spec;
    }
  }
  return result;
}

/**
 * True when a field's element selection is itself a loading frame: a list field
 * under a cascade with no `@loading(count:)`, whose elements are frames rather
 * than one placeholder list (`evolution_chain` in the golden, §7.2).
 */
function isFrameList(node: FieldNode, fieldType: GraphQLType, cascade: boolean): boolean {
  if (!cascade || listDepth(fieldType) === 0) {
    return false;
  }
  const count = findDirective(node, 'loading')?.arguments?.find(
    (entry) => entry.name.value === 'count',
  );
  return count === undefined;
}

function isPaginated(state: State, path: readonly string[]): boolean {
  return state.paginated.some((entry) => key(entry.path) === key(path));
}

function pageInfoField(
  state: State,
  name: string,
  existing: FieldSpec | undefined,
  cascade: boolean,
): FieldSpec {
  if (existing !== undefined) {
    return existing;
  }
  const type = state.schema.fieldType('PageInfo', name);
  return {
    type: type === undefined ? 'String' : getNamedType(type).name,
    modifiers: type === undefined ? 'String' : typeRefString(type),
    keyRaw: name,
    ...(type !== undefined && isNonNullType(type) ? {} : { nullable: true }),
    ...(cascade ? { loading: { kind: 'value' as const } } : {}),
    visible: false,
  };
}

interface FieldContext extends Context {
  readonly responseKey: string;
}

function buildField(node: FieldNode, state: State, context: FieldContext): FieldSpec | undefined {
  const fieldType = state.schema.fieldType(context.parentType, node.name.value);
  if (fieldType === undefined) {
    return undefined;
  }
  const named = getNamedType(fieldType);
  const path = [...context.path, context.responseKey];
  const loadingDirective = findDirective(node, 'loading');
  const paginateDirective = findDirective(node, 'paginate');
  const listDirective = findDirective(node, 'list');
  const cascade = context.cascade || loadingDirective !== undefined;

  const pagination =
    paginateDirective === undefined
      ? undefined
      : registerPagination(state, node, named.name, path, context.parentType);

  let child =
    node.selectionSet === undefined
      ? undefined
      : buildSelection(node.selectionSet, state, {
          parentType: named.name,
          path,
          cascade,
          root: false,
          frameList: isFrameList(node, fieldType, cascade),
        });

  if (child !== undefined && !isLeafType(named)) {
    child = injectKeys(child, state, named.name, path, cascade);
  }
  if (child !== undefined) {
    child = propagateFragments(child, named.name, state, context.cascade);
  }
  if (child !== undefined && pagination !== undefined && child.fields?.['pageInfo'] === undefined) {
    const ordered: Record<string, FieldSpec> = { __typename: TYPENAME };
    for (const name of ['endCursor', 'hasNextPage', 'hasPreviousPage', 'startCursor']) {
      ordered[name] = pageInfoField(state, name, undefined, cascade);
    }
    child = {
      ...child,
      fields: {
        ...child.fields,
        pageInfo: {
          type: 'PageInfo',
          modifiers: 'PageInfo!',
          keyRaw: 'pageInfo',
          selection: { fields: ordered },
          ...(cascade ? { loading: { kind: 'continue' as const } } : {}),
          visible: false,
        },
      },
    };
  }
  const list = listDirective === undefined ? undefined : buildList(state, listDirective, fieldType);
  const loading = loadingSpec(
    loadingDirective,
    cascade,
    child !== undefined,
    fieldType,
    context.frameList === true,
  );
  const directives = recordedDirectives(node);
  const updates = updatesFor(state, path, child);
  const args = node.arguments ?? [];

  return {
    type: context.responseKey === 'id' ? 'ID' : named.name,
    modifiers: typeRefString(fieldType),
    keyRaw: keyRawFor(context.responseKey, pagination, args),
    ...(context.responseKey === 'pageInfo' &&
    state.paginated.some((entry) => key(entry.path) === key(context.path))
      ? { visible: false }
      : {}),
    ...(child === undefined ? {} : { selection: child }),
    ...(isNonNullType(fieldType)
      ? pagination === undefined
        ? {}
        : { nullable: false }
      : { nullable: true }),
    ...(loading === undefined ? {} : { loading }),
    visible: !(
      context.responseKey === 'pageInfo' &&
      state.paginated.some((entry) => key(entry.path) === key(context.path))
    ),
    ...(list === undefined ? {} : { list }),
    ...(list === undefined || args.length === 0
      ? {}
      : { filters: Object.fromEntries(args.map((argument) => [argument.name.value, toGraphQLValue(argument.value)])) }),
    ...(pagination === undefined ? {} : { pagination }),
    ...(updates === undefined ? {} : { updates }),
    ...(directives.length === 0 ? {} : { directives }),
  };
}

/** Injects the key field of a composite type right after `__typename` (§3.5). */
function injectKeys(
  selection: SubscriptionSelection,
  state: State,
  typeName: string,
  path: readonly string[],
  cascade: boolean,
): SubscriptionSelection {
  const keys = state.schema.keyFieldsForType(typeName);
  const injections: Record<string, FieldSpec> = {};
  for (const name of keys) {
    if (selection.fields?.[name] !== undefined) {
      continue;
    }
    const type = state.schema.fieldType(typeName, name);
    if (type === undefined || !isLeafType(getNamedType(type))) {
      continue;
    }
    injections[name] = {
      type: name === 'id' ? 'ID' : getNamedType(type).name,
      modifiers: typeRefString(type),
      keyRaw: name,
      ...(isNonNullType(type) ? {} : { nullable: true }),
      ...(cascade ? { loading: { kind: 'value' as const } } : {}),
      visible: true,
    };
    state.injectedKeys.set(keyOf(path, name), typeName);
  }
  return { ...selection, fields: withInjections(selection.fields ?? {}, injections) };
}

/**
 * Adds spreads found in same-type descendant selections to this selection's
 * `fragments` map: the golden's `species` carries `SpeciesPreview`, which is
 * spread one level down on `evolution_chain` (same type), while `MoveDisplay`
 * (a different type) stays where it is.
 */
function propagateFragments(
  selection: SubscriptionSelection,
  typeName: string,
  state: State,
  cascade: boolean,
): SubscriptionSelection {
  const found: Record<string, FragmentSpec> = {};
  const walk = (current: SubscriptionSelection, depth: number): void => {
    for (const [name, spec] of Object.entries(current.fragments ?? {})) {
      const condition = state.index.fragments.get(name)?.typeCondition;
      if (condition !== undefined && intersectsTypes(state, condition, typeName)) {
        found[name] = spec;
      }
    }
    if (depth >= 6) {
      return;
    }
    for (const field of Object.values(current.fields ?? {})) {
      if (field.selection !== undefined) {
        walk(field.selection, depth + 1);
      }
    }
  };
  for (const field of Object.values(selection.fields ?? {})) {
    if (field.selection !== undefined) {
      walk(field.selection, 0);
    }
  }
  const additions: Record<string, FragmentSpec> = {};
  for (const name of Object.keys(found)) {
    if (selection.fragments?.[name] === undefined) {
      additions[name] = cascade ? { arguments: {}, loading: true } : { arguments: {} };
    }
  }
  return Object.keys(additions).length === 0
    ? selection
    : { ...selection, fragments: { ...selection.fragments, ...additions } };
}

function intersectsTypes(state: State, a: string, b: string): boolean {
  const left = state.schema.possibleTypes[a] ?? [a];
  const right = state.schema.possibleTypes[b] ?? [b];
  return left.some((name) => right.includes(name));
}

function loadingSpec(
  directive: DirectiveNode | undefined,
  cascade: boolean,
  composite: boolean,
  fieldType: GraphQLType,
  frameList: boolean,
): LoadingSpec | undefined {
  if (!cascade && directive === undefined) {
    return undefined;
  }
  const count = directive?.arguments?.find((entry) => entry.name.value === 'count')?.value;
  const literal = count?.kind === Kind.INT ? Number.parseInt(count.value, 10) : undefined;
  // A leaf inside the element selection of a frame-producing list is itself part
  // of the frame, which is what the golden `evolution_chain { id }` records.
  const kind = composite || frameList ? 'continue' : 'value';
  return {
    kind,
    ...(literal === undefined ? {} : { list: { depth: listDepth(fieldType), count: literal } }),
  };
}

function registerPagination(
  state: State,
  node: FieldNode,
  typeName: string,
  path: readonly string[],
  parentType: string,
): PaginationSpec | undefined {
  const mode = paginateMode(node, state);
  const args = node.arguments ?? [];
  const names = new Set(args.map((argument) => argument.name.value));
  const first = args.find((argument) => argument.name.value === 'first')?.value;
  const pageSize = first?.kind === Kind.INT ? Number.parseInt(first.value, 10) : 10;
  state.paginated.push({ path, mode, parentType, pageSize });
  const isConnection = state.schema.fieldType(typeName, 'edges') !== undefined;
  if (!isConnection) {
    return undefined;
  }
  const has = (name: string): boolean => state.schema.fieldType(typeName, name) !== undefined;
  const forward = has('first') || has('after');
  const backward = has('last') || has('before');
  const edges = state.schema.fieldType(typeName, 'edges');
  let element: GraphQLType | undefined = edges;
  while (element !== undefined && (isListType(element) || isNonNullType(element))) {
    element = element.ofType;
  }
  const cursor =
    element === undefined
      ? undefined
      : state.schema.fieldType(getNamedType(element).name, 'cursor');
  return {
    path,
    method: has('offset') || has('limit') ? 'offset' : 'cursor',
    mode,
    pageSize,
    embedded: state.isFragment,
    targetType: parentType,
    paginated: true,
    direction: forward && backward ? 'both' : forward ? 'forward' : backward ? 'backward' : 'both',
    supportsForward: names.has('first') || names.has('after'),
    supportsBackward: names.has('last') || names.has('before'),
    ...(cursor === undefined ? {} : { cursorType: getNamedType(cursor).name }),
  };
}

function refetchOf(state: State, paginated: PaginatedField): RefetchSpec {
  void state;
  return {
    path: paginated.path,
    method: 'cursor',
    mode: paginated.mode,
    pageSize: paginated.pageSize,
    embedded: false,
    targetType: paginated.parentType,
    paginated: true,
    direction: 'both',
  };
}

function buildList(
  state: State,
  directive: DirectiveNode,
  fieldType: GraphQLType,
): ListSpec | undefined {
  const name = directive.arguments?.find((entry) => entry.name.value === 'name')?.value;
  if (name?.kind !== Kind.STRING || name.value.length === 0) {
    return undefined;
  }
  const registered = state.index.lists.get(name.value);
  return {
    name: name.value,
    connection:
      registered?.connection ??
      false,
    type: registered?.type ?? getNamedType(fieldType).name,
  };
}

function recordedDirectives(node: FieldNode): readonly DirectiveSpec[] {
  const result: DirectiveSpec[] = [];
  for (const directive of node.directives ?? []) {
    const name = directive.name.value;
    if (name === 'paginate') {
      const mode = directive.arguments?.find((entry) => entry.name.value === 'mode')?.value;
      result.push({
        name,
        arguments: {
          mode: {
            kind: 'EnumValue',
            value: mode?.kind === Kind.ENUM ? mode.value : 'SinglePage',
          },
        },
      });
    } else if (name === 'include' || name === 'skip') {
      const args: Record<string, GraphQLValue> = {};
      for (const argument of directive.arguments ?? []) {
        args[argument.name.value] = toGraphQLValue(argument.value);
      }
      result.push({ name, arguments: args });
    }
  }
  return result;
}

/**
 * Merge directions for the fields of an Infinite connection (§6.8): pages
 * accumulate under one cache key, and each `pageInfo` field only merges in the
 * direction it belongs to.
 */
function updatesFor(
  state: State,
  path: readonly string[],
  child: SubscriptionSelection | undefined,
): readonly ('append' | 'prepend')[] | undefined {
  if (child === undefined) {
    return undefined;
  }
  const parent = path.slice(0, -1);
  const infinite = state.paginated.some(
    (entry) => key(entry.path) === key(parent) && entry.mode === 'Infinite',
  );
  if (!infinite) {
    return undefined;
  }
  const name = path[path.length - 1] ?? '';
  if (name === 'edges' || name === 'endCursor' || name === 'hasNextPage') {
    return ['append'];
  }
  if (name === 'startCursor' || name === 'hasPreviousPage') {
    return ['prepend'];
  }
  return undefined;
}

function paginateMode(node: FieldNode, state: State): 'SinglePage' | 'Infinite' {
  const value = findDirective(node, 'paginate')?.arguments?.find(
    (entry) => entry.name.value === 'mode',
  )?.value;
  const text = value?.kind === Kind.ENUM ? value.value : undefined;
  return text === 'Infinite' || text === 'SinglePage' ? text : state.config.defaultPaginateMode;
}

function keyRawFor(
  responseKey: string,
  pagination: PaginationSpec | undefined,
  args: readonly ArgumentNode[],
): string {
  const printed = args.map((argument) => printAst(argument));
  if (pagination?.mode === 'Infinite') {
    return printed.length === 0
      ? `${responseKey}::paginated`
      : `${responseKey}(${printed.join(', ')})::paginated`;
  }
  if (pagination?.mode === 'SinglePage') {
    const present = new Set(args.map((argument) => argument.name.value));
    for (const name of CURSOR_ARGUMENTS) {
      if (!present.has(name)) {
        printed.push(`${name}: null`);
      }
    }
  }
  return printed.length === 0 ? responseKey : `${responseKey}(${printed.join(', ')})`;
}

// ---------------------------------------------------------------------------
// Raw printing
// ---------------------------------------------------------------------------

interface PrintState {
  readonly schema: SchemaIndex;
  readonly paginated: readonly PaginatedField[];
  readonly listFragments: ReadonlySet<string>;
  readonly index: DocumentIndex;
}

/**
 * Prints a document's `raw`: the definition plus every transitively referenced
 * fragment, joined by a blank line with a trailing newline (§4.4a).
 */
export function printRaw(
  document: RawDocument,
  definition: OperationDefinitionNode | FragmentDefinitionNode,
  index: DocumentIndex,
  schema: SchemaIndex,
  paginated: readonly PaginatedField[],
): string {
  void document;
  const state: PrintState = {
    schema,
    paginated,
    index,
    listFragments: listFragmentNames(index),
  };
  const sourceOrder = definition.kind === Kind.FRAGMENT_DEFINITION;
  const parts = [printDefinition(definition, state, sourceOrder)];
  for (const name of transitiveSpreads(definition, index)) {
    const fragment = index.fragments.get(name)?.ast;
    if (fragment !== undefined) {
      parts.push(printDefinition(fragment, state, false));
    }
  }
  return `${parts.join('\n\n')}\n`;
}

function listFragmentNames(index: DocumentIndex): ReadonlySet<string> {
  const names = new Set<string>();
  for (const list of index.lists.values()) {
    for (const action of ['insert', 'remove', 'toggle']) {
      names.add(`${list.name}_${action}`);
    }
  }
  return names;
}

function printDefinition(
  definition: OperationDefinitionNode | FragmentDefinitionNode,
  state: PrintState,
  sourceOrder: boolean,
): string {
  const header =
    definition.kind === Kind.FRAGMENT_DEFINITION
      ? `fragment ${definition.name.value} on ${definition.typeCondition.name.value}`
      : `${definition.operation}${definition.name === undefined ? '' : ` ${definition.name.value}`}${printVariables(definition)}`;
  const root =
    definition.kind === Kind.FRAGMENT_DEFINITION
      ? definition.typeCondition.name.value
      : rootTypeOf(operationKind(definition.operation), state.schema);
  const body = printSelections(definition.selectionSet, state, {
    parentType: root,
    path: [],
    depth: 1,
    sourceOrder,
    fragmentDefinition: definition.kind === Kind.FRAGMENT_DEFINITION,
  });
  return `${header} {\n${body}\n}`;
}

function operationKind(operation: string): ArtifactKind {
  return operation === 'mutation'
    ? 'mutation'
    : operation === 'subscription'
      ? 'subscription'
      : 'query';
}

function printVariables(definition: OperationDefinitionNode): string {
  const variables = definition.variableDefinitions ?? [];
  return variables.length === 0
    ? ''
    : `(${variables.map((variable) => printAst(variable)).join(', ')})`;
}

interface Entry {
  readonly name: string;
  readonly text: string;
  readonly spread: boolean;
}

function printSelections(
  selectionSet: SelectionSetNode,
  state: PrintState,
  options: {
    readonly parentType: string;
    readonly path: readonly string[];
    readonly depth: number;
    readonly sourceOrder: boolean;
    readonly fragmentDefinition?: boolean;
  },
): string {
  const indent = '    '.repeat(options.depth);
  const entries: Entry[] = [];
  const present = new Set<string>();
  const paginatedHere = state.paginated.some((entry) => key(entry.path) === key(options.path));
  const isEdge =
    options.path[options.path.length - 1] === 'edges' &&
    state.paginated.some(
      (entry) => key(entry.path) === key(options.path.slice(0, -1)) && entry.mode === 'SinglePage',
    );
  const isPageInfo =
    options.path[options.path.length - 1] === 'pageInfo' &&
    state.paginated.some((entry) => key(entry.path) === key(options.path.slice(0, -1)));

  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FRAGMENT_SPREAD) {
      if (state.listFragments.has(selection.name.value)) {
        continue;
      }
      entries.push({ name: selection.name.value, text: printNode(selection), spread: true });
      continue;
    }
    if (selection.kind === Kind.INLINE_FRAGMENT) {
      const condition = selection.typeCondition?.name.value;
      const inner = printSelections(selection.selectionSet, state, {
        parentType: condition ?? options.parentType,
        path: options.path,
        depth: options.depth + 1,
        sourceOrder: options.sourceOrder,
      });
      entries.push({
        name: condition ?? '',
        text: `...${condition === undefined ? '' : ` on ${condition}`} {\n${inner}\n${indent}}`,
        spread: true,
      });
      continue;
    }
    const responseKey = selection.alias?.value ?? selection.name.value;
    present.add(responseKey);
    entries.push({
      name: responseKey,
      text: printField(selection, state, options, responseKey),
      spread: false,
    });
  }

  if (isEdge && !present.has('cursor')) {
    entries.push({ name: 'cursor', text: 'cursor', spread: false });
  }
  if (isPageInfo) {
    for (const name of ['endCursor', 'hasNextPage', 'hasPreviousPage', 'startCursor']) {
      if (!present.has(name)) {
        entries.push({ name, text: name, spread: false });
      }
    }
  }
  if (paginatedHere && !present.has('pageInfo')) {
    const inner = ['__typename', 'endCursor', 'hasNextPage', 'hasPreviousPage', 'startCursor']
      .map((name) => `${'    '.repeat(options.depth + 1)}${name}`)
      .join('\n');
    entries.push({
      name: 'pageInfo',
      text: `pageInfo {\n${inner}\n${indent}}`,
      spread: false,
    });
  }

  if (
    !present.has('__typename') &&
    (options.path.length > 0 || options.sourceOrder || options.fragmentDefinition === true)
  ) {
    entries.push({ name: '__typename', text: '__typename', spread: false });
  }
  const ordered = options.sourceOrder ? entries : sortEntries(entries);
  return ordered.map((entry) => `${indent}${entry.text}`).join('\n');
}

/** Operations print sorted with `__typename` first and spreads last (§4.6). */
function sortEntries(entries: readonly Entry[]): readonly Entry[] {
  const typename = entries.filter((entry) => !entry.spread && entry.name === '__typename');
  const fields = entries
    .filter((entry) => !entry.spread && entry.name !== '__typename')
    .toSorted((a, b) => a.name.localeCompare(b.name));
  const spreads = entries
    .filter((entry) => entry.spread)
    .toSorted((a, b) => a.name.localeCompare(b.name));
  return [...typename, ...fields, ...spreads];
}

function printField(
  node: FieldNode,
  state: PrintState,
  options: {
    readonly parentType: string;
    readonly path: readonly string[];
    readonly depth: number;
    readonly sourceOrder: boolean;
  },
  responseKey: string,
): string {
  const path = [...options.path, responseKey];
  const paginatedHere = state.paginated.find(
    (entry) => key(entry.path) === key(path) && entry.mode === 'SinglePage',
  );
  const args = (node.arguments ?? []).map((argument) => printAst(argument));
  if (paginatedHere !== undefined) {
    const present = new Set((node.arguments ?? []).map((argument) => argument.name.value));
    for (const name of CURSOR_ARGUMENTS) {
      if (!present.has(name)) {
        args.push(`${name}: null`);
      }
    }
  }
  const alias = node.alias === undefined ? '' : `${node.alias.value}: `;
  const head = `${alias}${node.name.value}${args.length === 0 ? '' : `(${args.join(', ')})`}`;
  if (node.selectionSet === undefined) {
    return head;
  }
  const named = state.schema.fieldType(options.parentType, node.name.value);
  const inner = printSelections(node.selectionSet, state, {
    parentType: named === undefined ? options.parentType : getNamedType(named).name,
    path,
    depth: options.depth + 1,
    sourceOrder: options.sourceOrder,
  });
  return `${head} {\n${inner}\n${'    '.repeat(options.depth)}}`;
}

function printNode(node: SelectionNode): string {
  const text = printAst(node);
  return text.replaceAll(/\s*\n\s*/g, ' ');
}

/** Re-exported for the emitter's `@pageInfo` injection and for tests. */
export { TYPENAME as typenameFieldSpec };
