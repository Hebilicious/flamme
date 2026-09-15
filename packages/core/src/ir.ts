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
  isInterfaceType,
  isLeafType,
  isListType,
  isNonNullType,
  isObjectType,
  print as printAst,
  type DirectiveNode,
  type DocumentNode,
  type FieldNode,
  type FragmentDefinitionNode,
  type FragmentSpreadNode,
  type GraphQLInputType,
  type GraphQLSchema,
  type GraphQLType,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type TypeNode,
  type ValueNode,
} from 'graphql';

import type {
  ArtifactKind,
  CachePolicy,
  DeferredSpec,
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
  WhenCondition,
} from './contract.js';
import type { ResolvedConfig } from './config.js';
import type { RawDocument } from './extract.js';
import { hashDocument } from './hash.js';
import { compareNames } from './naming.js';
import {
  CURSOR_ARGUMENTS,
  cursorArgumentPlan,
  type CursorArgumentPlan,
  type CursorVariableBinding,
} from './paginate.js';
import { listDepth, typeRefString, type SchemaIndex } from './schema.js';
import {
  directiveStringArgument,
  findDirective,
  listFragmentAction,
  PASS_THROUGH_DIRECTIVES,
  type DocumentIndex,
  type FragmentDefinition,
} from './validate.js';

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
  /** Every `@defer`/`@stream` target the document declares, in source order (§7.13). */
  readonly deferred?: readonly DeferredSpec[];
  /**
   * The companion query a paginated fragment's pages are sent as
   * (`<FragmentName>_Pagination_Query`), when one was generated. The Rust backend
   * generates companions; the oracle does not (§3).
   */
  readonly paginationCompanion?: string;
  /** `true` when a field of the document is marked `@optimisticKey` (§7.14). */
  readonly optimisticKeys?: boolean;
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
  /** `cursor` for a connection, `offset` for a list (Houdini's `selection.go:1099-1104`). */
  readonly method: 'cursor' | 'offset';
  /** `both`, `forward` or `backward`, from the schema's directional support. */
  readonly direction: 'both' | 'forward' | 'backward';
  readonly parentType: string;
  readonly pageSize: number;
}

/** The cursor-variable bindings a `@paginate` field needs, keyed by argument name. */
type InjectedVariables = ReadonlyMap<string, CursorVariableBinding>;

interface State {
  readonly schema: SchemaIndex;
  readonly config: ResolvedConfig;
  readonly index: DocumentIndex;
  readonly isFragment: boolean;
  readonly injectedKeys: Map<string, string>;
  readonly injectedVariables: Map<string, CursorVariableBinding>;
  /** The document's variable definitions that carry a default, for `pageSize`. */
  readonly variableDefaults: ReadonlyMap<string, ValueNode>;
  readonly paginated: PaginatedField[];
  readonly lists: string[];
  readonly operations: Map<string, ListOperation[]>;
  /** The `@defer`/`@stream` targets found while walking the document (§7.13). */
  readonly deferred: DeferredSpec[];
  /** Labels already handed out, so a derived label never collides with an explicit one. */
  readonly deferredLabels: Set<string>;
  /** `true` once a field marked `@optimisticKey` was built (§7.14). */
  optimisticKeys: boolean;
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
    injectedVariables: new Map(),
    variableDefaults: definitionVariableDefaults(definition),
    paginated: [],
    lists: [],
    operations: new Map(),
    deferred: [],
    deferredLabels: new Set(),
    optimisticKeys: false,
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

  // Houdini emits one `refetch` block per paginated document, in either mode
  // (`selection.go:1087-1114`); at most one field can pair with it (FLM1009).
  const paginated = state.paginated[0];
  const raw = printRaw(
    document,
    definition,
    index,
    schema,
    state.paginated.length > 0 ? state.paginated : [],
    state.injectedVariables,
  );

  return {
    name: document.name,
    kind: document.kind,
    raw,
    hash: hashDocument(raw),
    file: document.file,
    source: document.relativePath,
    rootType,
    selection,
    input: buildInput(definition, schema, state.injectedVariables),
    ...(paginated === undefined ? {} : { refetch: refetchOf(state, paginated) }),
    pluginData: buildPluginData(definition),
    ...(loading === undefined ? {} : { enableLoadingState: loading }),
    ...(document.kind === 'query'
      ? { policy: policyOf(definition, config), partial: partialOf(definition, config) }
      : {}),
    paginated: state.paginated.map((entry) => entry.path),
    lists: state.lists,
    ...(state.deferred.length === 0 ? {} : { deferred: state.deferred }),
    ...(state.optimisticKeys ? { optimisticKeys: true } : {}),
    injectedKeys: state.injectedKeys,
    fragmentTypes: new Map(
      [...index.fragments].map(([name, value]) => [name, value.typeCondition]),
    ),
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

function policyOf(
  definition: DocumentNode['definitions'][number],
  config: ResolvedConfig,
): CachePolicy {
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

function partialOf(
  definition: DocumentNode['definitions'][number],
  config: ResolvedConfig,
): boolean {
  const directive = 'directives' in definition ? findDirective(definition, 'cache') : undefined;
  const value = directive?.arguments?.find((entry) => entry.name.value === 'partial')?.value;
  return value?.kind === Kind.BOOLEAN ? value.value : config.defaultPartial;
}

function buildPluginData(
  definition: DocumentNode['definitions'][number],
): Readonly<Record<string, unknown>> {
  const directive = 'directives' in definition ? findDirective(definition, 'dedupe') : undefined;
  if (directive === undefined) {
    return {};
  }
  const cancelFirst = directive.arguments?.find(
    (entry) => entry.name.value === 'cancelFirst',
  )?.value;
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
  injected: InjectedVariables = new Map(),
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
    // §6.8/§7.3: the cursor variables `cursorHandlers` sends are part of the document's
    // input, so a user may pass them and `marshalInputs` applies a literal's default.
    for (const name of CURSOR_ARGUMENTS) {
      const variable = injected.get(name);
      if (variable === undefined || fields[name] !== undefined) {
        continue;
      }
      fields[name] = variable.type;
      if (variable.defaultValue !== undefined) {
        defaults[name] = valueFromAst(variable.defaultValue);
      }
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
  /** The GraphQL field name whose selection this is (`myEdges` aliases `edges`). */
  readonly fieldName?: string;
  /** Fragments currently being inlined, so a cycle cannot recurse forever. */
  readonly inlining?: readonly string[];
}

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

/** Builds one selection set; insertion order is the source order (§4.6). */
function buildSelection(
  selectionSet: SelectionSetNode,
  state: State,
  context: Context,
): SubscriptionSelection {
  const fields: Record<string, FieldSpec> = {};
  const fragments: Record<string, FragmentSpec> = {};
  const injections: Record<string, FieldSpec> = {};
  // Fields every possible type of the parent has, i.e. everything not contributed
  // by an inline fragment: the `%other` branch of the §9.2 union and the common
  // part of every concrete branch.
  const common: Record<string, FieldSpec> = {};
  const branches: Record<string, SubscriptionSelection> = {};
  if (context.root || context.path.length > 0) {
    fields['__typename'] = TYPENAME;
    common['__typename'] = TYPENAME;
  }

  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      const responseKey = selection.alias?.value ?? selection.name.value;
      const spec = buildField(selection, state, { ...context, responseKey });
      if (spec !== undefined) {
        // A repeated response key merges its sub-selection instead of replacing it
        // (two mergeable selections are one response key, §9.2).
        fields[responseKey] = mergeFieldSpec(fields[responseKey], spec);
        common[responseKey] = mergeFieldSpec(common[responseKey], spec);
      }
      continue;
    }
    if (selection.kind === Kind.FRAGMENT_SPREAD) {
      const action = listFragmentAction(selection.name.value);
      if (action !== undefined) {
        const operations = state.operations.get(key(context.path)) ?? [];
        // §7.10: the spread's own `@append`/`@prepend` decides the position (the configured default
        // only fills in when neither is present), and `@listTarget(name:)` names the list the
        // operation lands in. A named list is exactly one list, so the target is `single` whatever
        // `defaultListTarget` says.
        const listTarget = directiveStringArgument(findDirective(selection, 'listTarget'), 'name');
        operations.push({
          action: action.action,
          list: listTarget ?? action.list,
          position: listPositionOf(selection, state),
          target: listTarget === undefined ? state.config.defaultListTarget : 'single',
        });
        state.operations.set(key(context.path), operations);
        continue;
      }
      const fragment = state.index.fragments.get(selection.name.value);
      if (fragment === undefined) {
        continue;
      }
      const loading = context.cascade || findDirective(selection, 'loading') !== undefined;
      const masked = spreadIsMasked(selection, state);
      const when = whenDirectivesOf(selection);
      const required = findDirective(selection, 'required') !== undefined;
      // §7.13: `@defer` on the spread. The directive stays in `raw` (the server must apply it),
      // and the artifact records the target so the runtime can merge the patch at `path` and
      // report the fragment's data as still arriving.
      const deferDirective = findDirective(selection, 'defer');
      const defer =
        deferDirective === undefined
          ? undefined
          : fragmentDeferSpec(state, deferDirective, context.path, selection.name.value);
      if (defer !== undefined) {
        state.deferred.push(defer);
      }
      // §7.12: an unmasked spread contributes its fields as the parent's own and
      // gets **no** ` $fragments` entry: the child composable cannot be used with
      // the parent's data, which is the point of `@mask_disable`.
      if (masked) {
        fragments[selection.name.value] = mergeFragmentSpec(fragments[selection.name.value], {
          arguments: {},
          ...(loading ? { loading: true } : {}),
          ...(when.length === 0 ? {} : { when: whenConditions(when) }),
          ...(defer === undefined ? {} : { defer }),
        });
      }
      // The spread's fields are inlined into this selection; masking is a
      // read-time concern expressed by the `visible` flag (D3, §3.5). A cycle is
      // FLM1006 and never reaches here for a valid project, but the reference
      // stays in `fragments` rather than recursing forever.
      if (context.inlining?.includes(fragment.name) !== true) {
        inlineFragment(
          fields,
          fragments,
          common,
          fragment,
          state,
          {
            parentType: fragment.typeCondition,
            path: context.path,
            cascade: loading,
            root: false,
            ...(context.fieldName === undefined ? {} : { fieldName: context.fieldName }),
            inlining: [...(context.inlining ?? []), fragment.name],
          },
          masked,
          when,
          required,
          defer,
        );
      }
      continue;
    }
    // An inline fragment: its type condition becomes the parent type of the nested
    // selection, so a field that exists only on the concrete type is kept (A1), and
    // the branch is recorded for the §9.2 discriminated union.
    const condition = selection.typeCondition?.name.value;
    // §7.13: `@defer` on an inline fragment. The selection stays in the artifact (the parent reads
    // its fields as optional), and the metadata tells the runtime which patch completes it.
    const inlineDeferDirective = findDirective(selection, 'defer');
    const inlineDefer =
      inlineDeferDirective === undefined
        ? undefined
        : fragmentDeferSpec(state, inlineDeferDirective, context.path, undefined);
    if (inlineDefer !== undefined) {
      state.deferred.push(inlineDefer);
    }
    const raw = buildSelection(selection.selectionSet, state, {
      ...context,
      parentType: condition ?? context.parentType,
    });
    // The mark has to sit on the branch selection too, not only on the parent's flattened fields:
    // §9.2 renders an inline fragment on an abstract position from `abstractFields`, and a field
    // there would otherwise stay required while its patch is still outstanding.
    const nested = inlineDefer === undefined ? raw : markDeferredSelection(raw, inlineDefer);
    for (const [name, spec] of Object.entries(nested.fields ?? {})) {
      if (name === '__typename') {
        continue;
      }
      fields[name] = mergeFieldSpec(fields[name], spec);
      if (condition === undefined) {
        common[name] = mergeFieldSpec(common[name], spec);
      }
    }
    for (const [name, spec] of Object.entries(nested.fragments ?? {})) {
      fragments[name] ??= spec;
    }
    if (condition !== undefined) {
      branches[condition] = mergeSelection(
        branches[condition] ?? { fields: {} },
        withoutTypename(nested),
      );
    }
  }

  // Injections sit directly after `__typename` (§3.5, and the golden layout).
  const parentPath = context.path.slice(0, -1);
  const fieldName = context.fieldName ?? '';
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

  const abstractFields = abstractFieldsOf(withInjections(common, injections), branches);
  return {
    fields: withInjections(fields, injections),
    ...(Object.keys(fragments).length === 0 ? {} : { fragments }),
    ...(abstractFields === undefined ? {} : { abstractFields }),
  };
}

/**
 * The §9.2 abstract union: one branch per inline-fragment condition, each the
 * parent's own fields plus that branch's, and an explicit `%other` fallback so an
 * exhaustive `switch` needs no default and a new schema type cannot silently
 * change a component's behaviour.
 */
function abstractFieldsOf(
  common: Readonly<Record<string, FieldSpec>>,
  branches: Readonly<Record<string, SubscriptionSelection>>,
): Record<string, SubscriptionSelection> | undefined {
  const conditions = Object.keys(branches);
  if (conditions.length === 0) {
    return undefined;
  }
  const result: Record<string, SubscriptionSelection> = {};
  const base: SubscriptionSelection = { fields: { ...common } };
  for (const condition of conditions) {
    result[condition] = mergeSelection(
      base,
      withoutTypename(branches[condition] ?? { fields: {} }),
    );
  }
  result['%other'] = base;
  return result;
}

function withoutTypename(selection: SubscriptionSelection): SubscriptionSelection {
  const fields: Record<string, FieldSpec> = {};
  for (const [name, spec] of Object.entries(selection.fields ?? {})) {
    if (name !== '__typename') {
      fields[name] = spec;
    }
  }
  return {
    fields,
    ...(selection.fragments === undefined ? {} : { fragments: selection.fragments }),
    ...(selection.abstractFields === undefined ? {} : { abstractFields: selection.abstractFields }),
  };
}

/**
 * Merges two specs for the same response key, deep-merging their selections (A6).
 *
 * Visibility is a union, not a race: a field selected directly (visible) and again
 * through a masked spread (invisible) is the parent's own visible field, and losing
 * that would drop it from `$result` entirely.
 *
 * `@when`/`@when_not` entries merge as a disjunction: a field contributed by several conditional
 * spreads is in the selection when any one of their conditions holds, and a field that is also
 * selected without a condition stays unconditional (so all `when` entries are dropped).
 */
function mergeFieldSpec(existing: FieldSpec | undefined, spec: FieldSpec): FieldSpec {
  if (existing === undefined) {
    return spec;
  }
  const base = existing.visible === true || spec.visible !== true ? existing : spec;
  const directives = mergeFieldDirectives(existing, spec);
  let merged: FieldSpec =
    directives === undefined ? withoutDirectives(base) : { ...base, directives };
  // `@required` is a claim about the response key, so it survives a merge with a nullable
  // occurrence of the same key: the user asserted the field is always there.
  if (existing.required === true || spec.required === true) {
    merged = asRequired(merged);
  }
  // `@defer`/`@stream` is a claim about the response key too: a key that arrives in a patch is
  // optional in the merged type even when another selection of it is eager.
  const defer = existing.defer ?? spec.defer;
  if (defer !== undefined) {
    merged = { ...merged, defer };
  }
  const left = existing.selection;
  const right = spec.selection;
  if (left === undefined && right === undefined) {
    return merged;
  }
  if (left === undefined || right === undefined) {
    return { ...merged, selection: left ?? right ?? { fields: {} } };
  }
  return { ...merged, selection: mergeSelection(left, right) };
}

/** A copy of `spec` marked `@required`: non-null, so the artifact carries no `nullable` flag. */
function asRequired(spec: FieldSpec): FieldSpec {
  const { nullable, ...rest } = spec;
  void nullable;
  return { ...rest, required: true };
}

/** `true` for the compiler-only conditional-selection directives. */
function isWhenDirective(directive: DirectiveSpec): boolean {
  return directive.name === 'when' || directive.name === 'when_not';
}

/** The identity of one condition, so two spreads with the same one merge to a single entry. */
function whenDirectiveKey(directive: DirectiveSpec): string {
  const argument = directive.arguments['argument'];
  return `${directive.name}:${argument?.kind === 'StringValue' ? argument.value : ''}`;
}

/**
 * The directive list of a merged field: the conditional entries are the union of both sides
 * (deduplicated, because they are a disjunction), the pass-through ones come from the winning
 * visibility spec as before. A side with no conditional entry is an unconditional selection, which
 * clears them all.
 */
function mergeFieldDirectives(
  existing: FieldSpec,
  spec: FieldSpec,
): readonly DirectiveSpec[] | undefined {
  const left = existing.directives ?? [];
  const right = spec.directives ?? [];
  const base = existing.visible === true || spec.visible !== true ? left : right;
  const passthrough = base.filter((directive) => !isWhenDirective(directive));
  const leftWhen = left.filter(isWhenDirective);
  const rightWhen = right.filter(isWhenDirective);
  const when =
    leftWhen.length === 0 || rightWhen.length === 0
      ? []
      : [
          ...new Map(
            [...leftWhen, ...rightWhen].map((directive) => [
              whenDirectiveKey(directive),
              directive,
            ]),
          ).values(),
        ];
  if (passthrough.length === 0 && when.length === 0) {
    return undefined;
  }
  return [...passthrough, ...when];
}

/** A copy of `spec` without its `directives` member (used when a merge clears them). */
function withoutDirectives(spec: FieldSpec): FieldSpec {
  const { directives, ...rest } = spec;
  void directives;
  return rest;
}

/**
 * Merges two `fragments` map entries for one fragment name. `arguments` follow the caller's
 * overwrite/first-wins rule; `loading` and the conditions are unions, and an occurrence without a
 * condition (or with `@loading`) makes the entry unconditional.
 */
function mergeFragmentSpec(existing: FragmentSpec | undefined, spec: FragmentSpec): FragmentSpec {
  if (existing === undefined) {
    return spec;
  }
  const loading = existing.loading === true || spec.loading === true;
  const when =
    existing.when === undefined || spec.when === undefined
      ? undefined
      : [
          ...new Map(
            [...existing.when, ...spec.when].map((condition) => [
              `${condition.polarity}:${condition.variable}`,
              condition,
            ]),
          ).values(),
        ];
  return {
    arguments: spec.arguments,
    ...(loading ? { loading: true } : {}),
    ...(when === undefined ? {} : { when }),
    // The spread is deferred when any occurrence of it is: the patch still has to be awaited.
    ...(existing.defer === undefined && spec.defer === undefined
      ? {}
      : { defer: existing.defer ?? spec.defer }),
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
    // Keep the selection's own spec: a user field aliased *to* `__typename` is a
    // normal selected field and must stay `visible` (A15).
    result['__typename'] = fields['__typename'];
  }
  Object.assign(result, injections);
  for (const [name, spec] of Object.entries(fields)) {
    if (name !== '__typename' && result[name] === undefined) {
      result[name] = spec;
    }
  }
  return result;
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
  // `__typename` is a meta field: it is not in the schema's field map, but it is
  // selectable (and aliasable) like any other field (A15). The unaliased form keeps
  // the shared constant, which is how the emitter recognises the injected field.
  if (node.name.value === '__typename') {
    return context.responseKey === '__typename'
      ? TYPENAME
      : { type: 'String', modifiers: 'String!', keyRaw: '__typename', visible: true };
  }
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
  // §6.8/§7.3: a paginated field's page arguments must be variables, because the runtime
  // sends the page's cursors per request (`cursorHandlers`); frozen literals would make
  // every page request identical. The bindings are recorded once per document, and which
  // arguments they are follows the field's value type.
  // The offset list form is Rust-only: the oracle only ever plans cursors.
  const cursorPlan = pagination === undefined ? undefined : cursorArgumentPlan(node);
  for (const variable of cursorPlan?.variables ?? []) {
    state.injectedVariables.set(variable.name, variable);
  }

  let child =
    node.selectionSet === undefined
      ? undefined
      : buildSelection(node.selectionSet, state, {
          parentType: named.name,
          path,
          cascade,
          root: false,
          fieldName: node.name.value,
        });

  if (child !== undefined && !isLeafType(named)) {
    child = injectKeys(child, state, named.name, path, cascade);
  }
  // Houdini injects `pageInfo` for a connection only (`addFields.go:191-206`); an
  // offset-paginated list has no page info at all.
  if (
    child !== undefined &&
    pagination?.paginated === true &&
    child.fields?.['pageInfo'] === undefined
  ) {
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
  // A `@paginate` connection whose document selects only `nodes` still needs `edges`: the runtime
  // hangs the edge a local insert synthesizes on it, and a page write has nowhere to land without
  // it. The reference repairs the selection the same way (`lists/validate.go:953-1020`,
  // `review-f3`).
  if (child !== undefined && pagination?.paginated === true && child.fields?.['edges'] === undefined) {
    const edges = injectedEdges(state, named.name, path, cascade);
    if (edges !== undefined) {
      child = { ...child, fields: { ...child.fields, edges } };
    }
  }
  // §7.10: `@paginate(name:)` enrols the connection in the list system, so the field
  // carries the same `list` spec `@list(name:)` would write. `@list` wins when both are
  // present, which validation rejects anyway.
  const listDirectiveForList = listDirective ?? paginateDirective;
  const list =
    listDirectiveForList === undefined
      ? undefined
      : buildList(state, listDirectiveForList, fieldType);
  const loading = loadingSpec(loadingDirective, cascade, child !== undefined, fieldType);
  const resolvedMode =
    paginateDirective === undefined ? undefined : (pagination?.mode ?? paginateMode(node, state));
  const directives = recordedDirectives(node, resolvedMode);
  const updates = updatesFor(state, path, child, node.name.value, pagination);
  const args = node.arguments ?? [];
  const operations = state.operations.get(key(path));
  const abstract =
    state.schema.possibleTypes[named.name] !== undefined &&
    (state.schema.possibleTypes[named.name]?.length ?? 0) > 0;
  // `@required` on this field makes it non-null; a required *child* makes this field the nearest
  // nullable ancestor the child's null bubbles to, so the compiler marks it nullable even when the
  // schema calls it non-null (that is what keeps the generated type honest).
  const required = findDirective(node, 'required') !== undefined;
  const childHasRequired = child !== undefined && selectionHasRequiredChild(child);
  // §7.14: the field that will hold a created record's server id. The runtime writes an optimistic
  // record whose key is unresolved under a generated id when this is set, so the document records
  // the flag too (the artifact-level member is what the emitter writes).
  const optimisticKey = findDirective(node, 'optimisticKey') !== undefined;
  if (optimisticKey) {
    state.optimisticKeys = true;
  }
  // §7.13: `@stream` is real GraphQL the server applies, so it stays in `raw`; the artifact records
  // the target so the runtime can append the `items` patches and report the list as still arriving.
  const streamDirective = findDirective(node, 'stream');
  const stream =
    streamDirective === undefined ? undefined : streamDeferSpec(state, streamDirective, path);
  if (stream !== undefined) {
    state.deferred.push(stream);
  }

  return {
    type: named.name,
    modifiers: typeRefString(fieldType),
    // §3.2: `keyRaw` is the **field name** plus arguments, never the response key. Two documents
    // that alias the same schema field share one cache slot (`title: name` updates `name`), two
    // aliases of different fields never collide, and the runtime can find an aliased connection's
    // `edges`/`pageInfo` by field name and index them by response key (C3, C7).
    keyRaw: keyRawFor(node.name.value, pagination, args, cursorPlan),
    ...(context.responseKey === 'pageInfo' &&
    state.paginated.some((entry) => key(entry.path) === key(context.path))
      ? { visible: false }
      : {}),
    ...(child === undefined ? {} : { selection: child }),
    ...(required
      ? {}
      : isNonNullType(fieldType) && !childHasRequired
        ? pagination === undefined
          ? {}
          : { nullable: false }
        : { nullable: true }),
    ...(required ? { required: true } : {}),
    ...(optimisticKey ? { optimisticKey: true } : {}),
    ...(loading === undefined ? {} : { loading }),
    // A field the user selected is visible; only compiler-injected fields
    // (`__typename`, injected keys, injected `pageInfo`/`edges`) are not.
    visible: true,
    ...(list === undefined ? {} : { list }),
    ...(list === undefined || args.length === 0
      ? {}
      : {
          filters: Object.fromEntries(
            args.map((argument) => [argument.name.value, toGraphQLValue(argument.value)]),
          ),
        }),
    ...(pagination === undefined ? {} : { pagination }),
    ...(updates === undefined ? {} : { updates }),
    ...(directives.length === 0 ? {} : { directives }),
    ...(operations === undefined ? {} : { operations }),
    ...(stream === undefined ? {} : { defer: stream }),
    ...(abstract && child?.abstractFields !== undefined
      ? {
          abstract: true,
          abstractFields: child.abstractFields,
          ...(childHasRequired ? { abstractHasRequired: true } : {}),
        }
      : {}),
  };
}

/**
 * `true` when one of the selection's own fields (or one of its abstract branches' own fields)
 * carries `@required`. Only the direct children count: the required field's null bubbles exactly
 * one level, to the field that holds the selection, and that field is the one marked nullable.
 */
function selectionHasRequiredChild(selection: SubscriptionSelection): boolean {
  const direct = Object.values(selection.fields ?? {}).some((spec) => spec.required === true);
  if (direct) {
    return true;
  }
  return Object.values(selection.abstractFields ?? {}).some((branch) =>
    Object.values(branch.fields ?? {}).some((spec) => spec.required === true),
  );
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

/** True when the spread's fields stay hidden from the parent's own result (D3). */
function spreadIsMasked(node: FragmentSpreadNode, state: State): boolean {
  if (findDirective(node, 'mask_disable') !== undefined) {
    return false;
  }
  if (findDirective(node, 'mask_enable') !== undefined) {
    return true;
  }
  return state.config.defaultFragmentMasking === 'enable';
}

/**
 * Inlines one spread's fields into the enclosing selection. Masked spreads
 * contribute their fields with `visible: false`, so a masked read drops them
 * while the cache still writes them; `@mask_disable` keeps them visible. Nested
 * spreads recurse through `buildSelection`, which emits their own `fragments`
 * entry at the depth they occur (§3.5, §7.7).
 *
 * `when` carries the spread's `@when`/`@when_not` conditions: they are attached to every field the
 * spread contributes, so the read and the write can drop exactly those fields, and `mergeFieldSpec`
 * keeps a field selected unconditionally free of them. `required` is `@required` on the spread: it
 * marks every field the spread contributes non-null, which is the spread-level form of the
 * directive.
 */
function inlineFragment(
  fields: Record<string, FieldSpec>,
  fragments: Record<string, FragmentSpec>,
  common: Record<string, FieldSpec>,
  fragment: FragmentDefinition,
  state: State,
  context: Context,
  masked: boolean,
  when: readonly DirectiveSpec[] = [],
  required = false,
  defer?: DeferredSpec,
): void {
  const raw = buildSelection(fragment.ast.selectionSet, state, context);
  // Masking is recursive: every field the spread contributes, at every depth,
  // stays out of the parent's own result.
  const built = masked ? hideSelection(raw) : raw;
  for (const [name, spec] of Object.entries(built.fields ?? {})) {
    const contributed = markSpread(spec, when, required, defer);
    if (name === '__typename') {
      fields[name] ??= contributed;
      continue;
    }
    fields[name] = mergeFieldSpec(fields[name], contributed);
    common[name] = mergeFieldSpec(common[name], contributed);
  }
  for (const [name, spec] of Object.entries(built.fragments ?? {})) {
    fragments[name] = mergeFragmentSpec(fragments[name], spec);
  }
}

/** The marks one spread puts on the fields it contributes: its conditions, `@required`, `@defer`. */
function markSpread(
  spec: FieldSpec,
  when: readonly DirectiveSpec[],
  required: boolean,
  defer?: DeferredSpec,
): FieldSpec {
  const withWhen =
    when.length === 0 ? spec : { ...spec, directives: [...(spec.directives ?? []), ...when] };
  const withRequired = required ? asRequired(withWhen) : withWhen;
  return defer === undefined ? withRequired : asDeferred(withRequired, defer);
}

/** The `@when`/`@when_not` directives of a spread, as the artifact records them on its fields. */
function whenDirectivesOf(node: FragmentSpreadNode): readonly DirectiveSpec[] {
  const result: DirectiveSpec[] = [];
  for (const directive of node.directives ?? []) {
    const name = directive.name.value;
    if (name !== 'when' && name !== 'when_not') {
      continue;
    }
    const argument = directive.arguments?.find((entry) => entry.name.value === 'argument')?.value;
    if (argument?.kind !== Kind.STRING) {
      continue; // FLM1011 already reported it; the IR records nothing it cannot evaluate
    }
    result.push({
      name,
      arguments: { argument: { kind: 'StringValue', value: argument.value } },
    });
  }
  return result;
}

/** The `when` metadata of a spread's `fragments` entry: the same conditions, variable + polarity. */
function whenConditions(directives: readonly DirectiveSpec[]): readonly WhenCondition[] {
  const conditions: WhenCondition[] = [];
  for (const directive of directives) {
    const argument = directive.arguments['argument'];
    if (argument?.kind !== 'StringValue') {
      continue;
    }
    conditions.push({ variable: argument.value, polarity: directive.name === 'when' });
  }
  return conditions;
}

/** A copy of `selection` with every field hidden from the parent's masked read. */
function hideSelection(selection: SubscriptionSelection): SubscriptionSelection {
  const fields: Record<string, FieldSpec> = {};
  for (const [name, spec] of Object.entries(selection.fields ?? {})) {
    fields[name] =
      spec.selection === undefined
        ? { ...spec, visible: false }
        : { ...spec, visible: false, selection: hideSelection(spec.selection) };
  }
  return {
    ...(Object.keys(fields).length === 0 ? {} : { fields }),
    ...(selection.fragments === undefined ? {} : { fragments: selection.fragments }),
  };
}

/** Merges `source` into `target` keeping the target's own entries first. */
function mergeSelection(
  target: SubscriptionSelection,
  source: SubscriptionSelection,
): SubscriptionSelection {
  const fields: Record<string, FieldSpec> = { ...target.fields };
  const fragments: Record<string, FragmentSpec> = { ...target.fragments };
  for (const [name, spec] of Object.entries(source.fields ?? {})) {
    if (name === '__typename') {
      fields[name] ??= spec;
      continue;
    }
    const existing = fields[name];
    if (existing === undefined) {
      fields[name] = spec;
      continue;
    }
    if (existing.selection !== undefined && spec.selection !== undefined) {
      fields[name] = {
        ...existing,
        selection: mergeSelection(existing.selection, spec.selection),
      };
    }
  }
  for (const [name, spec] of Object.entries(source.fragments ?? {})) {
    fragments[name] ??= spec;
  }
  return {
    ...(Object.keys(fields).length === 0 ? {} : { fields }),
    ...(Object.keys(fragments).length === 0 ? {} : { fragments }),
  };
}

function loadingSpec(
  directive: DirectiveNode | undefined,
  cascade: boolean,
  composite: boolean,
  fieldType: GraphQLType,
): LoadingSpec | undefined {
  if (!cascade && directive === undefined) {
    return undefined;
  }
  const count = directive?.arguments?.find((entry) => entry.name.value === 'count')?.value;
  const literal = count?.kind === Kind.INT ? Number.parseInt(count.value, 10) : undefined;
  // §7.2: `@loading(count: n)` is what turns a list field into `n` placeholder entries;
  // without it a list is a single `Pending`, exactly like a leaf ("instead of a single
  // Pending"). Only a non-list composite descends as an object frame, and a counted list
  // descends per element so those elements are frames (K1d).
  const list = listDepth(fieldType) > 0;
  const kind = list && literal === undefined ? 'value' : composite ? 'continue' : 'value';
  return {
    kind,
    ...(literal === undefined ? {} : { list: { depth: listDepth(fieldType), count: literal } }),
  };
}

/**
 * Registers a `@paginate` field and returns its spec.
 *
 * The spec follows Houdini's two independent rules (`lists/validate.go:1382-1388`,
 * `artifacts/selection.go:1099-1113`):
 *
 * - **method** is the connection-ness of the field's *value type*: an object type
 *   (`edges`/`pageInfo`) paginates by cursor, a list type by offset;
 * - **direction** and `supportsForward`/`supportsBackward` come from the **schema's**
 *   argument definitions on the field (`first`/`after`, `last`/`before`), never from the
 *   arguments the document happens to apply.
 *
 * The oracle stops at the connection case: the offset list form is Rust-only, which is
 * why the shared corpus carries no list-typed `@paginate` document.
 */
function registerPagination(
  state: State,
  node: FieldNode,
  typeName: string,
  path: readonly string[],
  parentType: string,
): PaginationSpec | undefined {
  const schema = state.schema;
  const mode = paginateMode(node, state);
  const connection = schema.fieldType(typeName, 'edges') !== undefined;
  if (!connection) {
    return undefined;
  }
  const pageSize = pageSizeOf(state, node);
  const argumentNamedType = (name: string): string | undefined => {
    const argument = schemaArgument(schema.schema, parentType, node.name.value, name);
    return argument === undefined ? undefined : getNamedType(argument).name;
  };
  const hasArgument = (name: string): boolean =>
    schemaArgument(schema.schema, parentType, node.name.value, name) !== undefined;
  const supportsForward = argumentNamedType('first') === 'Int' && hasArgument('after');
  const supportsBackward = argumentNamedType('last') === 'Int' && hasArgument('before');
  const direction =
    supportsForward && supportsBackward ? 'both' : supportsBackward ? 'backward' : 'forward';
  state.paginated.push({ path, mode, method: 'cursor', direction, parentType, pageSize });
  const edges = schema.fieldType(typeName, 'edges');
  let element: GraphQLType | undefined = edges;
  while (element !== undefined && (isListType(element) || isNonNullType(element))) {
    element = element.ofType;
  }
  const cursor =
    element === undefined ? undefined : schema.fieldType(getNamedType(element).name, 'cursor');
  return {
    path,
    method: 'cursor',
    mode,
    pageSize,
    embedded: state.isFragment,
    targetType: parentType,
    paginated: true,
    direction,
    supportsForward,
    supportsBackward,
    ...(cursor === undefined ? {} : { cursorType: getNamedType(cursor).name }),
  };
}

/** The declared type of a schema field argument, or `undefined`. */
function schemaArgument(
  schema: GraphQLSchema,
  parent: string,
  field: string,
  argument: string,
): GraphQLInputType | undefined {
  const type = schema.getType(parent);
  if (type === undefined || !(isObjectType(type) || isInterfaceType(type))) {
    return undefined;
  }
  return type.getFields()[field]?.args.find((entry) => entry.name === argument)?.type;
}

/** The integer default of a document variable, when it has one. */
function intDefaultOf(state: State, name: string): string | undefined {
  const value = state.variableDefaults.get(name);
  return value !== undefined && value.kind === Kind.INT ? value.value : undefined;
}

/**
 * The page size of a `@paginate` field: the literal applied to `first`, `last` or
 * `limit`, else the default of the variable applied there, else Flamme's 10
 * (Houdini's `discovered_lists.page_size`, `validate.go:649`).
 */
function pageSizeOf(state: State, node: FieldNode): number {
  for (const argument of node.arguments ?? []) {
    if (
      argument.name.value !== 'first' &&
      argument.name.value !== 'last' &&
      argument.name.value !== 'limit'
    ) {
      continue;
    }
    const value =
      argument.value.kind === Kind.INT
        ? argument.value.value
        : argument.value.kind === Kind.VARIABLE
          ? intDefaultOf(state, argument.value.name.value)
          : undefined;
    if (value !== undefined) {
      return Number.parseInt(value, 10);
    }
  }
  return 10;
}

/**
 * The `edges { __typename node { __typename } }` selection a paginated connection needs when the
 * document selects only `nodes`.
 *
 * The injection is the reference's repair of a connection without `edges { node }`
 * (`lists/validate.go:953-1020`): the field is internal (`visible: false`, like the injected
 * `pageInfo` cursors), and the node's `__typename` is what tells the writer which concrete type an
 * edge's node has. A connection whose edge type declares no `node` gets no `node` selection, and a
 * schema with no `edges` field on the connection gets no injection at all (`review-f3`).
 */
function injectedEdges(
  state: State,
  connectionType: string,
  path: readonly string[],
  cascade: boolean,
): FieldSpec | undefined {
  const edgesType = state.schema.fieldType(connectionType, 'edges');
  if (edgesType === undefined) {
    return undefined;
  }
  // the edge type: the element type of `[Edge!]!`
  const edgeName = getNamedType(edgesType).name;
  const fields: Record<string, FieldSpec> = { __typename: TYPENAME };
  const nodeType = state.schema.fieldType(edgeName, 'node');
  if (nodeType !== undefined) {
    const nodeName = getNamedType(nodeType).name;
    // The node's key fields go in beside `__typename`, exactly as they do for a node the user
    // selected themselves (§3.5): the connection's membership ids are the node records the
    // selection can compute, and a node without its keys would list as the connection record.
    const nodeSelection = injectKeys(
      { fields: { __typename: TYPENAME } },
      state,
      nodeName,
      [...path, 'edges', 'node'],
      cascade,
    );
    fields['node'] = {
      type: nodeName,
      modifiers: typeRefString(nodeType),
      keyRaw: 'node',
      ...(isNonNullType(nodeType) ? {} : { nullable: true }),
      selection: nodeSelection,
      visible: false,
    };
  }
  return {
    type: edgeName,
    modifiers: typeRefString(edgesType),
    keyRaw: 'edges',
    ...(isNonNullType(edgesType) ? {} : { nullable: true }),
    selection: { fields },
    ...(cascade ? { loading: { kind: 'continue' as const } } : {}),
    visible: false,
  };
}

function refetchOf(state: State, paginated: PaginatedField): RefetchSpec {
  void state;
  return {
    path: paginated.path,
    method: paginated.method,
    mode: paginated.mode,
    pageSize: paginated.pageSize,
    embedded: false,
    targetType: paginated.parentType,
    paginated: true,
    direction: paginated.direction,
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
    connection: registered?.connection ?? false,
    type: registered?.type ?? getNamedType(fieldType).name,
  };
}

/**
 * The directives of a field the artifact keeps.
 *
 * `resolvedMode` is the mode a `@paginate` actually paginates with, which is the configured
 * default when the document spelled none; recording the raw spelling made a bare `@paginate`
 * claim `SinglePage` beside an `Infinite` pagination spec.
 */
function recordedDirectives(
  node: FieldNode,
  resolvedMode: string | undefined,
): readonly DirectiveSpec[] {
  const result: DirectiveSpec[] = [];
  for (const directive of node.directives ?? []) {
    const name = directive.name.value;
    if (name === 'paginate') {
      result.push({
        name,
        arguments: {
          mode: {
            kind: 'EnumValue',
            value: resolvedMode ?? 'SinglePage',
          },
        },
      });
    } else if (name === 'include' || name === 'skip' || name === 'stream') {
      const args: Record<string, GraphQLValue> = {};
      for (const argument of directive.arguments ?? []) {
        args[argument.name.value] = toGraphQLValue(argument.value);
      }
      result.push({ name, arguments: args });
    }
  }
  return result;
}

/* ------------------------------------------------------------------ `@defer` / `@stream` (§7.13) */

/** The `if:` argument of a `@defer`/`@stream`, serialized; absent means `true`. */
function deferIfArgument(directive: DirectiveNode): GraphQLValue | undefined {
  const value = directive.arguments?.find((entry) => entry.name.value === 'if')?.value;
  return value === undefined ? undefined : toGraphQLValue(value);
}

/** The explicit `label:` of a `@defer`/`@stream`, or `undefined` when the document declared none. */
function deferLabelArgument(directive: DirectiveNode): string | undefined {
  const value = directive.arguments?.find((entry) => entry.name.value === 'label')?.value;
  return value?.kind === Kind.STRING ? value.value : undefined;
}

/**
 * The label a patch will carry. The explicit `label:` wins; otherwise a deterministic name is
 * derived from the fragment name or the path, with a numeric suffix when two unlabelled targets
 * would otherwise collide (§7.13). The runtime attributes a patch by label, then by path.
 */
function deferLabel(state: State, directive: DirectiveNode, fallback: string): string {
  const explicit = deferLabelArgument(directive);
  if (explicit !== undefined) {
    state.deferredLabels.add(explicit);
    return explicit;
  }
  let label = fallback;
  let suffix = 2;
  while (state.deferredLabels.has(label)) {
    label = `${fallback}_${suffix}`;
    suffix += 1;
  }
  state.deferredLabels.add(label);
  return label;
}

/** The `@defer` metadata of a spread or inline fragment at `path`. */
function fragmentDeferSpec(
  state: State,
  directive: DirectiveNode,
  path: readonly string[],
  fragment: string | undefined,
): DeferredSpec {
  const fallback = fragment ?? `defer_${path.length === 0 ? 'root' : path.join('_')}`;
  const ifArgument = deferIfArgument(directive);
  return {
    label: deferLabel(state, directive, fallback),
    path,
    kind: 'fragment',
    ...(ifArgument === undefined ? {} : { if: ifArgument }),
    ...(fragment === undefined ? {} : { fragment }),
  };
}

/** The `@stream` metadata of a list field at `path` (which already ends in the response key). */
function streamDeferSpec(
  state: State,
  directive: DirectiveNode,
  path: readonly string[],
): DeferredSpec {
  const count = directive.arguments?.find((entry) => entry.name.value === 'initialCount')?.value;
  const initialCount = count?.kind === Kind.INT ? Number.parseInt(count.value, 10) : 0;
  const ifArgument = deferIfArgument(directive);
  return {
    label: deferLabel(state, directive, `stream_${path.join('_')}`),
    path,
    kind: 'list',
    initialCount,
    ...(ifArgument === undefined ? {} : { if: ifArgument }),
  };
}

/** A copy of `spec` marked as delivered by the defer `metadata`. */
function asDeferred(spec: FieldSpec, metadata: DeferredSpec): FieldSpec {
  return { ...spec, defer: metadata };
}

/** {@link asDeferred} over every field of a selection (an inline fragment's own contribution). */
function markDeferredSelection(
  selection: SubscriptionSelection,
  metadata: DeferredSpec,
): SubscriptionSelection {
  const fields: Record<string, FieldSpec> = {};
  for (const [name, spec] of Object.entries(selection.fields ?? {})) {
    fields[name] = name === '__typename' ? spec : asDeferred(spec, metadata);
  }
  return { ...selection, fields };
}

/**
 * The position of a generated list insert (§7.10): the spread's own `@append`/`@prepend` wins, and
 * `defaultListPosition` only fills in when neither is present. `@append` used to fall through to the
 * configured default, which made it a no-op under `defaultListPosition: 'first'`.
 */
function listPositionOf(node: FragmentSpreadNode, state: State): 'first' | 'last' {
  if (findDirective(node, 'prepend') !== undefined) {
    return 'first';
  }
  if (findDirective(node, 'append') !== undefined) {
    return 'last';
  }
  return state.config.defaultListPosition;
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
  fieldName: string,
  pagination: PaginationSpec | undefined,
): readonly ('append' | 'prepend')[] | undefined {
  if (child === undefined) {
    return undefined;
  }
  // An offset-paginated field is its own merge target: pages are array elements of the
  // field, so the `append` sits on the field (`selection.go:1373-1394`). A `SinglePage`
  // offset list replaces its window, so it carries no direction at all, exactly like a
  // `SinglePage` connection.
  if (pagination?.method === 'offset') {
    return pagination.mode === 'Infinite' ? ['append'] : undefined;
  }
  const parent = path.slice(0, -1);
  const infinite = state.paginated.some(
    (entry) => key(entry.path) === key(parent) && entry.mode === 'Infinite',
  );
  if (!infinite) {
    return undefined;
  }
  const name = fieldName;
  if (name === 'edges' || name === 'endCursor' || name === 'hasNextPage') {
    return ['append'];
  }
  if (name === 'startCursor' || name === 'hasPreviousPage') {
    return ['prepend'];
  }
  return undefined;
}

/** The document's variable definitions that carry a default, in declaration order. */
function definitionVariableDefaults(
  definition: OperationDefinitionNode | FragmentDefinitionNode,
): ReadonlyMap<string, ValueNode> {
  const defaults = new Map<string, ValueNode>();
  if (definition.kind !== Kind.OPERATION_DEFINITION) {
    return defaults;
  }
  for (const variable of definition.variableDefinitions ?? []) {
    if (variable.defaultValue !== undefined) {
      defaults.set(variable.variable.name.value, variable.defaultValue);
    }
  }
  return defaults;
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
  cursorPlan: CursorArgumentPlan | undefined,
): string {
  // SinglePage keys carry all four cursor arguments in canonical order, now bound to the
  // page variables (§7.3); evaluating them yields the same literal key the old
  // `after: null` form did, so the page cache is unchanged (§6.8).
  const printed =
    pagination?.mode === 'SinglePage' && cursorPlan !== undefined
      ? [...cursorPlan.args]
      : args.map((argument) => printAst(argument));
  if (pagination?.mode === 'Infinite') {
    return printed.length === 0
      ? `${responseKey}::paginated`
      : `${responseKey}(${printed.join(', ')})::paginated`;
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
  /** The cursor variables the operation has to declare for its `@paginate` field (§7.3). */
  readonly injectedVariables: InjectedVariables;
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
  injectedVariables: InjectedVariables = new Map(),
): string {
  void document;
  const state: PrintState = {
    schema,
    paginated,
    index,
    injectedVariables,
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
      : `${definition.operation}${definition.name === undefined ? '' : ` ${definition.name.value}`}${printVariables(definition, state)}`;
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

function printVariables(definition: OperationDefinitionNode, state: PrintState): string {
  const variables = definition.variableDefinitions ?? [];
  const declared = new Set(variables.map((variable) => variable.variable.name.value));
  const parts = variables.map((variable) => printAst(variable));
  // The cursor variables a `@paginate` field binds are declared after the user's own,
  // unless the document already declares that name (then its declaration is reused).
  for (const name of CURSOR_ARGUMENTS) {
    const variable = state.injectedVariables.get(name);
    if (variable === undefined || declared.has(name)) {
      continue;
    }
    const value =
      variable.defaultValue === undefined ? '' : ` = ${printAst(variable.defaultValue)}`;
    parts.push(`$${name}: ${variable.type}${value}`);
  }
  return parts.length === 0 ? '' : `(${parts.join(', ')})`;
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
      entries.push({ name: selection.name.value, text: printSpread(selection), spread: true });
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
      const head = `...${condition === undefined ? '' : ` on ${condition}`}${printPassThroughDirectives(selection)}`;
      entries.push({
        name: condition ?? '',
        text: `${head} {\n${inner}\n${indent}}`,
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

  if (paginatedHere && !present.has('edges')) {
    // The document selected only `nodes`: the connection still has to carry `edges`, or the
    // runtime has nowhere to write a locally inserted edge and no page snapshot to read
    // (`review-f3`). Injected here rather than in the IR because `raw` is printed from the AST;
    // the shape matches `injectedEdges`.
    const edgesType = state.schema.fieldType(options.parentType, 'edges');
    if (edgesType !== undefined) {
      const one = '    '.repeat(options.depth + 1);
      const two = '    '.repeat(options.depth + 2);
      const nodeType = state.schema.fieldType(getNamedType(edgesType).name, 'node');
      let node = '';
      if (nodeType !== undefined) {
        // the node's own key fields, which `injectedEdges` injects beside `__typename` so the
        // connection's membership ids are node records
        const nodeName = getNamedType(nodeType).name;
        const keys = state.schema
          .keyFieldsForType(nodeName)
          .filter((name) => state.schema.fieldType(nodeName, name) !== undefined);
        const body = ['__typename', ...keys].map((name) => `${two}${name}`).join('\n');
        node = `\n${one}node {\n${body}\n${one}}`;
      }
      entries.push({
        name: 'edges',
        text: `edges {\n${one}__typename${node}\n${indent}}`,
        spread: false,
      });
    }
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
    .toSorted((a, b) => compareNames(a.name, b.name));
  const spreads = entries
    .filter((entry) => entry.spread)
    .toSorted((a, b) => compareNames(a.name, b.name));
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
  const paginatedHere = state.paginated.some((entry) => key(entry.path) === key(path));
  // A paginated field prints its cursor arguments as the page variables in both modes:
  // the runtime varies them per request, so a literal could never advance a page (§7.3).
  const args = paginatedHere
    ? [...cursorArgumentPlan(node).args]
    : (node.arguments ?? []).map((argument) => printAst(argument));
  const alias = node.alias === undefined ? '' : `${node.alias.value}: `;
  const head = `${alias}${node.name.value}${args.length === 0 ? '' : `(${args.join(', ')})`}${printPassThroughDirectives(node)}`;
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

/**
 * Prints a fragment spread without its compiler-only directives; the caller appends the
 * pass-through ones. `raw` is the document that goes over the wire, so a
 * compiler-only directive left on a spread makes a real server reject the
 * request with `Unknown directive "@…"` (F2). The IR still sees the directive,
 * so `visible`/`fragments` decisions are unaffected (§7 intro, §7.7).
 *
 * `@when`/`@when_not` are the exception that proves the rule: their *name* never reaches the wire,
 * but the variable they name has to be used by the document (GraphQL's "all variables used" rule
 * rejects a declaration the document never mentions, and a directive's string argument is not a
 * use). The compiler therefore prints the equivalent standard condition, which is also what makes
 * the server fetch exactly the selection the client keeps.
 */
function printSpread(node: FragmentSpreadNode): string {
  return `...${node.name.value}${printPassThroughDirectives(node)}${printWhenCondition(node)}`;
}

/** `@when(argument: "x")` → `@include(if: $x)`, `@when_not(argument: "x")` → `@skip(if: $x)`. */
function printWhenCondition(node: FragmentSpreadNode): string {
  const parts: string[] = [];
  for (const directive of node.directives ?? []) {
    const name = directive.name.value;
    if (name !== 'when' && name !== 'when_not') {
      continue;
    }
    const variable = directiveStringArgument(directive, 'argument');
    if (variable === undefined) {
      continue;
    }
    parts.push(name === 'when' ? ` @include(if: $${variable})` : ` @skip(if: $${variable})`);
  }
  return parts.join('');
}

/**
 * The `@include`/`@skip` directives of a node, printed for `raw`. They are real
 * GraphQL directives and must survive so the server applies them too; every other
 * directive is compiler-only and is stripped (§7 intro, §7.6).
 */
function printPassThroughDirectives(node: {
  readonly directives?: readonly DirectiveNode[];
}): string {
  return (node.directives ?? [])
    .filter((directive) => PASS_THROUGH_DIRECTIVES.includes(directive.name.value))
    .map((directive) => ` ${printAst(directive)}`)
    .join('');
}

/** Re-exported for the emitter's `@pageInfo` injection and for tests. */
export { TYPENAME as typenameFieldSpec };

/**
 * True for the compiler-injected `__typename` spec (by identity). A user field the
 * document aliases *to* `__typename` looks the same structurally but is a normal
 * selected field, so it must keep its `visible: true` in the artifact.
 */
export function isInjectedTypename(spec: FieldSpec): boolean {
  // Identity is the fast path; the structural form also matches the copies
  // `hideSelection` makes of a masked spread's fields. A user field aliased to
  // `__typename` is built with `visible: true`, so it never matches.
  return (
    spec === TYPENAME ||
    (spec.keyRaw === '__typename' && spec.visible !== true && spec.selection === undefined)
  );
}
