/**
 * Validation (`spec/spec.md` §4.5): the complete FLM1xxx table, the project-wide
 * fragment graph, list registration, and the `graphql.validate` pass. `ir.ts`
 * runs after this module and trusts what it proved.
 */

import {
  Kind,
  OperationTypeNode,
  type GraphQLError,
  NoUnusedFragmentsRule,
  KnownFragmentNamesRule,
  NoDeprecatedCustomRule,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isLeafType,
  isListType,
  isNonNullType,
  print,
  specifiedRules,
  validate,
  visit as visitAst,
  type ASTNode,
  type DirectiveNode,
  type DocumentNode,
  type FieldNode,
  type FragmentDefinitionNode,
  type GraphQLNamedType,
  type GraphQLOutputType,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type ValueNode,
  type GraphQLNamedType as NamedType,
} from 'graphql';

import type { GraphQLValue, ListSpec } from './contract.js';
import { documentFileNames, type ResolvedConfig } from './config.js';
import { createDiagnostic, errorMessage, type Diagnostic } from './diagnostics.js';
import type { RawDocument, GqlImport } from './extract.js';
import { isUsableDocumentName } from './naming.js';
import { buildLineIndex, locationAt, type SourceLocation } from './offsets.js';
import { cursorArgumentPlan, cursorTypeCompatible } from './paginate.js';
import type { SchemaIndex } from './schema.js';
import { typeRefString } from './schema.js';

/** Directives the compiler implements and strips from `raw` (§7.1–§7.13). */
export const SUPPORTED_DIRECTIVES: readonly string[] = [
  'loading',
  'paginate',
  'list',
  'mask_enable',
  'mask_disable',
  'cache',
  'dedupe',
  'prepend',
  'append',
  'listTarget',
  'optimisticKey',
  'required',
  'when',
  'when_not',
];

/** Directives that stay in `raw` and are recorded for read-time evaluation (§7.6, §7.13). */
export const PASS_THROUGH_DIRECTIVES: readonly string[] = ['include', 'skip', 'defer', 'stream'];

/**
 * FLM1008's message for `@optimisticKey` outside a field (§7.14): the directive marks the field
 * that will hold a created record's server id, so a spread or a definition has nothing to mark.
 */
const OPTIMISTIC_KEY_LOCATION_MESSAGE =
  'Directive "@optimisticKey" is only supported on a field; it marks the field that will hold a created record\'s server id.';

/**
 * FLM1008's message for `@listTarget` anywhere but a list operation spread (§7.10): the directive
 * names the list an operation targets, so a field, a definition or a plain fragment spread has
 * nothing for it to name.
 */
const LIST_TARGET_LOCATION_MESSAGE =
  'Directive "@listTarget" is only supported on a list operation spread ("...<List>_insert", "...<List>_remove", "...<List>_toggle"); it names the list the operation targets.';

/** Directives the parser recognizes and rejects with FLM1008 (§7.11). */
export const RESERVED_DIRECTIVES: readonly string[] = [
  'plural',
  'refetch',
  'refetchable',
  'arguments',
  'with',
  'listID',
  'parentID',
  'includeListID',
  'allLists',
  'endpoint',
  'session',
  'componentField',
  '__runtimeScalar',
];

/** One fragment definition, indexed project-globally (§4.4b). */
export interface FragmentDefinition {
  readonly name: string;
  readonly typeCondition: string;
  readonly ast: FragmentDefinitionNode;
  readonly document: RawDocument;
}

/** One registered `@list(name:)`, with its element type and declaring document. */
export interface ListRegistration {
  readonly name: string;
  readonly type: string;
  readonly connection: boolean;
  readonly document: RawDocument;
  readonly spec: ListSpec;
  /** Absolute offset of the `@list` directive, for FLM1012's related location. */
  readonly offset: number;
}

/** The project-wide document index every later stage works from. */
export interface DocumentIndex {
  readonly operations: readonly RawDocument[];
  readonly fragments: ReadonlyMap<string, FragmentDefinition>;
  readonly lists: Map<string, ListRegistration>;
  /** Fragment name → the fragment names it spreads directly. */
  readonly spreadGraph: ReadonlyMap<string, readonly string[]>;
}

/** Converts a GraphQL `ValueNode` into the flat `GraphQLValue` the artifact stores. */
export function valueNodeToGraphQLValue(node: ValueNode): GraphQLValue {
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
      return { kind: 'ListValue', values: node.values.map(valueNodeToGraphQLValue) };
    case Kind.OBJECT: {
      const fields: Record<string, GraphQLValue> = {};
      for (const field of node.fields) {
        fields[field.name.value] = valueNodeToGraphQLValue(field.value);
      }
      return { kind: 'ObjectValue', fields };
    }
    default:
      return { kind: 'NullValue' };
  }
}

/** Every argument of a directive as flat `GraphQLValue`s, declaration order preserved. */
export function directiveArguments(directive: DirectiveNode): Record<string, GraphQLValue> {
  const args: Record<string, GraphQLValue> = {};
  for (const argument of directive.arguments ?? []) {
    args[argument.name.value] = valueNodeToGraphQLValue(argument.value);
  }
  return args;
}

/** The first directive with `name` on a node, if any. */
export function findDirective(node: ASTNode, name: string): DirectiveNode | undefined {
  const directives = 'directives' in node ? node.directives : undefined;
  return directives?.find((directive) => directive.name.value === name);
}

/** The literal string value of a directive argument, when it is a string literal. */
export function directiveStringArgument(
  directive: DirectiveNode | undefined,
  name: string,
): string | undefined {
  const argument = directive?.arguments?.find((entry) => entry.name.value === name);
  return argument?.value.kind === Kind.STRING ? argument.value.value : undefined;
}

/** Every variable named by a `@when`/`@when_not` in `node` (a use graphql-js cannot see). */
function collectConditionalVariables(node: DocumentNode): ReadonlySet<string> {
  const found = new Set<string>();
  visitAst(node, {
    Directive(directive: DirectiveNode): void {
      if (directive.name.value !== 'when' && directive.name.value !== 'when_not') {
        return;
      }
      const variable = directiveStringArgument(directive, 'argument');
      if (variable !== undefined) {
        found.add(variable);
      }
    },
  });
  return found;
}

/** The literal integer value of a directive argument, when it is an int literal. */
export function directiveIntArgument(
  directive: DirectiveNode | undefined,
  name: string,
): number | undefined {
  const argument = directive?.arguments?.find((entry) => entry.name.value === name);
  return argument?.value.kind === Kind.INT ? Number.parseInt(argument.value.value, 10) : undefined;
}

/** True when the directive has an argument named `name`. */
export function directiveHasArgument(directive: DirectiveNode | undefined, name: string): boolean {
  return directive?.arguments?.some((entry) => entry.name.value === name) === true;
}

/**
 * The element type name of a `@list` field: the list's element, or the node type
 * of a connection's edges (the manifest's `lists[name].type`, §4.7).
 */
export function listElementType(
  type: GraphQLOutputType,
  schema: SchemaIndex,
): { readonly type: string; readonly connection: boolean } {
  let current: GraphQLOutputType = type;
  while (isNonNullType(current)) {
    current = current.ofType;
  }
  if (isListType(current)) {
    let element: GraphQLOutputType = current.ofType;
    while (isNonNullType(element)) {
      element = element.ofType;
    }
    return { type: getNamedType(element).name, connection: false };
  }
  const named = getNamedType(current);
  const edges = schema.fieldType(named.name, 'edges');
  if (edges === undefined) {
    return { type: named.name, connection: false };
  }
  let edge: GraphQLOutputType = edges;
  while (isNonNullType(edge)) {
    edge = edge.ofType;
  }
  if (isListType(edge)) {
    let element: GraphQLOutputType = edge.ofType;
    while (isNonNullType(element)) {
      element = element.ofType;
    }
    edge = element;
  }
  const edgeName = getNamedType(edge).name;
  const node = schema.fieldType(edgeName, 'node');
  return { type: node === undefined ? edgeName : getNamedType(node).name, connection: true };
}

/**
 * Builds the fragment/list index and reports FLM1004, FLM1010 and FLM1012.
 *
 * `exemptDocuments` lists the routing convention's own document files (`+page.gql`, `+layout.gql`).
 * Such a file is never imported by path, so one per page directory is legal; the exemption follows
 * the whole convention, so its named form (`+page.<handle>.gql` for any `[A-Za-z0-9_]+` handle) is
 * exempt too.
 */
export function indexProject(
  documents: readonly RawDocument[],
  schema: SchemaIndex,
  diagnostics: Diagnostic[],
  exemptDocuments: readonly string[] = [],
): DocumentIndex {
  const operations: RawDocument[] = [];
  const fragments = new Map<string, FragmentDefinition>();
  const fragmentFiles = new Map<string, RawDocument>();
  const spreadGraph = new Map<string, readonly string[]>();

  for (const document of documents) {
    const definition = document.ast.definitions[0];
    if (definition === undefined) {
      continue;
    }
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      const existing = fragmentFiles.get(definition.name.value);
      if (existing !== undefined) {
        diagnostics.push(
          createDiagnostic({
            code: 'FLM1004',
            severity: 'error',
            message: `Duplicate document name "${definition.name.value}": first declared at ${existing.relativePath}:${locationAt(existing.source, existing.relativePath, existing.offset).line}:${locationAt(existing.source, existing.relativePath, existing.offset).column}, redeclared at ${document.relativePath}:${locationAt(document.source, document.relativePath, document.offset).line}:${locationAt(document.source, document.relativePath, document.offset).column}.`,
            location: locationAt(document.source, document.relativePath, document.offset),
            related: [
              {
                message: `first declared here`,
                location: locationAt(existing.source, existing.relativePath, existing.offset),
              },
            ],
          }),
        );
        continue;
      }
      fragmentFiles.set(definition.name.value, document);
      fragments.set(definition.name.value, {
        name: definition.name.value,
        typeCondition: definition.typeCondition.name.value,
        ast: definition,
        document,
      });
      spreadGraph.set(
        definition.name.value,
        collectSpreadNames(definition.selectionSet),
      );
      continue;
    }
    operations.push(document);
  }

  const operationNames = new Map<string, RawDocument>();
  for (const operation of operations) {
    const definition = operation.ast.definitions[0];
    if (definition === undefined || definition.kind !== Kind.OPERATION_DEFINITION) {
      continue;
    }
    // The *document's* name, which is the artifact name: the duplicate rule keys
    // on it, never on the AST's spelling of the operation.
    const name = operation.name;
    if (name.length === 0) {
      continue;
    }
    const existing = operationNames.get(name);
    if (existing !== undefined) {
      diagnostics.push(
        createDiagnostic({
          code: 'FLM1004',
          severity: 'error',
          message: `Duplicate document name "${name}": first declared at ${existing.relativePath}:${locationAt(existing.source, existing.relativePath, existing.offset).line}:${locationAt(existing.source, existing.relativePath, existing.offset).column}, redeclared at ${operation.relativePath}:${locationAt(operation.source, operation.relativePath, operation.offset).line}:${locationAt(operation.source, operation.relativePath, operation.offset).column}.`,
          location: locationAt(operation.source, operation.relativePath, operation.offset),
          related: [
            {
              message: 'first declared here',
              location: locationAt(existing.source, existing.relativePath, existing.offset),
            },
          ],
        }),
      );
      continue;
    }
    operationNames.set(name, operation);
  }

  // FLM1020: an operation and a fragment may legally share a name in GraphQL, but they
  // are two artifacts: keying both by the bare name would overwrite one module with
  // the other and emit a barrel that does not link (E1).
  for (const [name, operation] of operationNames) {
    const fragment = fragments.get(name);
    if (fragment === undefined) {
      continue;
    }
    const where = locationAt(operation.source, operation.relativePath, operation.offset);
    diagnostics.push(
      createDiagnostic({
        code: 'FLM1020',
        severity: 'error',
        message: `Operation "${name}" and fragment "${name}" collide onto one artifact name; rename one of them (they are separate documents).`,
        location: where,
        related: [
          {
            message: 'the fragment with the same name',
            location: locationAt(
              fragment.document.source,
              fragment.document.relativePath,
              fragment.document.offset,
            ),
          },
        ],
      }),
    );
  }

  // FLM1010: two standalone documents share a basename, so `./Info.gql` is ambiguous.
  const byBasename = new Map<string, RawDocument>();
  for (const document of documents.filter(
    (entry) => entry.surface === 'file' && !isRoutingDocument(entry, exemptDocuments),
  )) {
    const basename = document.relativePath.split('/').pop() ?? document.relativePath;
    const existing = byBasename.get(basename);
    if (existing !== undefined) {
      diagnostics.push(
        createDiagnostic({
          code: 'FLM1010',
          severity: 'error',
          message: `Ambiguous document filename "${basename}": ${existing.relativePath} and ${document.relativePath} cannot both be imported as './${basename}'.`,
          location: locationAt(document.source, document.relativePath, document.offset),
          related: [
            {
              message: 'the other document with this filename',
              location: locationAt(existing.source, existing.relativePath, existing.offset),
            },
          ],
        }),
      );
      continue;
    }
    byBasename.set(basename, document);
  }

  // List registrations are collected by the type-aware walk in validateDocument,
  // because the element type needs the schema (FLM1012), so the registry starts
  // empty here and is filled through the shared reference.
  const lists = new Map<string, ListRegistration>();
  void schema;
  return { operations, fragments, lists, spreadGraph };
}

/**
 * `true` when a document file is one of the routing convention's own: the configured
 * `documentFile` itself, or its named form `<stem>.<handle><extension>` (`+page.gql` →
 * `+page.types.gql`, or `+page.<handle>` for a name without an extension).
 *
 * The handle is the same `[A-Za-z0-9_]+` the router's `documentHandle` accepts, because the two
 * have to agree on what a named document is; the pattern is the one `withRoutingDocuments` already
 * puts into `include` (`config.ts`). Such a file is addressed by its directory, never by path, so
 * two routes may each declare the same handle.
 */
function isRoutingDocument(document: RawDocument, documentFiles: readonly string[]): boolean {
  const basename = document.relativePath.split('/').pop() ?? document.relativePath;
  return documentFiles.some((name) => {
    if (basename === name) {
      return true;
    }
    const at = name.lastIndexOf('.');
    const stem = at <= 0 ? name : name.slice(0, at);
    const extension = at <= 0 ? '' : name.slice(at);
    if (!basename.startsWith(`${stem}.`) || !basename.endsWith(extension)) {
      return false;
    }
    const end = extension.length === 0 ? basename.length : basename.length - extension.length;
    return /^[A-Za-z0-9_]+$/u.test(basename.slice(stem.length + 1, end));
  });
}

function collectSpreadNames(selectionSet: SelectionSetNode): readonly string[] {
  const names: string[] = [];
  const visit = (set: SelectionSetNode): void => {
    for (const selection of set.selections) {
      if (selection.kind === Kind.FRAGMENT_SPREAD) {
        names.push(selection.name.value);
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        visit(selection.selectionSet);
      } else if (selection.selectionSet !== undefined) {
        visit(selection.selectionSet);
      }
    }
  };
  visit(selectionSet);
  return names;
}

/**
 * The absolute file offset of a raw-document offset. Conversions always go through
 * `sourceOffsets`, because the document text is the *cooked* source: CRLF and escape
 * sequences make `offset + index` wrong (A5/A12/F2/F3).
 */
export function fileOffsetOf(document: RawDocument, index: number): number {
  const clamped = Math.max(0, Math.min(index, document.raw.length));
  return document.sourceOffsets[clamped] ?? document.offset;
}

/** A location inside a document, resolved through the document's source map. */
function documentLocation(document: RawDocument, node: ASTNode | undefined): SourceLocation {
  return locationAt(document.source, document.relativePath, fileOffsetOf(document, node?.loc?.start ?? 0));
}

/**
 * `@defer`/`@stream` inside a **fragment definition** is FLM1008 (§7.13): a fragment has no request
 * of its own, so the compiler cannot know which operation's response would carry the patch. The
 * spread site in the operation is where the directive belongs.
 */
function checkDeferSupported(
  document: RawDocument,
  directive: DirectiveNode,
  diagnostics: Diagnostic[],
): void {
  if (document.kind !== 'fragment') {
    return;
  }
  diagnostics.push(
    createDiagnostic({
      code: 'FLM1008',
      severity: 'error',
      message: `Directive "@${directive.name.value}" is not supported inside a fragment definition; the directive belongs on the spread in the operation that requests the data.`,
      location: documentLocation(document, directive),
    }),
  );
}

/**
 * FLM1026: a `@defer`/`@stream` label must be unique within one document, because a patch is
 * attributed to the target by its label (§7.13). Unlabelled targets are legal and get a derived
 * label from their path.
 */
function checkDeferLabel(
  directive: DirectiveNode,
  document: RawDocument,
  diagnostics: Diagnostic[],
  labels: Map<string, SourceLocation>,
): void {
  const label = directiveStringArgument(directive, 'label');
  if (label === undefined) {
    return;
  }
  const location = documentLocation(document, directive);
  const first = labels.get(label);
  if (first !== undefined) {
    diagnostics.push(
      createDiagnostic({
        code: 'FLM1026',
        severity: 'error',
        message: `The @${directive.name.value} label "${label}" is used twice in "${document.name}"; labels must be unique across a document so a patch can be attributed.`,
        location,
        related: [{ message: 'the first use of this label', location: first }],
      }),
    );
    return;
  }
  labels.set(label, location);
}

function localOffset(document: RawDocument, line: number, column: number): number {
  const index = buildLineIndex(document.raw);
  const start = index[line - 1] ?? 0;
  return fileOffsetOf(document, start + column - 1);
}

/** Options for `validateProject`. */
export interface ValidateOptions {
  readonly config: ResolvedConfig;
  readonly schema: SchemaIndex;
  readonly documents: readonly RawDocument[];
  readonly imports?: readonly GqlImport[];
  /** Every name imported from `$flamme` anywhere in the project, for plugins that read it. */
  readonly importedNames?: readonly string[];
  /** A pre-built index; `generate` builds it once so IR sees the list registry. */
  readonly index?: DocumentIndex;
}

/** Builds the document index and fills the list registry (FLM1012 included). */
export function prepareProject(
  options: ValidateOptions,
): { readonly index: DocumentIndex; readonly diagnostics: readonly Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  // Every spelling the configured extensions imply, not one name per role: a project
  // whose `documentExtensions` covers `.gql` and `.graphql` has a legal `+page.gql` in
  // one directory and a legal `+page.graphql` in another, and FLM1010 must not fire for
  // either.
  const index = indexProject(options.documents, options.schema, diagnostics, [
    ...documentFileNames(options.config.routing, 'page'),
    ...documentFileNames(options.config.routing, 'layout'),
  ]);
  registerLists(options.documents, options.schema, index, diagnostics);
  return { index, diagnostics };
}

/**
 * Runs every FLM1xxx rule of §4.5 against the extracted project: the document
 * index rules, the fragment graph, `graphql.validate`, and the field/directive
 * rules the IR builder depends on.
 */
export function validateProject(options: ValidateOptions): readonly Diagnostic[] {
  const { schema, documents } = options;
  void schema;
  const diagnostics: Diagnostic[] = [];
  let index: DocumentIndex;
  if (options.index === undefined) {
    const prepared = prepareProject(options);
    diagnostics.push(...prepared.diagnostics);
    index = prepared.index;
  } else {
    // The index may come from `prepareProject`, but an index built by hand (the
    // public `validateProject({ index })` entry point) must still see every
    // `@list` registration, so `@list` fields are not silently unregistered (A17).
    index = options.index;
    registerLists(documents, schema, index, diagnostics);
  }

  const cycles = new Set<string>();
  for (const document of documents) {
    validateDocument(document, index, options, diagnostics, cycles);
  }

  validateReachability(index, documents, diagnostics);
  return diagnostics;
}

/**
 * FLM1031: reports the deprecations `NoDeprecatedCustomRule` found in **this** file, as warnings
 * (`research/gql-tada-type-parity.md` §2a, §7.1). The reference language services report the same
 * condition as a warning (code `52004`), and a schema that merely declares a deprecated member must
 * never fail `flamme check`.
 *
 * `validationDocument` also carries the transitively spread fragments, whose nodes come from their
 * own source files. Each of those files is validated on its own pass, so an error whose node belongs
 * to another file is skipped here: reporting it would duplicate it, and the location mapping below
 * (the one `FLM1007` uses) is only valid for this document's own text.
 *
 * The message is `NoDeprecatedCustomRule`'s own, verbatim; it already ends with the deprecation
 * reason. No hint is added: there is nothing to fix beyond migrating off the member, and accepting
 * the warning is a legitimate choice.
 */
function reportDeprecations(
  document: RawDocument,
  definition: ASTNode,
  errors: readonly GraphQLError[],
  diagnostics: Diagnostic[],
): void {
  const ownSource = definition.loc?.source;
  for (const error of errors) {
    const node = error.nodes?.[0];
    if (ownSource !== undefined && node?.loc !== undefined && node.loc.source !== ownSource) {
      continue; // declared in another document, which reports it at its own location
    }
    const position = error.locations?.[0];
    diagnostics.push(
      createDiagnostic({
        code: 'FLM1031',
        severity: 'warning',
        message: error.message,
        location:
          position === undefined
            ? documentLocation(document, definition)
            : locationAt(
                document.source,
                document.relativePath,
                localOffset(document, position.line, position.column),
              ),
      }),
    );
  }
}

function validateDocument(
  document: RawDocument,
  index: DocumentIndex,
  options: ValidateOptions,
  diagnostics: Diagnostic[],
  cycles: Set<string>,
): void {
  const { schema } = options;
  const definition = document.ast.definitions[0];
  if (definition === undefined) {
    return;
  }
  /** `@defer`/`@stream` labels already seen, for FLM1026 (§7.13). */
  const deferLabels = new Map<string, SourceLocation>();
  // FLM1019: a document name that cannot be a TypeScript type alias or a barrel
  // binding would emit a module that does not parse, with no other diagnostic (A11).
  if (document.name.length > 0 && !isUsableDocumentName(document.name)) {
    const where = documentLocation(document, definition);
    diagnostics.push(
      createDiagnostic({
        code: 'FLM1019',
        severity: 'error',
        message: `Document name "${document.name}" (${document.relativePath}) cannot be used as a TypeScript identifier; rename the ${document.kind}.`,
        location: where,
        hint: `for example "${document.name}$doc"`,
      }),
    );
  }
  if (
    definition.kind === Kind.OPERATION_DEFINITION &&
    (definition.name?.value ?? '').length === 0 &&
    document.name.length === 0
  ) {
    const where = documentLocation(document, definition);
    diagnostics.push(
      createDiagnostic({
        code: 'FLM1003',
        severity: 'error',
        message: `Anonymous operations are not supported; name the ${document.kind} at ${document.relativePath}:${where.line}:${where.column}.`,
        location: where,
      }),
    );
  }

  // FLM1007: the reference implementation's own rules, run against the document
  // plus its transitively referenced fragments, because fragment resolution is
  // project-global (§4.4b) and `graphql.validate` only sees one document.
  // `NoUnusedFragments`/`KnownFragmentNames` are dropped: FLM1002 and FLM1001 own
  // those cases with better locations.
  const validationDocument = documentWithFragments(document, index);
  const rules = specifiedRules.filter(
    (rule) => rule !== NoUnusedFragmentsRule && rule !== KnownFragmentNamesRule,
  );
  // `@when`/`@when_not` name their variable in a *string*, so graphql-js cannot see the use and
  // reports the declaration as unused. The variable is genuinely used by the printed document
  // (`@include(if: $x)` / `@skip(if: $x)`), so those specific errors are dropped below.
  const conditionalVariables = collectConditionalVariables(validationDocument);
  let errors: readonly GraphQLError[];
  let deprecated: readonly GraphQLError[];
  try {
    errors = validate(schema.schema, validationDocument, rules);
    // FLM1031: deprecations are a second pass with graphql-js's own `NoDeprecatedCustomRule`,
    // which `specifiedRules` does not include (it is not part of the spec's validation
    // section). The same call reports a deprecated field, argument, input field and enum
    // value, so the whole class is one warning code.
    deprecated = validate(schema.schema, validationDocument, [NoDeprecatedCustomRule]);
  } catch (error) {
    // `validate` asserts the schema is valid and throws otherwise; report it once
    // per document rather than crashing the pipeline.
    diagnostics.push(
      createDiagnostic({
        code: 'FLM2002',
        severity: 'error',
        message: `Invalid schema: ${errorMessage(error)}`,
        location: documentLocation(document, definition),
      }),
    );
    return;
  }
  for (const error of errors) {
    const unused = /^Variable "\$(\w+)" is never used in operation/.exec(error.message);
    if (unused !== null && conditionalVariables.has(unused[1] ?? '')) {
      continue; // used by `@when`/`@when_not`, which the printed document turns into a real condition
    }
    const position = error.locations?.[0];
    const location =
      position === undefined
        ? documentLocation(document, definition)
        : locationAt(
            document.source,
            document.relativePath,
            localOffset(document, position.line, position.column),
          );
    diagnostics.push(
      createDiagnostic({
        code: 'FLM1007',
        severity: 'error',
        message: `${document.relativePath}:${location.line}:${location.column} ${error.message}`,
        location,
      }),
    );
  }
  reportDeprecations(document, definition, deprecated, diagnostics);

  const rootType = rootTypeOf(definition, schema);
  const documentName = document.name;
  // The operation's own variable declarations, for the FLM1024 cursor-name check.
  const declaredVariables = new Map<string, { type: string; node: ASTNode }>();
  if (definition.kind === Kind.OPERATION_DEFINITION) {
    for (const variable of definition.variableDefinitions ?? []) {
      declaredVariables.set(variable.variable.name.value, {
        type: print(variable.type),
        node: variable,
      });
    }
  }
  let paginated = 0;
  let firstPaginated: string | undefined;

  const visitField = (
    field: FieldNode,
    parentType: GraphQLNamedType | undefined,
    loadingState: boolean,
  ): void => {
    const responseKey = field.alias?.value ?? field.name.value;
    const fieldType = schema.fieldType(parentType?.name ?? '', field.name.value);
    const named = fieldType === undefined ? undefined : getNamedType(fieldType);

    // FLM1021: the cache computes a record id from the payload's key fields, so an
    // alias that renames a *different* field to a key field name makes the id read
    // the wrong value (E5).
    if (
      parentType !== undefined &&
      field.alias !== undefined &&
      field.alias.value !== field.name.value &&
      schema.keyFieldsForType(parentType.name).includes(field.alias.value)
    ) {
      diagnostics.push(
        createDiagnostic({
          code: 'FLM1021',
          severity: 'error',
          message: `"${field.name.value}" is aliased to "${field.alias.value}", which is a key field of "${parentType.name}"; the cache would compute record ids from the alias. Select the real key field or rename the alias.`,
          location: documentLocation(document, field),
        }),
      );
    }

    for (const directive of field.directives ?? []) {
      const name = directive.name.value;
      if (RESERVED_DIRECTIVES.includes(name)) {
        diagnostics.push(
          createDiagnostic({
            code: 'FLM1008',
            severity: 'error',
            message: `Directive "@${name}" is not supported by flamme ${compilerVersionMajor()}.x; it is reserved.`,
            location: documentLocation(document, directive),
          }),
        );
        continue;
      }
      if (!SUPPORTED_DIRECTIVES.includes(name) && !PASS_THROUGH_DIRECTIVES.includes(name)) {
        continue; // unknown directives are FLM1007 through graphql.validate
      }
      if (name === 'listTarget') {
        // §7.10: the directive names the list a generated list operation targets, so it means
        // nothing on a field: the operation's own spread is the only place it can be read from.
        diagnostics.push(
          createDiagnostic({
            code: 'FLM1008',
            severity: 'error',
            message: LIST_TARGET_LOCATION_MESSAGE,
            location: documentLocation(document, directive),
          }),
        );
        continue;
      }
      if (name === 'required' && fieldType !== undefined && isNonNullType(fieldType)) {
        // `@required` only ever removes nullability, so on a non-null field it is a no-op (and on a
        // non-null list it does not reach the elements, which stay schema-nullable)
        diagnostics.push(
          createDiagnostic({
            code: 'FLM1011',
            severity: 'warning',
            message: `@required has no effect on "${responseKey}": ${parentType?.name ?? '?'}.${field.name.value} is already non-null.`,
            location: documentLocation(document, directive),
            hint: 'remove @required',
          }),
        );
      }
      if (name === 'paginate') {
        paginated += 1;
        if (paginated === 1) {
          firstPaginated = responseKey;
        } else {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1009',
              severity: 'error',
              message: `Document "${documentName}" paginates two fields ("${firstPaginated}", "${responseKey}"); only one paginated field per document is supported.`,
              location: documentLocation(document, directive),
            }),
          );
        }
        if (document.kind === 'fragment') {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1008',
              severity: 'error',
              message: `Directive "@paginate" is not supported inside a fragment definition; it would generate the companion document "${documentName}_Pagination_Query".`,
              location: documentLocation(document, directive),
            }),
          );
        }
      }
      if (name === 'loading') {
        const count = directiveIntArgument(directive, 'count');
        const hasCount = directiveHasArgument(directive, 'count');
        if (hasCount && (count === undefined || !Number.isInteger(count))) {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1011',
              severity: 'error',
              message: `${document.relativePath}: @loading(count:) requires an integer literal.`,
              location: documentLocation(document, directive),
            }),
          );
        }
        if (hasCount && fieldType !== undefined && !hasList(fieldType)) {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1013',
              severity: 'error',
              message: `@loading(count: ${count ?? 0}) requires a list field; "${responseKey}" is ${parentType?.name ?? '?'}.${field.name.value}.`,
              location: documentLocation(document, directive),
            }),
          );
        }
      }
      if (name === 'stream') {
        // §7.13: `@stream` is real GraphQL the server must see, so it stays in `raw` and the
        // artifact records it. The checks here are the ones the schema definition cannot express:
        // the field has to be a list, and `initialCount:` has to be a non-negative integer literal
        // (the compiler writes it into the artifact and the runtime compares it with what arrived).
        if (document.kind === 'fragment') {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1008',
              severity: 'error',
              message: `Directive "@stream" is not supported inside a fragment definition; a fragment has no request of its own, so the stream cannot be delivered. Put the field and its @stream in the operation.`,
              location: documentLocation(document, directive),
            }),
          );
        }
        const initialCount = directiveIntArgument(directive, 'initialCount');
        if (
          directiveHasArgument(directive, 'initialCount') &&
          (initialCount === undefined || !Number.isInteger(initialCount) || initialCount < 0)
        ) {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1026',
              severity: 'error',
              message: `@stream(initialCount:) requires a non-negative integer literal; "${responseKey}" has ${initialCount === undefined ? 'a non-literal value' : initialCount}.`,
              location: documentLocation(document, directive),
            }),
          );
        }
        if (fieldType !== undefined && !hasList(fieldType)) {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1026',
              severity: 'error',
              message: `@stream is only supported on list fields; "${responseKey}" is ${parentType?.name ?? '?'}.${field.name.value}, whose type is ${typeRefString(fieldType)}.`,
              location: documentLocation(document, directive),
              hint: 'wrap the field in an inline fragment with @defer instead, or remove @stream',
            }),
          );
        }
        checkDeferLabel(directive, document, diagnostics, deferLabels);
      }
      if (name === 'list' && fieldType !== undefined) {
        const named2 = getNamedType(fieldType);
        const element = listElementType(fieldType, schema);
        const isList = element.connection || hasList(fieldType);
        if (!isList) {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1007',
              severity: 'error',
              message: `@list is only supported on list and connection fields; "${responseKey}" is ${named2.name}.`,
              location: documentLocation(document, directive),
            }),
          );
        }
      }
      if (name === 'paginate' && fieldType !== undefined) {
        const named3 = getNamedType(fieldType);
        // FLM1048: offset pagination is a Rust-backend feature. The TypeScript compiler would
        // otherwise drop the whole pagination surface silently (`refetch`, `pagination`,
        // `updates`, the `::paginated` key and the `limit`/`offset` variables), which is a weaker
        // document than the Rust compiler emits for the same source (`review-f4b`).
        if (schema.fieldType(named3.name, 'edges') === undefined && hasList(fieldType)) {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1048',
              severity: 'error',
              message: `Offset pagination is not implemented by the TypeScript compiler: "${responseKey}" is a list field, and the TypeScript backend would compile it without its @paginate surface (no refetch spec, no page variables, no ::paginated cache key).`,
              location: documentLocation(document, directive),
              hint: "set compiler: 'rust' in flamme.config.ts (or remove the plugin hook that forces the TypeScript pipeline) to paginate a list field",
            }),
          );
        }
        if (schema.fieldType(named3.name, 'edges') === undefined && !hasList(fieldType)) {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1007',
              severity: 'error',
              message: `@paginate requires a connection field; "${responseKey}" is ${named3.name} and has no "pageInfo" field.`,
              location: documentLocation(document, directive),
              hint: 'select a field whose type has edges/pageInfo, or remove @paginate',
            }),
          );
        }
        // FLM1024: the cursor arguments are bound to the page variables the runtime sends
        // (§6.8), so a document that already declares one of those names with another type
        // would make the compiled `raw` invalid. Refuse to emit it instead.
        if (definition.kind === Kind.OPERATION_DEFINITION) {
          for (const binding of cursorArgumentPlan(field).variables) {
            const declared = declaredVariables.get(binding.name);
            if (declared === undefined || cursorTypeCompatible(declared.type, binding.type)) {
              continue;
            }
            diagnostics.push(
              createDiagnostic({
                code: 'FLM1024',
                severity: 'error',
                message: `Cannot bind the cursor variable "$${binding.name}": the document declares it as ${declared.type}, but @paginate sends ${binding.type} for "${binding.name}". Rename the variable or remove @paginate.`,
                location: documentLocation(document, declared.node),
              }),
            );
          }
        }
      }
    }

    const cascade =
      loadingState ||
      findDirective(field, 'loading') !== undefined ||
      directiveBooleanArgument(findDirective(field, 'loading'), 'cascade') === true;

    if (field.selectionSet !== undefined && named !== undefined) {
      if (!isLeafType(named)) {
        validateKeyAvailability(document, field, named, schema, diagnostics);
      }
      visitSelectionSet(field.selectionSet, named, cascade);
    }
  };

  const visitSelectionSet = (
    selectionSet: SelectionSetNode,
    parentType: GraphQLNamedType | undefined,
    loadingState: boolean,
  ): void => {
    for (const selection of selectionSet.selections) {
      if (selection.kind === Kind.FIELD) {
        visitField(selection, parentType, loadingState);
        continue;
      }
      if (selection.kind === Kind.FRAGMENT_SPREAD) {
        const name = selection.name.value;
        const reserved = /^(.+)_(insert|remove|toggle)$/.exec(name);
        // FLM1048: `...<List>_upsert` is a Rust-backend feature. The TypeScript compiler does not
        // know the action, so it reported the spread as an unknown fragment (FLM1001) and dropped
        // the operation; naming the backend gap is what makes the choice of compiler visible
        // (`review-f4b`).
        const upsert = /^(.+)_upsert$/.exec(name);
        if (upsert !== null) {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1048',
              severity: 'error',
              message: `The list operation "...${name}" is not implemented by the TypeScript compiler.`,
              location: documentLocation(document, selection),
              hint: "set compiler: 'rust' in flamme.config.ts (or remove the plugin hook that forces the TypeScript pipeline) to use _upsert",
            }),
          );
          continue;
        }
        const maskEnable = findDirective(selection, 'mask_enable');
        const maskDisable = findDirective(selection, 'mask_disable');
        if (maskEnable !== undefined && maskDisable !== undefined) {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1014',
              severity: 'error',
              message: `Conflicting mask directives on the spread of "${name}".`,
              location: documentLocation(document, selection),
            }),
          );
        }
        for (const directive of selection.directives ?? []) {
          if (directive.name.value === 'optimisticKey') {
            diagnostics.push(
              createDiagnostic({
                code: 'FLM1008',
                severity: 'error',
                message: OPTIMISTIC_KEY_LOCATION_MESSAGE,
                location: documentLocation(document, directive),
              }),
            );
          }
          if (RESERVED_DIRECTIVES.includes(directive.name.value)) {
            diagnostics.push(
              createDiagnostic({
                code: 'FLM1008',
                severity: 'error',
                message: `Directive "@${directive.name.value}" is not supported by flamme ${compilerVersionMajor()}.x; it is reserved.`,
                location: documentLocation(document, directive),
              }),
            );
          }
          if (directive.name.value === 'defer') {
            checkDeferSupported(document, directive, diagnostics);
            checkDeferLabel(directive, document, diagnostics, deferLabels);
          }
        }
        if (reserved === null) {
          const misplaced = findDirective(selection, 'listTarget');
          if (misplaced !== undefined) {
            diagnostics.push(
              createDiagnostic({
                code: 'FLM1008',
                severity: 'error',
                message: LIST_TARGET_LOCATION_MESSAGE,
                location: documentLocation(document, misplaced),
              }),
            );
          }
        }
        if (reserved !== null) {
          // §7.10: `@listTarget(name:)` pins the operation to a list some document declares. The
          // name has to be a literal (the artifact stores it) and has to exist (an operation against
          // a list nothing registered would silently do nothing at runtime).
          const listTarget = findDirective(selection, 'listTarget');
          if (listTarget !== undefined) {
            const target = directiveStringArgument(listTarget, 'name');
            if (target === undefined) {
              diagnostics.push(
                createDiagnostic({
                  code: 'FLM1011',
                  severity: 'error',
                  message: `@listTarget requires a string literal naming a list: @listTarget(name: "${reserved[1] ?? ''}").`,
                  location: documentLocation(document, listTarget),
                }),
              );
            } else if (!index.lists.has(target)) {
              diagnostics.push(
                createDiagnostic({
                  code: 'FLM1016',
                  severity: 'error',
                  message: `@listTarget(name: "${target}") names a list that no document declares; no @list(name: "${target}") exists.`,
                  location: documentLocation(document, listTarget),
                }),
              );
            }
          }
          // A generated list pseudo-fragment is an operation, not a selection: `@when`/`@when_not`
          // there would condition a list mutation, which is the reserved conditional-list-operation
          // feature, and `@required` has no fields to make non-null.
          for (const directive of selection.directives ?? []) {
            if (
              directive.name.value === 'required' ||
              directive.name.value === 'when' ||
              directive.name.value === 'when_not'
            ) {
              diagnostics.push(
                createDiagnostic({
                  code: 'FLM1008',
                  severity: 'error',
                  message: `Directive "@${directive.name.value}" is not supported on a list operation spread ("...${name}"); conditional list operations are reserved and the spread's fields are not selected.`,
                  location: documentLocation(document, directive),
                }),
              );
            }
          }
          const listName = reserved[1] ?? '';
          if (!index.lists.has(listName)) {
            diagnostics.push(
              createDiagnostic({
                code: 'FLM1016',
                severity: 'error',
                message: `Unknown list fragment "${name}"; no @list(name: "${listName}") exists.`,
                location: documentLocation(document, selection),
              }),
            );
          }
          continue;
        }
        const polarities = (selection.directives ?? []).filter(
          (directive) => directive.name.value === 'when' || directive.name.value === 'when_not',
        );
        if (polarities.length > 1) {
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1008',
              severity: 'error',
              message: `Conflicting "${polarities.map((entry) => `@${entry.name.value}`).join('" and "')}" on the spread of "${name}"; a spread is included under one condition.`,
              location: documentLocation(document, selection),
            }),
          );
        }
        for (const directive of polarities) {
          const argument = directiveStringArgument(directive, 'argument');
          if (argument === undefined) {
            diagnostics.push(
              createDiagnostic({
                code: 'FLM1011',
                severity: 'error',
                message: `@${directive.name.value} requires a string literal naming a boolean variable: @${directive.name.value}(argument: "isLoggedIn").`,
                location: documentLocation(document, directive),
              }),
            );
            continue;
          }
          // A fragment definition declares no variables: its fields are read through a `$key` whose
          // variables are the spread's arguments, so the condition could not be evaluated by the
          // child's own read. The condition belongs on the spread site, in the operation.
          if (document.kind === 'fragment') {
            diagnostics.push(
              createDiagnostic({
                code: 'FLM1008',
                severity: 'error',
                message: `Directive "@${directive.name.value}" is not supported inside a fragment definition; a fragment's own read has no operation variables, so the condition cannot be evaluated. Put the spread in the operation.`,
                location: documentLocation(document, directive),
              }),
            );
            continue;
          }
          const declared = declaredVariables.get(argument);
          if (declared === undefined) {
            diagnostics.push(
              createDiagnostic({
                code: 'FLM1011',
                severity: 'error',
                message: `@${directive.name.value}(argument: "${argument}") names a variable that "${documentName}" does not declare.`,
                location: documentLocation(document, directive),
                hint: `declare $${argument}: Boolean! in the operation, or move the spread next to it`,
              }),
            );
            continue;
          }
          if (declared.type !== 'Boolean' && declared.type !== 'Boolean!') {
            diagnostics.push(
              createDiagnostic({
                code: 'FLM1011',
                severity: 'error',
                message: `@${directive.name.value}(argument: "${argument}") requires a boolean variable; "${documentName}" declares $${argument}: ${declared.type}.`,
                location: documentLocation(document, directive),
              }),
            );
          }
        }
        if (!index.fragments.has(name)) {
          const where = documentLocation(document, selection);
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1001',
              severity: 'error',
              message: `Unknown fragment "${name}" spread by "${documentName}" at ${document.relativePath}:${where.line}:${where.column}.`,
              location: where,
            }),
          );
        } else if (parentType !== undefined && unaddressableType(schema, parentType)) {
          // FLM1023: an embedded composite is stored inline and has no record id, so the
          // compiler emits no ` $fragments` reference for the spread (K1) and the child
          // composable has nothing to read. The fields are still inlined, so the data is
          // not lost — the warning is what makes the missing reference diagnosable.
          const typeName = parentType.name;
          diagnostics.push(
            createDiagnostic({
              code: 'FLM1023',
              severity: 'warning',
              message: `Fragment "${name}" is spread on "${typeName}", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no " $fragments" reference is generated for it.`,
              location: documentLocation(document, selection),
              hint: `give "${typeName}" a key field (schema @key or types: { ${typeName}: { keys: ["id"] } }) to make the fragment addressable, or keep selecting its fields in the parent`,
            }),
          );
        }
        continue;
      }
      if (selection.kind === Kind.INLINE_FRAGMENT) {
        for (const directive of selection.directives ?? []) {
          if (directive.name.value === 'defer') {
            checkDeferSupported(document, directive, diagnostics);
            checkDeferLabel(directive, document, diagnostics, deferLabels);
          }
          if (directive.name.value === 'optimisticKey' || directive.name.value === 'listTarget') {
            diagnostics.push(
              createDiagnostic({
                code: 'FLM1008',
                severity: 'error',
                message:
                  directive.name.value === 'optimisticKey'
                    ? OPTIMISTIC_KEY_LOCATION_MESSAGE
                    : LIST_TARGET_LOCATION_MESSAGE,
                location: documentLocation(document, directive),
              }),
            );
          }
        }
        const condition = selection.typeCondition?.name.value;
        const conditionType = condition === undefined ? parentType : schema.namedType(condition);
        visitSelectionSet(selection.selectionSet, conditionType ?? parentType, loadingState);
      }
    }
  };

  for (const directive of 'directives' in definition ? (definition.directives ?? []) : []) {
    const name = directive.name.value;
    if (RESERVED_DIRECTIVES.includes(name) || name === 'key') {
      diagnostics.push(
        createDiagnostic({
          code: 'FLM1008',
          severity: 'error',
          message: `Directive "@${name}" is not supported by flamme ${compilerVersionMajor()}.x; it is reserved.`,
          location: documentLocation(document, directive),
        }),
      );
    }
    if (name === 'listTarget' || name === 'optimisticKey') {
      diagnostics.push(
        createDiagnostic({
          code: 'FLM1008',
          severity: 'error',
          message: name === 'listTarget' ? LIST_TARGET_LOCATION_MESSAGE : OPTIMISTIC_KEY_LOCATION_MESSAGE,
          location: documentLocation(document, directive),
        }),
      );
    }
    if (name === 'cache' && document.kind === 'fragment') {
      diagnostics.push(
        createDiagnostic({
          code: 'FLM1008',
          severity: 'error',
          message:
            'Directive "@cache" is only supported on operations; it is reserved for fragments.',
          location: documentLocation(document, directive),
        }),
      );
    }
    if (name === 'cache' && document.kind !== 'query') {
      diagnostics.push(
        createDiagnostic({
          code: 'FLM1011',
          severity: 'warning',
          message: `@cache on a ${document.kind} has no effect; the policy applies to queries only.`,
          location: documentLocation(document, directive),
        }),
      );
    }
  }

  const rootDefinition = definition;
  if (
    rootDefinition.kind === Kind.OPERATION_DEFINITION ||
    rootDefinition.kind === Kind.FRAGMENT_DEFINITION
  ) {
    const startType =
      rootDefinition.kind === Kind.FRAGMENT_DEFINITION
        ? schema.namedType(rootDefinition.typeCondition.name.value)
        : rootType;
    visitSelectionSet(rootDefinition.selectionSet, startType, hasDocumentLoading(rootDefinition));
  }

  // FLM1006: fragment spread cycles, reported once per document that takes part.
  const cycle = findFragmentCycle(document.name, index);
  const signature = cycle === undefined ? '' : [...new Set(cycle)].toSorted().join('|');
  if (cycle !== undefined && !cycles.has(signature)) {
    cycles.add(signature);
    diagnostics.push(
      createDiagnostic({
        code: 'FLM1006',
        severity: 'error',
        message: `Fragment cycle detected: ${cycle.join(' → ')}.`,
        location: documentLocation(document, definition),
      }),
    );
  }
}

/** The document's own definition plus every fragment it transitively spreads. */
export function documentWithFragments(document: RawDocument, index: DocumentIndex): DocumentNode {
  const definition = document.ast.definitions[0];
  if (definition === undefined) {
    return document.ast;
  }
  const names = new Set<string>();
  const walk = (name: string): void => {
    if (names.has(name)) {
      return;
    }
    names.add(name);
    for (const spread of index.spreadGraph.get(name) ?? []) {
      walk(spread);
    }
  };
  for (const spread of collectSpreadNames(
    definition.kind === Kind.OPERATION_DEFINITION || definition.kind === Kind.FRAGMENT_DEFINITION
      ? definition.selectionSet
      : { kind: Kind.SELECTION_SET, selections: [] },
  )) {
    walk(spread);
  }
  // A fragment that takes part in a cycle reaches itself through its spreads; it is
  // already the first definition, so including it again reports "only one fragment
  // named" noise on top of the real FLM1006 (M6).
  if (definition.kind === Kind.FRAGMENT_DEFINITION) {
    names.delete(definition.name.value);
  }
  const extra = [...names]
    .toSorted()
    .flatMap((name) => index.fragments.get(name)?.ast ?? []);
  return { kind: Kind.DOCUMENT, definitions: [definition, ...extra] };
}

function directiveBooleanArgument(
  directive: DirectiveNode | undefined,
  name: string,
): boolean | undefined {
  const argument = directive?.arguments?.find((entry) => entry.name.value === name);
  return argument?.value.kind === Kind.BOOLEAN ? argument.value.value : undefined;
}

/** True when the document or fragment definition carries a document-level `@loading`. */
export function hasDocumentLoading(
  definition: OperationDefinitionNode | FragmentDefinitionNode,
): boolean {
  return findDirective(definition, 'loading') !== undefined;
}

function hasList(type: GraphQLOutputType): boolean {
  let current: GraphQLOutputType = type;
  while (isNonNullType(current)) {
    current = current.ofType;
  }
  return isListType(current);
}

function rootTypeOf(definition: DocumentNode['definitions'][number], schema: SchemaIndex): GraphQLNamedType | undefined {
  if (definition.kind === Kind.FRAGMENT_DEFINITION) {
    return schema.namedType(definition.typeCondition.name.value);
  }
  if (definition.kind !== Kind.OPERATION_DEFINITION) {
    return undefined;
  }
  const root =
    definition.operation === OperationTypeNode.QUERY
      ? schema.schema.getQueryType()
      : definition.operation === OperationTypeNode.MUTATION
        ? schema.schema.getMutationType()
        : schema.schema.getSubscriptionType();
  return root ?? undefined;
}

/**
 * True when nothing a spread can land on is addressable: every concrete type has no
 * key fields, so no ` $fragments` reference can be produced (§4.5.1, K1). An interface
 * with at least one keyed implementation still gets a reference on that branch, so it
 * is not reported; a parent that is not a composite at all is a `graphql.validate`
 * error (FLM1007), not a fragment location.
 */
function unaddressableType(schema: SchemaIndex, type: GraphQLNamedType): boolean {
  const concrete = schema.possibleTypes[type.name];
  return concrete !== undefined && concrete.every((name) => schema.isEmbedded(name));
}

/**
 * FLM1005: a type that declares or is configured with key fields the selection
 * cannot provide. Embedded types (§4.5.1) are exempt because no record id is
 * computed for them at all.
 */
function validateKeyAvailability(
  document: RawDocument,
  field: FieldNode,
  type: GraphQLNamedType,
  schema: SchemaIndex,
  diagnostics: Diagnostic[],
): void {
  const keys = schema.keyFieldsForType(type.name);
  if (keys.length === 0) {
    return;
  }
  const selection = field.selectionSet;
  const selected = new Set<string>();
  for (const entry of selection?.selections ?? []) {
    if (entry.kind === Kind.FIELD) {
      selected.add(entry.alias?.value ?? entry.name.value);
    }
  }
  const injectable = (name: string): boolean => {
    const fieldType = schema.fieldType(type.name, name);
    return fieldType !== undefined && isLeafType(getNamedType(fieldType));
  };
  const missing = keys.filter((key) => !selected.has(key) && !injectable(key));
  if (missing.length === 0) {
    return;
  }
  const responseKey = field.alias?.value ?? field.name.value;
  diagnostics.push(
    createDiagnostic({
      code: 'FLM1005',
      severity: 'error',
      message: `Type "${type.name}" declares key fields [${keys.join(', ')}] but the selection for "${responseKey}" provides none of them; select "${keys[0] ?? 'id'}" or fix types: { ${type.name}: { keys: [...] } } in flamme.config.ts.`,
      location: documentLocation(document, field),
    }),
  );
}

/** FLM1002 plus the "no operations at all" hint of §4.4b. */
function validateReachability(
  index: DocumentIndex,
  documents: readonly RawDocument[],
  diagnostics: Diagnostic[],
): void {
  const reachable = new Set<string>();
  const walk = (name: string, seen: Set<string>): void => {
    if (seen.has(name)) {
      return;
    }
    seen.add(name);
    reachable.add(name);
    for (const spread of index.spreadGraph.get(name) ?? []) {
      walk(spread, seen);
    }
  };
  for (const operation of index.operations) {
    const definition = operation.ast.definitions[0];
    if (definition === undefined) {
      continue;
    }
    for (const spread of collectSpreadNames(
      definition.kind === Kind.OPERATION_DEFINITION || definition.kind === Kind.FRAGMENT_DEFINITION
        ? definition.selectionSet
        : { kind: Kind.SELECTION_SET, selections: [] },
    )) {
      walk(spread, new Set());
    }
  }
  for (const fragment of index.fragments.values()) {
    if (reachable.has(fragment.name)) {
      continue;
    }
    const document = fragment.document;
    const where = documentLocation(document, fragment.ast);
    diagnostics.push(
      createDiagnostic({
        code: 'FLM1002',
        severity: 'error',
        message: `Fragment "${fragment.name}" (${document.relativePath}:${where.line}:${where.column}) is never spread by an operation; add it to a query or delete it.`,
        location: where,
        ...(index.operations.length === 0
          ? { hint: 'This project has no operations at all; check the "include" globs in flamme.config.ts.' }
          : {}),
      }),
    );
  }
  void documents;
}

/**
 * Registers every `@list(name:)` in the project before any document is validated,
 * because list names are project-global (§4.4c) and a mutation may be validated
 * before the document that declares the list.
 */
function registerLists(
  documents: readonly RawDocument[],
  schema: SchemaIndex,
  index: DocumentIndex,
  diagnostics: Diagnostic[],
): void {
  const register = (document: RawDocument, listName: string, element: string, connection: boolean, offset: number): void => {
    const existing = index.lists.get(listName);
    if (existing !== undefined && existing.type !== element) {
      diagnostics.push(
        createDiagnostic({
          code: 'FLM1012',
          severity: 'error',
          message: `List "${listName}" is also declared on type "${existing.type}" at ${existing.document.relativePath}:${locationAt(existing.document.source, existing.document.relativePath, existing.offset).line}:${locationAt(existing.document.source, existing.document.relativePath, existing.offset).column}.`,
          location: locationAt(document.source, document.relativePath, offset),
          related: [
            {
              message: `first declared on "${existing.type}" here`,
              location: locationAt(existing.document.source, existing.document.relativePath, existing.offset),
            },
          ],
        }),
      );
      return;
    }
    if (existing === undefined) {
      index.lists.set(listName, {
        name: listName,
        type: element,
        connection,
        document,
        offset,
        spec: { name: listName, connection, type: element },
      });
    }
  };

  const visit = (
    document: RawDocument,
    selectionSet: SelectionSetNode,
    parentType: NamedType | undefined,
  ): void => {
    for (const selection of selectionSet.selections) {
      if (selection.kind === Kind.FRAGMENT_SPREAD) {
        continue;
      }
      if (selection.kind === Kind.INLINE_FRAGMENT) {
        const condition = selection.typeCondition?.name.value;
        visit(document, selection.selectionSet, schema.namedType(condition ?? '') ?? parentType);
        continue;
      }
      const fieldType = schema.fieldType(parentType?.name ?? '', selection.name.value);
      if (fieldType !== undefined) {
        const directive = findDirective(selection, 'list');
        const listName = directiveStringArgument(directive, 'name');
        // §7.10: `@paginate(name:)` names the paginated connection exactly like
        // `@list(name:)` names a list, so `...<Name>_insert` reaches it. The two share
        // one namespace, which is what makes a collision FLM1012 rather than silence.
        const paginate = findDirective(selection, 'paginate');
        const paginateName = directiveStringArgument(paginate, 'name');
        if (listName !== undefined || paginateName !== undefined) {
          const element = listElementType(fieldType, schema);
          if (directive !== undefined && listName !== undefined && listName.length > 0) {
            register(
              document,
              listName,
              element.type,
              directiveBooleanArgument(directive, 'connection') ?? element.connection,
              fileOffsetOf(document, directive.loc?.start ?? 0),
            );
          }
          if (paginate !== undefined && paginateName !== undefined && paginateName.length > 0) {
            register(
              document,
              paginateName,
              element.type,
              element.connection,
              fileOffsetOf(document, paginate.loc?.start ?? 0),
            );
          }
        }
      }
      if (selection.selectionSet !== undefined) {
        const named = fieldType === undefined ? undefined : getNamedType(fieldType);
        visit(document, selection.selectionSet, named ?? parentType);
      }
    }
  };

  for (const document of documents) {
    const definition = document.ast.definitions[0];
    if (definition === undefined) {
      continue;
    }
    if (definition.kind === Kind.OPERATION_DEFINITION || definition.kind === Kind.FRAGMENT_DEFINITION) {
      visit(
        document,
        definition.selectionSet,
        definition.kind === Kind.FRAGMENT_DEFINITION
          ? schema.namedType(definition.typeCondition.name.value)
          : rootTypeOf(definition, schema),
      );
    }
  }
}

/** The first fragment cycle that starts at `name`, as a printable chain. */
export function findFragmentCycle(
  name: string,
  index: DocumentIndex,
): readonly string[] | undefined {
  const path: string[] = [];
  const visit = (current: string): readonly string[] | undefined => {
    const at = path.indexOf(current);
    if (at !== -1) {
      return [...path.slice(at), current];
    }
    path.push(current);
    for (const spread of index.spreadGraph.get(current) ?? []) {
      const found = visit(spread);
      if (found !== undefined) {
        return found;
      }
    }
    path.pop();
    return undefined;
  };
  const found = visit(name);
  return found === undefined || found.length < 2 ? undefined : found;
}

/** The compiler's major version, used in the FLM1008 message (`0.x`). */
export function compilerVersionMajor(): string {
  return '0';
}

/** Formats a `GraphQLError` the way FLM1007 does; kept for tests and the CLI. */
export function graphqlErrorMessage(error: GraphQLError): string {
  return error.message;
}

/** Re-exported for the IR builder: the named type of a field, or `undefined`. */
export function fieldNamedType(
  schema: SchemaIndex,
  parentType: string,
  field: string,
): GraphQLNamedType | undefined {
  const type = schema.fieldType(parentType, field);
  return type === undefined ? undefined : getNamedType(type);
}

/** Re-exported for the IR builder: true for enum types. */
export function isEnumNamedType(type: GraphQLNamedType): boolean {
  return isEnumType(type);
}

/** Re-exported for the IR builder: true for input object types. */
export function isInputNamedType(type: GraphQLNamedType): boolean {
  return isInputObjectType(type);
}

/** True when `name` is a generated list pseudo-fragment (`X_insert`, `X_toggle`, `X_remove`). */
export function listFragmentAction(
  name: string,
): { readonly list: string; readonly action: 'insert' | 'remove' | 'toggle' } | undefined {
  const match = /^(.+)_(insert|remove|toggle)$/.exec(name);
  const list = match?.[1];
  const action = match?.[2];
  if (list === undefined || (action !== 'insert' && action !== 'remove' && action !== 'toggle')) {
    return undefined;
  }
  return { list, action };
}
