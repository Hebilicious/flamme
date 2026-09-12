/**
 * Cursor-argument planning for `@paginate` (`spec/spec.md` §6.8, §7.3).
 *
 * A paginated connection cannot be paged from a compiled document whose cursor
 * arguments are literals: the compiled `raw` is sent again for every page, so the
 * endpoint sees the same `after: null` on every request. The runtime already sends
 * the page values as **variables** (`cursorHandlers` → `pageRequestVariables`:
 * `{ first, after, last, before }`), so the compiler binds each cursor argument to
 * the variable of the same name. A user-written literal survives as that variable's
 * default, which keeps the first page's request and its evaluated cache key exactly
 * as they were.
 */

import { Kind, print as printAst, type FieldNode, type ValueNode } from 'graphql';

/** The four cursor arguments, in the canonical order the runtime sends them (§6.8). */
export const CURSOR_ARGUMENTS = ['first', 'after', 'last', 'before'] as const;

/** One cursor argument name. */
export type CursorArgument = (typeof CURSOR_ARGUMENTS)[number];

/** The GraphQL type of each cursor argument; the runtime's `pageRequestVariables` shape. */
export const CURSOR_TYPES: Readonly<Record<CursorArgument, string>> = {
  first: 'Int',
  after: 'String',
  last: 'Int',
  before: 'String',
};

/** True for a cursor argument name. */
export function isCursorArgument(name: string): name is CursorArgument {
  return (CURSOR_ARGUMENTS as readonly string[]).includes(name);
}

/** One variable the plan needs declared for a connection to be pageable. */
export interface CursorVariableBinding {
  readonly name: CursorArgument;
  /** The variable's GraphQL type (`Int` or `String`). */
  readonly type: string;
  /** The user's literal, carried as the variable's default so page one is unchanged. */
  readonly defaultValue?: ValueNode;
}

/** How one paginated field's arguments print, and which variables they need. */
export interface CursorArgumentPlan {
  /** The field's arguments as printed in `raw`: every cursor argument is a variable. */
  readonly args: readonly string[];
  /** Variables the operation must declare (unless it already declares them). */
  readonly variables: readonly CursorVariableBinding[];
}

/**
 * Plans the arguments of a `@paginate` field.
 *
 * - an argument the user already wrote as a variable (`first: $limit`) is their own
 *   binding and is left untouched;
 * - a literal (`first: 1`, `after: "c"`) is bound to the canonical variable and kept
 *   as that variable's default, so the first page sends the same value;
 * - an absent argument is bound to the canonical variable with no default, so the
 *   runtime's per-page value is the only value it can have.
 */
export function cursorArgumentPlan(node: FieldNode): CursorArgumentPlan {
  const bound = new Map<CursorArgument, string>();
  const variables: CursorVariableBinding[] = [];
  const args: string[] = [];
  for (const argument of node.arguments ?? []) {
    const name = argument.name.value;
    if (!isCursorArgument(name)) {
      args.push(printAst(argument));
      continue;
    }
    if (argument.value.kind === Kind.VARIABLE) {
      // the user's own binding wins: `first: $limit` stays `first: $limit`
      bound.set(name, printAst(argument));
      continue;
    }
    bound.set(name, `${name}: $${name}`);
    variables.push({
      name,
      type: CURSOR_TYPES[name],
      defaultValue: argument.value,
    });
  }
  // the four cursor arguments, in the runtime's canonical order, after the user's other args
  for (const name of CURSOR_ARGUMENTS) {
    const existing = bound.get(name);
    args.push(existing ?? `${name}: $${name}`);
    if (existing === undefined) {
      variables.push({ name, type: CURSOR_TYPES[name] });
    }
  }
  return { args, variables };
}

/** True when a declared variable type can be used where `expected` is required. */
export function cursorTypeCompatible(declared: string, expected: string): boolean {
  return declared === expected || declared === `${expected}!`;
}
