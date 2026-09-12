/**
 * Incremental delivery for the fixture API: the 20220824 `@defer`/`@stream` specification.
 *
 * The fixture is a teaching server, not a product: it demonstrates the wire behaviour the client
 * has to handle, with the smallest correct implementation of each rule.
 *
 * * **`@defer` on a spread or an inline fragment.** The initial execution runs the document with the
 *   deferred selections removed, so their fields are genuinely absent from the first payload. Each
 *   target is then executed on its own as a follow-up operation rooted at the path of the object it
 *   belongs to, and the resulting object is sent as a patch at that path.
 * * **`@stream(initialCount: n)` on a list field.** The list is executed in full, the initial payload
 *   keeps its first `n` items, and the remainder is sent as an `items` patch whose path ends in the
 *   index of the first item it carries.
 * * **`if:`** is honoured: a target whose `if:` is a literal `false` (or a variable that is `false`)
 *   is not deferred at all, and the server answers the whole document in one part. This is the
 *   "server ignores the directives" case the specification requires clients to tolerate.
 *
 * Nested `@defer`s (a defer inside the selection a defer delivers) are delivered eagerly by the
 * patch that carries their parent: the follow-up operation strips the directive. That is allowed by
 * the specification and keeps this fixture honest about what it implements.
 */
import {
  Kind,
  parse,
  print,
  visit,
  type DirectiveNode,
  type DocumentNode,
  type FieldNode,
  type FragmentDefinitionNode,
  type OperationDefinitionNode,
  type SelectionNode,
  type SelectionSetNode,
  type ValueNode,
} from 'graphql';

/** `true` when the request's `accept` header asks for 20220824 incremental delivery. */
export function wantsIncremental(accept: string | undefined): boolean {
  if (accept === undefined) {
    return false;
  }
  const lower = accept.toLowerCase();
  return lower.includes('multipart/mixed') && lower.includes('deferspec=20220824');
}

/** `true` when the document uses `@defer` or `@stream` at all. */
export function hasIncrementalDirectives(document: DocumentNode): boolean {
  let found = false;
  visit(document, {
    Directive(node) {
      if (node.name.value === 'defer' || node.name.value === 'stream') {
        found = true;
      }
    },
  });
  return found;
}

/** One `@defer` target: where its data goes and the operation that produces it. */
export interface DeferTarget {
  readonly label?: string;
  /** Response-key path of the object the deferred fields belong to; `[]` is the root. */
  readonly path: readonly string[];
  /** The follow-up operation, ready to execute. */
  readonly query: DocumentNode;
}

/** One `@stream` target: the list field whose tail arrives as `items` patches. */
export interface StreamTarget {
  readonly label?: string;
  /** Response-key path of the list field. */
  readonly path: readonly string[];
  readonly initialCount: number;
}

export interface IncrementalPlan {
  /** The document to execute for the initial payload: deferred selections removed. */
  readonly initial: DocumentNode;
  readonly defers: readonly DeferTarget[];
  readonly streams: readonly StreamTarget[];
}

/** The directive with this name on a node, or `undefined`. */
function directiveOf(
  node: { readonly directives?: readonly DirectiveNode[] },
  name: string,
): DirectiveNode | undefined {
  return node.directives?.find((directive) => directive.name.value === name);
}

/** The value of a directive argument, or `undefined` when the directive or argument is absent. */
function argumentOf(directive: DirectiveNode | undefined, name: string): ValueNode | undefined {
  return directive?.arguments?.find((argument) => argument.name.value === name)?.value;
}

/** `true` when the directive's `if:` is not literally or dynamically `false`. */
function isEnabled(
  directive: DirectiveNode | undefined,
  variables: Readonly<Record<string, unknown>>,
): boolean {
  const value = argumentOf(directive, 'if');
  if (value === undefined) {
    return true;
  }
  if (value.kind === Kind.BOOLEAN) {
    return value.value;
  }
  if (value.kind === Kind.VARIABLE) {
    return variables[value.name.value] === true;
  }
  return true;
}

/** The `label:` of a directive, when the document declared one. */
function labelOf(directive: DirectiveNode | undefined): string | undefined {
  const value = argumentOf(directive, 'label');
  return value?.kind === Kind.STRING ? value.value : undefined;
}

/** The `initialCount:` of `@stream`, or `0`. */
function initialCountOf(directive: DirectiveNode | undefined): number {
  const value = argumentOf(directive, 'initialCount');
  return value?.kind === Kind.INT ? Number.parseInt(value.value, 10) : 0;
}

/** `true` when a spread or inline fragment carries a `@defer` that is not switched off. */
function deferredNode(
  node: { readonly directives?: readonly DirectiveNode[] },
  variables: Readonly<Record<string, unknown>>,
): boolean {
  const directive = directiveOf(node, 'defer');
  return directive !== undefined && isEnabled(directive, variables);
}

/** A copy of a node without its `@defer`, so the follow-up selects the data eagerly. */
function stripDefer<T extends { readonly directives?: readonly DirectiveNode[] }>(node: T): T {
  const directives = (node.directives ?? []).filter(
    (directive) => directive.name.value !== 'defer',
  );
  const copy = { ...node } as T & { directives?: readonly DirectiveNode[] };
  if (directives.length === 0) {
    delete copy.directives;
  } else {
    copy.directives = directives;
  }
  return copy;
}

/**
 * Splits a document into the initial operation and its incremental targets. Returns `null` when
 * nothing is enabled, which is the caller's signal to answer in one part.
 */
export function planIncremental(
  operation: OperationDefinitionNode,
  document: DocumentNode,
  variables: Readonly<Record<string, unknown>>,
): IncrementalPlan | null {
  const defers: DeferTarget[] = [];
  const streams: StreamTarget[] = [];

  const walk = (selectionSet: SelectionSetNode, path: readonly string[]): void => {
    for (const selection of selectionSet.selections) {
      if (selection.kind === Kind.FIELD) {
        const stream = directiveOf(selection, 'stream');
        if (stream !== undefined && isEnabled(stream, variables)) {
          const streamLabel = labelOf(stream);
          streams.push({
            path: [...path, responseKeyOf(selection)],
            initialCount: initialCountOf(stream),
            ...(streamLabel === undefined ? {} : { label: streamLabel }),
          });
        }
        if (selection.selectionSet !== undefined) {
          walk(selection.selectionSet, [...path, responseKeyOf(selection)]);
        }
        continue;
      }
      if (selection.kind === Kind.INLINE_FRAGMENT) {
        if (deferredNode(selection, variables)) {
          const stripped = stripDefer(selection);
          const inlineLabel = labelOf(directiveOf(selection, 'defer'));
          defers.push({
            path,
            query: followUp(operation, document, path, [stripped]),
            ...(inlineLabel === undefined ? {} : { label: inlineLabel }),
          });
          continue;
        }
        walk(selection.selectionSet, path);
        continue;
      }
      if (selection.kind === Kind.FRAGMENT_SPREAD && deferredNode(selection, variables)) {
        const stripped = stripDefer(selection);
        const spreadLabel = labelOf(directiveOf(selection, 'defer'));
        defers.push({
          path,
          query: followUp(operation, document, path, [stripped]),
          ...(spreadLabel === undefined ? {} : { label: spreadLabel }),
        });
        continue;
      }
    }
  };

  walk(operation.selectionSet, []);
  if (defers.length === 0 && streams.length === 0) {
    return null;
  }

  const initial = pruneDeferred(document, variables);
  return { initial, defers, streams };
}

/** The response key a field answers under. */
function responseKeyOf(field: FieldNode): string {
  return field.alias?.value ?? field.name.value;
}

/** The document the initial payload executes: every enabled deferred selection removed. */
function pruneDeferred(
  document: DocumentNode,
  variables: Readonly<Record<string, unknown>>,
): DocumentNode {
  return visit(document, {
    FragmentSpread(node) {
      return deferredNode(node, variables) ? null : undefined;
    },
    InlineFragment(node) {
      return deferredNode(node, variables) ? null : undefined;
    },
  });
}

/**
 * Builds the follow-up operation for one target: the original operation's variable declarations,
 * its path to the enclosing object re-created field by field (arguments included), and the deferred
 * selection at the end. Every fragment definition in the document travels along, because the
 * deferred selection may spread any of them.
 */
function followUp(
  operation: OperationDefinitionNode,
  document: DocumentNode,
  path: readonly string[],
  selection: readonly SelectionNode[],
): DocumentNode {
  const inner = pathSelection(operation.selectionSet, path, selection);
  const operationNode: OperationDefinitionNode = {
    ...operation,
    name: { kind: Kind.NAME, value: `${operation.name?.value ?? 'Operation'}_defer` },
    selectionSet: { kind: Kind.SELECTION_SET, selections: inner },
  };
  const fragments = document.definitions.filter(
    (definition): definition is FragmentDefinitionNode =>
      definition.kind === Kind.FRAGMENT_DEFINITION,
  );
  // Round-tripping through `print`/`parse` keeps the node free of the original document's `loc`
  // spans, which `execute` does not need and which would otherwise be shared between operations.
  return parse(print({ kind: Kind.DOCUMENT, definitions: [operationNode, ...fragments] }));
}

/** Re-creates the selection at `path`, ending in `selection`. */
function pathSelection(
  root: SelectionSetNode,
  path: readonly string[],
  selection: readonly SelectionNode[],
): readonly SelectionNode[] {
  const [head, ...rest] = path;
  if (head === undefined) {
    return selection;
  }
  for (const candidate of root.selections) {
    if (candidate.kind === Kind.FIELD && responseKeyOf(candidate) === head) {
      if (candidate.selectionSet === undefined) {
        break;
      }
      const nested = pathSelection(candidate.selectionSet, rest, selection);
      return [{ ...candidate, selectionSet: { kind: Kind.SELECTION_SET, selections: nested } }];
    }
    if (candidate.kind === Kind.INLINE_FRAGMENT) {
      const nested = pathSelection(candidate.selectionSet, path, selection);
      if (nested.length > 0) {
        return [{ ...candidate, selectionSet: { kind: Kind.SELECTION_SET, selections: nested } }];
      }
    }
  }
  return [];
}

/** One multipart patch: an `incremental` entry list plus `hasNext`. */
export interface IncrementalPart {
  readonly incremental?: readonly Readonly<Record<string, unknown>>[];
  readonly hasNext: boolean;
}

/** The `items` patches a streamed list produces, given the executed payload. */
export function streamPatches(
  data: unknown,
  target: StreamTarget,
): readonly Readonly<Record<string, unknown>>[] {
  const list = valueAtPath(data, target.path);
  if (!Array.isArray(list) || list.length <= target.initialCount) {
    return [];
  }
  return [
    {
      items: list.slice(target.initialCount),
      path: [...target.path, target.initialCount],
      ...(target.label === undefined ? {} : { label: target.label }),
    },
  ];
}

/** Shortens every streamed list in the payload to its `initialCount` items. */
export function trimStreamedLists(data: unknown, streams: readonly StreamTarget[]): unknown {
  if (data === null || typeof data !== 'object') {
    return data;
  }
  for (const target of streams) {
    const parent = valueAtPath(data, target.path.slice(0, -1));
    const key = target.path.at(-1);
    if (key === undefined || !isRecord(parent)) {
      continue;
    }
    const list = parent[key];
    if (Array.isArray(list) && list.length > target.initialCount) {
      parent[key] = list.slice(0, target.initialCount);
    }
  }
  return data;
}

/** The plain-object view of a value, or `null`. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The value at a response-key path (indices included), or `undefined`. */
export function valueAtPath(data: unknown, path: readonly (string | number)[]): unknown {
  let current: unknown = data;
  for (const part of path) {
    if (typeof part === 'number') {
      current = Array.isArray(current) ? current[part] : undefined;
      continue;
    }
    current = isRecord(current) ? current[part] : undefined;
  }
  return current;
}
