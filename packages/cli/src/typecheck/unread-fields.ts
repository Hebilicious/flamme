/**
 * Selected-but-unread fragment field analyzer for `flamme typecheck`.
 *
 * Combines Flamme's Rust usage index (`analyzeSchemaUsage`) with an already-open
 * TypeScript 7.1 session (`@vue/content-mapper` + `@flamme-graphql/content-mapper`)
 * to detect fields selected in a component-owned fragment that neither the owning
 * Vue component nor its helper modules ever read.
 *
 * Uses an inverted conservative escape policy (false negatives preferred over false
 * positives): unknown value flows, Vue reactive wrappers (`Ref`, `ComputedRef`),
 * unconstrained generic sinks, getter closures, spreads, `v-bind`, dynamic index
 * access, and external library sinks suppress rather than misreport.
 */

import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import {
  analyzeSchemaUsage,
  resolveFragmentOwnerFromDisk,
  type ResolvedConfig,
  type UsageEntry,
} from '@flamme-graphql/core';
import type {
  ArrayLiteralExpression,
  ArrowFunction,
  BinaryExpression,
  BindingElement,
  CallExpression,
  ElementAccessExpression,
  Expression,
  ForInStatement,
  Node,
  ObjectBindingPattern,
  PropertyAccessExpression,
  PropertyAssignment,
  PropertySignatureDeclaration,
  ReturnStatement,
  ShorthandPropertyAssignment,
  SourceFile,
  SpreadAssignment,
  SpreadElement,
  TypeNode,
  VariableDeclaration,
} from 'typescript/ast';
import type { Checker, Project, Symbol as TsSymbol, Type as TsType } from 'typescript/async';

import type {
  Diagnostic as CatalogDiagnostic,
  SkippedFragment,
  UnreadFieldsSummary,
} from '../acidcatgen/catalog.js';
import type { OpenedTsProject, Ts7Modules, Ts7Session } from './ts7-adapter.js';

/** Result of running the unread-fragment-field pass over a TypeScript 7.1 session. */
export interface UnreadFieldsResult {
  readonly diagnostics: readonly CatalogDiagnostic[];
  readonly summary: UnreadFieldsSummary;
}

/** Options controlling {@link analyzeUnreadFragmentFields}. */
export interface UnreadFieldsOptions {
  readonly cwd: string;
  readonly config: ResolvedConfig;
  readonly session: Ts7Session;
  readonly includeKeys: boolean;
  readonly client?: string | undefined;
}

interface DataPropRecord {
  readonly declKey: string;
  readonly filePath: string;
  readonly path: string;
  readonly responseKey: string;
  readonly parentPath: string;
  readonly node: PropertySignatureDeclaration;
  readonly isLeaf: boolean;
  readonly siblingFieldCount: number;
  readonly parentHasSpreads: boolean;
}

interface PropDeclSite {
  readonly declKey: string;
  readonly filePath: string;
  readonly node: PropertySignatureDeclaration;
}

interface TrackedPropRecord {
  readonly path: string;
  readonly responseKey: string;
  readonly parentPath: string;
  readonly isLeaf: boolean;
  readonly siblingFieldCount: number;
  readonly parentHasSpreads: boolean;
  readonly decls: PropDeclSite[];
}

interface RustFieldSite {
  readonly parentType: string;
  readonly schemaField: string;
  readonly responseKey: string;
  readonly coordinate: string;
  readonly returnType: string;
  readonly line: number;
  readonly column: number;
}

interface FragmentRecord {
  readonly name: string;
  readonly file: string;
  readonly absFile: string;
  readonly ownerAbs: string;
  readonly ownerRel: string;
  readonly rustSites: readonly RustFieldSite[];
}

interface IgnoreDirective {
  readonly commentLine: number;
  readonly targetLine: number;
  readonly column: number;
  readonly codes: readonly ('FLM1079' | 'FLM1080')[];
  readonly usedCodes: Set<string>;
}

interface TypeWalkContext {
  readonly checker: Checker;
  readonly project: Project;
  readonly modules: Ts7Modules;
  readonly trackedFilePaths: ReadonlySet<string>;
  readonly trackedDeclKeyToPath: ReadonlyMap<string, string>;
  readonly readPaths: Set<string>;
  readonly alignVisited: Set<string>;
}

interface IndexedTsProject {
  readonly entry: OpenedTsProject;
  readonly sourceFileSet: ReadonlySet<string>;
  readonly artifactFilesByFragName: ReadonlyMap<string, readonly string[]>;
}

const FRAGMENT_CONCURRENCY = 8;
const REF_CONCURRENCY = 4;
const ARTIFACT_FILE_PATTERN = /(?:^|\/)artifacts\/([^/]+?)(?:\.d)?\.ts$/u;

const FLAMME_BRAND_PROPERTIES = new Set([' $fragments', ' $loadingFrame']);

const VUE_REACTIVE_WRAPPER_NAMES = new Set([
  'Ref',
  'ShallowRef',
  'ComputedRef',
  'WritableComputedRef',
  'MaybeRef',
  'MaybeRefOrGetter',
  'ToRef',
  'ToRefs',
  'CustomRef',
]);

const NON_ESCAPING_LOCAL_CALLS = new Set([
  'isPending',
  'isComplete',
  'isLoaded',
  'fragmentProp',
  'createFragmentRef',
  'computed',
  'watch',
  'watchEffect',
  'watchPostEffect',
  'watchSyncEffect',
  'ref',
  'shallowRef',
  'toRef',
  'toRefs',
  'unref',
  'toValue',
  'isRef',
  'readonly',
  'shallowReadonly',
  'useFragment',
  'useQuery',
  'useMutation',
  'useSubscription',
  'usePageQuery',
]);

const NON_ESCAPING_METHOD_CALLS = new Set([
  'map',
  'filter',
  'flatMap',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'some',
  'every',
  'slice',
  'toSorted',
  'sort',
  'forEach',
  'reduce',
  'reduceRight',
  'includes',
  'indexOf',
  'lastIndexOf',
  'at',
  'concat',
  'join',
  'flat',
  'toReversed',
  'reverse',
]);

const VLS_BOILERPLATE_CALLS = new Set([
  '__VLS_asFunctionalComponent',
  '__VLS_functionalComponentArgsRest',
  '__VLS_elementAsFunction',
  '__VLS_intrinsicElements',
  '__VLS_createVNode',
  '__VLS_normalizeSlot',
  '__VLS_asFunctionalElement',
  '__VLS_asFunctionalSlot',
  '__VLS_tryAsConstant',
  '__VLS_withScope',
  '__VLS_export',
  '__VLS_defineComponent',
  '__VLS_getVForSourceType',
  '__VLS_vFor',
]);

const MAX_TYPE_WALK_DEPTH = 6;
const IGNORE_DIRECTIVE_PATTERN = /#\s*flamme-ignore-next-line\s+([^\r\n]+)/u;

function toPosixPath(filePath: string): string {
  return filePath.split('\\').join('/');
}

function makeDeclKey(filePath: string, pos: number, end: number): string {
  return `${filePath}:${String(pos)}:${String(end)}`;
}

function isTestOrGeneratedPath(filePath: string, runtimeDirPosix?: string): boolean {
  const normalized = toPosixPath(filePath);
  return (
    normalized.includes('/node_modules/') ||
    normalized.includes('/.flamme/') ||
    (runtimeDirPosix !== undefined && normalized.startsWith(`${runtimeDirPosix}/`)) ||
    normalized.includes('/__tests__/') ||
    normalized.includes('/test/') ||
    normalized.includes('/tests/') ||
    /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(normalized)
  );
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const results = Array.from<R>({ length: items.length });
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);
  const runWorker = async (): Promise<void> => {
    const current = nextIndex;
    if (current >= items.length) {
      return;
    }
    nextIndex += 1;
    const item = items[current];
    if (item !== undefined) {
      results[current] = await worker(item);
    }
    return runWorker();
  };
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function isAliasedSpreadPropertyType(typeNode: TypeNode | undefined, modules: Ts7Modules): boolean {
  const { ast, astIs } = modules;
  if (typeNode === undefined) {
    return false;
  }
  if (astIs.isUnionTypeNode(typeNode)) {
    const nonNullish = typeNode.types.filter(
      (part) =>
        part.kind !== ast.SyntaxKind.UndefinedKeyword &&
        part.kind !== ast.SyntaxKind.NullKeyword &&
        part.kind !== ast.SyntaxKind.LiteralType,
    );
    return nonNullish.length === 1 && isAliasedSpreadPropertyType(nonNullish[0], modules);
  }
  if (astIs.isParenthesizedTypeNode(typeNode)) {
    return isAliasedSpreadPropertyType(typeNode.type, modules);
  }
  if (!astIs.isTypeLiteralNode(typeNode)) {
    return false;
  }
  let sawFragmentsBrand = false;
  for (const member of typeNode.members) {
    if (!astIs.isPropertySignatureDeclaration(member)) {
      return false;
    }
    if (astIs.isStringLiteral(member.name) && member.name.text === ' $fragments') {
      sawFragmentsBrand = true;
      continue;
    }
    return false;
  }
  return sawFragmentsBrand;
}

function hasFragmentsSpreadMember(members: readonly Node[], modules: Ts7Modules): boolean {
  const { astIs } = modules;
  for (const member of members) {
    if (
      astIs.isPropertySignatureDeclaration(member) &&
      astIs.isStringLiteral(member.name) &&
      member.name.text === ' $fragments'
    ) {
      return true;
    }
  }
  return false;
}

function collectDataProps(
  typeNode: TypeNode | undefined,
  filePath: string,
  parentPath: string,
  out: DataPropRecord[],
  modules: Ts7Modules,
): boolean {
  const { astIs } = modules;
  if (typeNode === undefined) {
    return false;
  }
  if (astIs.isTypeLiteralNode(typeNode)) {
    const parentHasSpreads = hasFragmentsSpreadMember(typeNode.members, modules);
    const fieldMembers: PropertySignatureDeclaration[] = [];
    for (const member of typeNode.members) {
      if (
        astIs.isPropertySignatureDeclaration(member) &&
        astIs.isIdentifier(member.name) &&
        !isAliasedSpreadPropertyType(member.type, modules)
      ) {
        fieldMembers.push(member);
      }
    }
    const siblingFieldCount = fieldMembers.length;
    let addedAny = false;
    for (const member of fieldMembers) {
      const responseKey = astIs.isIdentifier(member.name) ? member.name.text : '';
      const path = parentPath.length > 0 ? `${parentPath}.${responseKey}` : responseKey;
      const insertIndex = out.length;
      const placeholder: DataPropRecord = {
        declKey: makeDeclKey(filePath, member.name.pos, member.name.end),
        filePath,
        path,
        responseKey,
        parentPath,
        node: member,
        isLeaf: true,
        siblingFieldCount,
        parentHasSpreads,
      };
      out.push(placeholder);
      const hasChildren = collectDataProps(member.type, filePath, path, out, modules);
      if (hasChildren) {
        out[insertIndex] = { ...placeholder, isLeaf: false };
      }
      addedAny = true;
    }
    return addedAny;
  }
  if (astIs.isUnionTypeNode(typeNode) || astIs.isIntersectionTypeNode(typeNode)) {
    let addedAny = false;
    for (const sub of typeNode.types) {
      if (collectDataProps(sub, filePath, parentPath, out, modules)) {
        addedAny = true;
      }
    }
    return addedAny;
  }
  if (astIs.isArrayTypeNode(typeNode)) {
    return collectDataProps(typeNode.elementType, filePath, parentPath, out, modules);
  }
  if (astIs.isParenthesizedTypeNode(typeNode) || astIs.isTypeOperatorNode(typeNode)) {
    return collectDataProps(typeNode.type, filePath, parentPath, out, modules);
  }
  if (astIs.isTypeReferenceNode(typeNode) && typeNode.typeArguments !== undefined) {
    let addedAny = false;
    for (const arg of typeNode.typeArguments) {
      if (collectDataProps(arg, filePath, parentPath, out, modules)) {
        addedAny = true;
      }
    }
    return addedAny;
  }
  return false;
}

function unwrapNamedGraphqlType(graphqlType: string): string {
  return graphqlType.replaceAll(/[[\]!]/gu, '');
}

function isCacheKeyOnType(
  config: ResolvedConfig,
  parentType: string | undefined,
  schemaField: string | undefined,
): boolean {
  if (schemaField === '__typename') {
    return true;
  }
  if (parentType === undefined || schemaField === undefined) {
    return false;
  }
  const typeCfg = config.types?.[parentType];
  if (typeCfg?.keys !== undefined) {
    return typeCfg.keys.includes(schemaField);
  }
  if (typeCfg?.merge === true) {
    return false;
  }
  return schemaField === 'id';
}

function collectBranches(expr: Expression, out: Expression[], modules: Ts7Modules): void {
  const { ast, astIs } = modules;
  if (astIs.isParenthesizedExpression(expr)) {
    collectBranches(expr.expression, out, modules);
    return;
  }
  if (astIs.isBinaryExpression(expr)) {
    const opKind = expr.operatorToken.kind;
    if (
      opKind === ast.SyntaxKind.QuestionQuestionToken ||
      opKind === ast.SyntaxKind.BarBarToken ||
      opKind === ast.SyntaxKind.AmpersandAmpersandToken
    ) {
      collectBranches(expr.left, out, modules);
      collectBranches(expr.right, out, modules);
      return;
    }
  }
  if (astIs.isConditionalExpression(expr)) {
    collectBranches(expr.whenTrue, out, modules);
    collectBranches(expr.whenFalse, out, modules);
    return;
  }
  out.push(expr);
}

function markTrackedDeclKeysRead(declKeys: readonly string[], ctx: TypeWalkContext): void {
  for (const key of declKeys) {
    const fieldPath = ctx.trackedDeclKeyToPath.get(key);
    if (fieldPath !== undefined) {
      ctx.readPaths.add(fieldPath);
    }
  }
}

async function resolveDeclKeysOfSymbol(
  symbol: TsSymbol,
  ctx: TypeWalkContext,
): Promise<readonly string[]> {
  const { astIs } = ctx.modules;
  const candidateHandles = symbol.declarations.filter((handle) =>
    ctx.trackedFilePaths.has(handle.path),
  );
  if (candidateHandles.length === 0) {
    return [];
  }
  const resolved = await Promise.all(
    candidateHandles.map(async (handle) => ({
      path: handle.path,
      node: await handle.resolve(ctx.project),
    })),
  );
  const keys: string[] = [];
  for (const { path, node } of resolved) {
    if (node !== undefined && astIs.isPropertySignatureDeclaration(node)) {
      keys.push(makeDeclKey(path, node.name.pos, node.name.end));
    }
  }
  return keys;
}

async function markPropertyReadsOnType(
  ctx: TypeWalkContext,
  recvType: TsType,
  propName: string,
): Promise<void> {
  const nonNull = await ctx.checker.getNonNullableType(recvType);
  const members = nonNull.isUnionType() ? await nonNull.getTypes() : [nonNull];
  await Promise.all(
    members.map(async (member) => {
      const propSym = await ctx.checker.getPropertyOfType(member, propName);
      if (propSym === undefined) {
        return;
      }
      const declKeys = await resolveDeclKeysOfSymbol(propSym, ctx);
      markTrackedDeclKeysRead(declKeys, ctx);
    }),
  );
}

async function isExternalLibType(type: TsType): Promise<boolean> {
  const sym = await type.getSymbol();
  const firstDecl = sym?.declarations[0];
  return firstDecl !== undefined && toPosixPath(firstDecl.path).includes('/node_modules/');
}

async function unwrapVueReactiveValueType(
  type: TsType,
  checker: Checker,
): Promise<TsType | undefined> {
  if (!type.isObjectType()) {
    return undefined;
  }
  const sym = await type.getSymbol();
  if (sym === undefined || !VUE_REACTIVE_WRAPPER_NAMES.has(sym.name)) {
    return undefined;
  }
  const valueProp = await checker.getPropertyOfType(type, 'value');
  return valueProp === undefined ? undefined : await checker.getTypeOfSymbol(valueProp);
}

async function recordOpaqueReachableKeys(
  type: TsType,
  ctx: TypeWalkContext,
  visited: Set<number> = new Set(),
  depth = 0,
): Promise<void> {
  if (depth > MAX_TYPE_WALK_DEPTH || visited.has(type.id)) {
    return;
  }
  visited.add(type.id);

  if (type.isUnionType() || type.isIntersectionType()) {
    const members = await type.getTypes();
    await Promise.all(
      members.map((member) => recordOpaqueReachableKeys(member, ctx, visited, depth)),
    );
    return;
  }

  const reactiveInner = await unwrapVueReactiveValueType(type, ctx.checker);
  if (reactiveInner !== undefined) {
    await recordOpaqueReachableKeys(reactiveInner, ctx, visited, depth);
    return;
  }

  if (await ctx.checker.isArrayLikeType(type)) {
    const elemType = await type.getNumberIndexType();
    if (elemType !== undefined) {
      await recordOpaqueReachableKeys(elemType, ctx, visited, depth + 1);
    }
    return;
  }

  const callSigs = await type.getCallSignatures();
  if (callSigs.length > 0) {
    await Promise.all(
      callSigs.map(async (sig) => {
        const retType = await sig.getReturnType();
        await recordOpaqueReachableKeys(retType, ctx, visited, depth + 1);
      }),
    );
    return;
  }

  if (!type.isObjectType() || (await isExternalLibType(type))) {
    return;
  }

  const props = await type.getProperties();
  if (props.length > 64) {
    return;
  }
  const activeProps = props.filter((prop) => !FLAMME_BRAND_PROPERTIES.has(prop.name));
  await Promise.all(
    activeProps.map(async (prop) => {
      const [declKeys, propType] = await Promise.all([
        resolveDeclKeysOfSymbol(prop, ctx),
        ctx.checker.getTypeOfSymbol(prop),
      ]);
      markTrackedDeclKeysRead(declKeys, ctx);
      await recordOpaqueReachableKeys(propType, ctx, visited, depth + 1);
    }),
  );
}

async function isOpaqueTargetType(type: TsType, modules: Ts7Modules): Promise<boolean> {
  const { TypeFlags } = modules.asyncApi;
  if ((type.flags & (TypeFlags.Any | TypeFlags.Unknown | TypeFlags.NonPrimitive)) !== 0) {
    return true;
  }
  if (type.isObjectType()) {
    const stringIndex = await type.getStringIndexType();
    if (stringIndex !== undefined) {
      const props = await type.getProperties();
      return props.length === 0;
    }
  }
  return false;
}

async function isPureMaskedKeyType(type: TsType, modules: Ts7Modules): Promise<boolean> {
  const { TypeFlags } = modules.asyncApi;
  if (type.isUnionType()) {
    const members = await type.getTypes();
    const nonNullish = members.filter(
      (member) => (member.flags & (TypeFlags.Null | TypeFlags.Undefined)) === 0,
    );
    if (nonNullish.length === 0) {
      return false;
    }
    const checks = await Promise.all(
      nonNullish.map((member) => isPureMaskedKeyType(member, modules)),
    );
    return checks.every(Boolean);
  }
  if (!type.isObjectType()) {
    return false;
  }
  const props = await type.getProperties();
  return props.length > 0 && props.every((prop) => FLAMME_BRAND_PROPERTIES.has(prop.name));
}

async function alignValueToTargetType(
  valType: TsType,
  targetType: TsType,
  ctx: TypeWalkContext,
  depth = 0,
): Promise<void> {
  const { TypeFlags } = ctx.modules.asyncApi;
  if (depth > MAX_TYPE_WALK_DEPTH) {
    return;
  }
  const visitKey = `${String(valType.id)}->${String(targetType.id)}`;
  if (ctx.alignVisited.has(visitKey)) {
    return;
  }
  ctx.alignVisited.add(visitKey);

  if (
    (valType.flags &
      (TypeFlags.Null |
        TypeFlags.Undefined |
        TypeFlags.StringLike |
        TypeFlags.NumberLike |
        TypeFlags.BooleanLike |
        TypeFlags.Void |
        TypeFlags.Never)) !==
    0
  ) {
    return;
  }
  if ((targetType.flags & (TypeFlags.Null | TypeFlags.Undefined)) !== 0) {
    return;
  }
  if (await isPureMaskedKeyType(targetType, ctx.modules)) {
    return;
  }

  const unwrappedVal = await unwrapVueReactiveValueType(valType, ctx.checker);
  const unwrappedTarget = await unwrapVueReactiveValueType(targetType, ctx.checker);
  if (unwrappedVal !== undefined || unwrappedTarget !== undefined) {
    await alignValueToTargetType(
      unwrappedVal ?? valType,
      unwrappedTarget ?? targetType,
      ctx,
      depth,
    );
    return;
  }

  if (targetType.isTypeParameter()) {
    const constraint = await targetType.getConstraint();
    if (constraint !== undefined) {
      await alignValueToTargetType(valType, constraint, ctx, depth);
      return;
    }
    await recordOpaqueReachableKeys(valType, ctx);
    return;
  }

  if (await isOpaqueTargetType(targetType, ctx.modules)) {
    await recordOpaqueReachableKeys(valType, ctx);
    return;
  }

  if (valType.id === targetType.id) {
    return;
  }

  if (valType.isUnionType() || valType.isIntersectionType()) {
    const members = await valType.getTypes();
    await Promise.all(
      members.map((member) => alignValueToTargetType(member, targetType, ctx, depth)),
    );
    return;
  }

  if (targetType.isUnionType() || targetType.isIntersectionType()) {
    const members = await targetType.getTypes();
    await Promise.all(members.map((member) => alignValueToTargetType(valType, member, ctx, depth)));
    return;
  }

  const [valCalls, targetCalls] = await Promise.all([
    valType.getCallSignatures(),
    targetType.getCallSignatures(),
  ]);
  if (valCalls.length > 0) {
    if (targetCalls.length > 0) {
      await Promise.all(
        valCalls.flatMap((vSig) =>
          targetCalls.map(async (tSig) => {
            const [vRet, tRet] = await Promise.all([vSig.getReturnType(), tSig.getReturnType()]);
            await alignValueToTargetType(vRet, tRet, ctx, depth + 1);
          }),
        ),
      );
      return;
    }
    await recordOpaqueReachableKeys(valType, ctx);
    return;
  }

  if (
    (await ctx.checker.isArrayLikeType(valType)) &&
    (await ctx.checker.isArrayLikeType(targetType))
  ) {
    const [valElem, targetElem] = await Promise.all([
      valType.getNumberIndexType(),
      targetType.getNumberIndexType(),
    ]);
    if (valElem !== undefined && targetElem !== undefined) {
      await alignValueToTargetType(valElem, targetElem, ctx, depth + 1);
    }
    return;
  }

  if (!valType.isObjectType() || !targetType.isObjectType()) {
    return;
  }

  const [valExt, targetExt] = await Promise.all([
    isExternalLibType(valType),
    isExternalLibType(targetType),
  ]);
  if (valExt || targetExt) {
    return;
  }

  const targetProps = await targetType.getProperties();
  if (targetProps.length > 64) {
    return;
  }
  const activeProps = targetProps.filter(
    (prop) => !FLAMME_BRAND_PROPERTIES.has(prop.name) && !prop.name.startsWith('__'),
  );
  await Promise.all(
    activeProps.map(async (targetProp) => {
      const valProp = await ctx.checker.getPropertyOfType(valType, targetProp.name);
      if (valProp === undefined) {
        return;
      }
      const [valDeclKeys, targetDeclKeys, valPropType, targetPropType] = await Promise.all([
        resolveDeclKeysOfSymbol(valProp, ctx),
        resolveDeclKeysOfSymbol(targetProp, ctx),
        ctx.checker.getTypeOfSymbol(valProp),
        ctx.checker.getTypeOfSymbol(targetProp),
      ]);
      const isSameFragmentProp = targetDeclKeys.some((key) => ctx.trackedDeclKeyToPath.has(key));
      if (!isSameFragmentProp) {
        markTrackedDeclKeysRead(valDeclKeys, ctx);
      }
      await alignValueToTargetType(valPropType, targetPropType, ctx, depth + 1);
    }),
  );
}

function classifyCall(
  call: CallExpression,
  modules: Ts7Modules,
): { readonly skip: boolean; readonly opaque: boolean } {
  const { astIs } = modules;
  const expr = call.expression;
  if (astIs.isIdentifier(expr)) {
    const name = expr.text;
    if (name === '__VLS_asFunctionalDirective' || name === '__VLS_emit') {
      return { skip: false, opaque: true };
    }
    return {
      skip: VLS_BOILERPLATE_CALLS.has(name) || NON_ESCAPING_LOCAL_CALLS.has(name),
      opaque: name === 'provide' || name === 'defineExpose' || name === 'structuredClone',
    };
  }
  if (astIs.isPropertyAccessExpression(expr)) {
    const propName = expr.name.text;
    const objName = astIs.isIdentifier(expr.expression) ? expr.expression.text : '';
    if (objName === '__VLS_helpers') {
      if (propName.includes('Directive') || propName.includes('Slot')) {
        return { skip: false, opaque: true };
      }
      return { skip: true, opaque: false };
    }
    if (objName === '__VLS_ctx') {
      return { skip: true, opaque: false };
    }
    if (objName === '__VLS_slots' || propName === '__VLS_slots') {
      return { skip: false, opaque: true };
    }
    return {
      skip:
        VLS_BOILERPLATE_CALLS.has(objName) ||
        VLS_BOILERPLATE_CALLS.has(propName) ||
        NON_ESCAPING_METHOD_CALLS.has(propName),
      opaque:
        (objName === 'JSON' && propName === 'stringify') ||
        (objName === 'Object' &&
          (propName === 'keys' ||
            propName === 'values' ||
            propName === 'entries' ||
            propName === 'assign' ||
            propName === 'fromEntries')) ||
        (objName === 'console' &&
          (propName === 'log' || propName === 'info' || propName === 'warn' || propName === 'dir')),
    };
  }
  return { skip: false, opaque: false };
}

async function isExternalDeclaredCallee(call: CallExpression, checker: Checker): Promise<boolean> {
  const calleeType = await checker.getTypeAtLocation(call.expression);
  const sym = await calleeType.getSymbol();
  if (sym === undefined || sym.declarations.length === 0) {
    return false;
  }
  return sym.declarations.every((decl) => {
    const p = toPosixPath(decl.path);
    return p.includes('/node_modules/') || p.endsWith('.d.ts');
  });
}

interface OwnerAstNodes {
  readonly propertyAccesses: readonly PropertyAccessExpression[];
  readonly bindingElements: readonly BindingElement[];
  readonly elementAccesses: readonly ElementAccessExpression[];
  readonly propertyAssignments: readonly PropertyAssignment[];
  readonly shorthandAssignments: readonly ShorthandPropertyAssignment[];
  readonly calls: readonly CallExpression[];
  readonly spreads: readonly SpreadAssignment[];
  readonly spreadElements: readonly SpreadElement[];
  readonly typedVarDecls: readonly VariableDeclaration[];
  readonly returnStmts: readonly ReturnStatement[];
  readonly typedArrowExprs: readonly ArrowFunction[];
  readonly binaryExprs: readonly BinaryExpression[];
  readonly arrayLiterals: readonly ArrayLiteralExpression[];
  readonly forInStmts: readonly ForInStatement[];
  readonly vlsSlotsDecls: readonly Node[];
}

function collectOwnerAstNodes(ownerSf: SourceFile, modules: Ts7Modules): OwnerAstNodes {
  const { ast, astIs } = modules;
  const propertyAccesses: PropertyAccessExpression[] = [];
  const bindingElements: BindingElement[] = [];
  const elementAccesses: ElementAccessExpression[] = [];
  const propertyAssignments: PropertyAssignment[] = [];
  const shorthandAssignments: ShorthandPropertyAssignment[] = [];
  const calls: CallExpression[] = [];
  const spreads: SpreadAssignment[] = [];
  const spreadElements: SpreadElement[] = [];
  const typedVarDecls: VariableDeclaration[] = [];
  const returnStmts: ReturnStatement[] = [];
  const typedArrowExprs: ArrowFunction[] = [];
  const binaryExprs: BinaryExpression[] = [];
  const arrayLiterals: ArrayLiteralExpression[] = [];
  const forInStmts: ForInStatement[] = [];
  const vlsSlotsDecls: Node[] = [];

  function walk(node: Node): void {
    if (astIs.isPropertyAccessExpression(node)) {
      propertyAccesses.push(node);
    } else if (astIs.isBindingElement(node)) {
      bindingElements.push(node);
    } else if (astIs.isElementAccessExpression(node)) {
      elementAccesses.push(node);
    } else if (astIs.isPropertyAssignment(node)) {
      propertyAssignments.push(node);
    } else if (astIs.isShorthandPropertyAssignment(node)) {
      shorthandAssignments.push(node);
    } else if (astIs.isCallExpression(node)) {
      calls.push(node);
    } else if (astIs.isSpreadAssignment(node)) {
      spreads.push(node);
    } else if (astIs.isSpreadElement(node)) {
      spreadElements.push(node);
    } else if (
      astIs.isVariableDeclaration(node) &&
      node.type !== undefined &&
      node.initializer !== undefined
    ) {
      typedVarDecls.push(node);
    } else if (astIs.isReturnStatement(node) && node.expression !== undefined) {
      returnStmts.push(node);
    } else if (
      astIs.isArrowFunction(node) &&
      node.type !== undefined &&
      !astIs.isBlock(node.body)
    ) {
      typedArrowExprs.push(node);
    } else if (
      astIs.isBinaryExpression(node) &&
      (node.operatorToken.kind === ast.SyntaxKind.EqualsToken ||
        node.operatorToken.kind === ast.SyntaxKind.InKeyword)
    ) {
      binaryExprs.push(node);
    } else if (astIs.isArrayLiteralExpression(node) && node.elements.length > 0) {
      arrayLiterals.push(node);
    } else if (astIs.isForInStatement(node)) {
      forInStmts.push(node);
    } else if (astIs.isTypeAliasDeclaration(node) && node.name.text === '__VLS_Slots') {
      vlsSlotsDecls.push(node);
    }
    node.forEachChild((child) => {
      walk(child);
      return undefined;
    });
  }
  walk(ownerSf);
  return {
    propertyAccesses,
    bindingElements,
    elementAccesses,
    propertyAssignments,
    shorthandAssignments,
    calls,
    spreads,
    spreadElements,
    typedVarDecls,
    returnStmts,
    typedArrowExprs,
    binaryExprs,
    arrayLiterals,
    forInStmts,
    vlsSlotsDecls,
  };
}

function isInsideTypeContext(node: Node, modules: Ts7Modules): boolean {
  const { SyntaxKind } = modules.ast;
  let cursor: Node | undefined = node.parent;
  while (cursor !== undefined) {
    if (
      cursor.kind === SyntaxKind.IndexedAccessType ||
      cursor.kind === SyntaxKind.TypeAliasDeclaration ||
      cursor.kind === SyntaxKind.InterfaceDeclaration ||
      cursor.kind === SyntaxKind.TypeLiteral ||
      cursor.kind === SyntaxKind.TypeQuery ||
      cursor.kind === SyntaxKind.TypeReference
    ) {
      return true;
    }
    cursor = cursor.parent;
  }
  return false;
}

function matchRustSite(
  prop: Pick<TrackedPropRecord, 'parentPath' | 'responseKey'>,
  sites: readonly RustFieldSite[],
  parentTypeByPath: ReadonlyMap<string, string>,
  consumedIndices: Set<number>,
): RustFieldSite | undefined {
  const expectedParentType = parentTypeByPath.get(prop.parentPath);
  if (expectedParentType !== undefined) {
    const idx = sites.findIndex(
      (site, i) =>
        !consumedIndices.has(i) &&
        site.parentType === expectedParentType &&
        site.responseKey === prop.responseKey,
    );
    if (idx >= 0) {
      consumedIndices.add(idx);
      return sites[idx];
    }
  }
  const matching = sites
    .map((site, i) => ({ site, i }))
    .filter(({ site, i }) => !consumedIndices.has(i) && site.responseKey === prop.responseKey);
  if (matching.length === 1 && matching[0] !== undefined) {
    consumedIndices.add(matching[0].i);
    return matching[0].site;
  }
  return undefined;
}

function inferRootTypeName(fragmentSf: SourceFile, fragmentName: string): string | undefined {
  const match = new RegExp(
    `"[^"]*:${fragmentName}":\\s*\\{\\s*readonly\\s+owner:\\s*"([^"]+)"`,
    'u',
  ).exec(fragmentSf.text);
  return match?.[1];
}

function parseIgnoreDirectives(filePath: string): readonly IgnoreDirective[] {
  let content: string;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch {
    return [];
  }
  const lines = content.split(/\r?\n/u);
  const directives: IgnoreDirective[] = [];
  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineText = lines[idx] ?? '';
    const match = IGNORE_DIRECTIVE_PATTERN.exec(lineText);
    if (match === null) {
      continue;
    }
    const rawTail = (match[1] ?? '').split('--')[0] ?? '';
    const codes: ('FLM1079' | 'FLM1080')[] = [];
    for (const token of rawTail.matchAll(/FLM[0-9]{4}/gu)) {
      const code = token[0];
      if ((code === 'FLM1079' || code === 'FLM1080') && !codes.includes(code)) {
        codes.push(code);
      }
    }
    if (codes.length === 0) {
      continue;
    }
    let targetIdx = idx + 1;
    while (targetIdx < lines.length && (lines[targetIdx] ?? '').trim() === '') {
      targetIdx += 1;
    }
    directives.push({
      commentLine: idx + 1,
      targetLine: targetIdx + 1,
      column: match.index + 1,
      codes,
      usedCodes: new Set<string>(),
    });
  }
  return directives;
}

function extractFragmentsFromUsage(
  projectDir: string,
  cwd: string,
  entries: readonly UsageEntry[],
): readonly FragmentRecord[] {
  const byKey = new Map<
    string,
    {
      readonly name: string;
      readonly file: string;
      readonly absFile: string;
      readonly ownerAbs: string;
      readonly ownerRel: string;
      readonly rustSites: RustFieldSite[];
    }
  >();

  for (const entry of entries) {
    if (entry.memberKind !== 'field') {
      continue;
    }
    for (const site of entry.sites) {
      if (site.kind !== 'fragment') {
        continue;
      }
      const key = `${site.document}::${site.file}`;
      let record = byKey.get(key);
      if (record === undefined) {
        const absFile = resolve(projectDir, site.file);
        const ownerAbs = site.file.endsWith('.vue')
          ? absFile
          : resolveFragmentOwnerFromDisk(absFile);
        if (ownerAbs === undefined) {
          continue;
        }
        record = {
          name: site.document,
          file: toPosixPath(relative(cwd, absFile) || site.file),
          absFile,
          ownerAbs,
          ownerRel: toPosixPath(relative(cwd, ownerAbs)),
          rustSites: [],
        };
        byKey.set(key, record);
      }
      record.rustSites.push({
        parentType: entry.parentType,
        schemaField: entry.name,
        responseKey: site.alias ?? entry.name,
        coordinate: entry.coordinate,
        returnType: entry.type,
        line: site.line,
        column: site.column,
      });
    }
  }

  return [...byKey.values()].toSorted((a, b) => a.name.localeCompare(b.name));
}

async function buildProjectFileIndexes(
  projects: readonly OpenedTsProject[],
  runtimeDirPosix: string,
  client: string | undefined,
): Promise<readonly IndexedTsProject[]> {
  return await Promise.all(
    projects.map(async (entry) => {
      const fileNames = await entry.project.program.getSourceFileNames();
      const sourceFileSet = new Set<string>(fileNames);
      const byFrag = new Map<string, string[]>();
      const clientArtifactsSegment = client === undefined ? undefined : `/${client}/artifacts/`;

      for (const fileName of fileNames) {
        const normalized = toPosixPath(fileName);
        const isInGeneratedDir =
          normalized.startsWith(`${runtimeDirPosix}/`) || normalized.includes('/.flamme/');
        if (!isInGeneratedDir) {
          continue;
        }
        if (
          clientArtifactsSegment !== undefined &&
          !normalized.includes(clientArtifactsSegment) &&
          !normalized.endsWith(`/artifacts/${normalized.split('/').at(-1) ?? ''}`)
        ) {
          continue;
        }
        const match = ARTIFACT_FILE_PATTERN.exec(normalized);
        const fragName = match?.[1];
        if (fragName === undefined) {
          continue;
        }
        const existing = byFrag.get(fragName);
        if (existing === undefined) {
          byFrag.set(fragName, [fileName]);
        } else {
          existing.push(fileName);
        }
      }

      return {
        entry,
        sourceFileSet,
        artifactFilesByFragName: byFrag,
      };
    }),
  );
}

async function findProjectForFragment(
  frag: FragmentRecord,
  projects: readonly IndexedTsProject[],
): Promise<
  | {
      readonly entry: OpenedTsProject;
      readonly fragmentSf: SourceFile;
      readonly ownerSf: SourceFile;
      readonly artifactSfs: readonly { readonly filePath: string; readonly sf: SourceFile }[];
    }
  | undefined
> {
  const matchingProjects = projects.filter(
    (indexed) =>
      indexed.sourceFileSet.has(frag.absFile) && indexed.sourceFileSet.has(frag.ownerAbs),
  );
  if (matchingProjects.length === 0) {
    return undefined;
  }
  const loaded = await Promise.all(
    matchingProjects.map(async (indexed) => {
      const artifactPaths = indexed.artifactFilesByFragName.get(frag.name) ?? [];
      const [fragmentSf, ownerSf, ...loadedArtifacts] = await Promise.all([
        indexed.entry.project.program.getSourceFile(frag.absFile),
        indexed.entry.project.program.getSourceFile(frag.ownerAbs),
        ...artifactPaths.map(async (filePath) => ({
          filePath,
          sf: await indexed.entry.project.program.getSourceFile(filePath),
        })),
      ]);
      return { entry: indexed.entry, fragmentSf, ownerSf, loadedArtifacts };
    }),
  );
  for (const candidate of loaded) {
    if (candidate.fragmentSf !== undefined && candidate.ownerSf !== undefined) {
      const artifactSfs: { readonly filePath: string; readonly sf: SourceFile }[] = [];
      for (const item of candidate.loadedArtifacts) {
        if (item.sf !== undefined) {
          artifactSfs.push({ filePath: item.filePath, sf: item.sf });
        }
      }
      return {
        entry: candidate.entry,
        fragmentSf: candidate.fragmentSf,
        ownerSf: candidate.ownerSf,
        artifactSfs,
      };
    }
  }
  return undefined;
}

function collectTrackedPropsFromSources(
  sources: readonly { readonly filePath: string; readonly sf: SourceFile }[],
  fragmentName: string,
  modules: Ts7Modules,
): { readonly foundDataAlias: boolean; readonly props: readonly TrackedPropRecord[] } {
  const { astIs } = modules;
  const dataTypeName = `${fragmentName}$data`;
  const completeTypeName = `${fragmentName}$complete`;
  const byPath = new Map<string, TrackedPropRecord>();
  const ordered: TrackedPropRecord[] = [];
  let foundDataAlias = false;

  const mergeRecords = (records: readonly DataPropRecord[], createMissing: boolean): void => {
    for (const rec of records) {
      const existing = byPath.get(rec.path);
      if (existing === undefined) {
        if (!createMissing) {
          continue;
        }
        const entry: TrackedPropRecord = {
          path: rec.path,
          responseKey: rec.responseKey,
          parentPath: rec.parentPath,
          isLeaf: rec.isLeaf,
          siblingFieldCount: rec.siblingFieldCount,
          parentHasSpreads: rec.parentHasSpreads,
          decls: [{ declKey: rec.declKey, filePath: rec.filePath, node: rec.node }],
        };
        byPath.set(rec.path, entry);
        ordered.push(entry);
      } else if (!existing.decls.some((d) => d.declKey === rec.declKey)) {
        existing.decls.push({ declKey: rec.declKey, filePath: rec.filePath, node: rec.node });
      }
    }
  };

  for (const { filePath, sf } of sources) {
    const dataProps: DataPropRecord[] = [];
    const completeProps: DataPropRecord[] = [];
    for (const stmt of sf.statements) {
      if (astIs.isTypeAliasDeclaration(stmt)) {
        if (stmt.name.text === dataTypeName) {
          foundDataAlias = true;
          collectDataProps(stmt.type, filePath, '', dataProps, modules);
        } else if (stmt.name.text === completeTypeName) {
          collectDataProps(stmt.type, filePath, '', completeProps, modules);
        }
      }
    }
    mergeRecords(dataProps, true);
    if (completeProps.length > 0) {
      mergeRecords(completeProps, false);
    }
  }

  return { foundDataAlias, props: ordered };
}

function bindingElementPropertyName(
  binding: BindingElement,
  modules: Ts7Modules,
): string | undefined {
  const { astIs } = modules;
  if (binding.propertyName !== undefined) {
    if (astIs.isIdentifier(binding.propertyName) || astIs.isStringLiteral(binding.propertyName)) {
      return binding.propertyName.text;
    }
    return undefined;
  }
  return binding.name !== undefined && astIs.isIdentifier(binding.name)
    ? binding.name.text
    : undefined;
}

async function analyzeSingleFragment(options: {
  readonly config: ResolvedConfig;
  readonly runtimeDirPosix: string;
  readonly includeKeys: boolean;
  readonly client: string | undefined;
  readonly frag: FragmentRecord;
  readonly project: Project;
  readonly fragmentSf: SourceFile;
  readonly ownerSf: SourceFile;
  readonly artifactSfs: readonly { readonly filePath: string; readonly sf: SourceFile }[];
  readonly modules: Ts7Modules;
}): Promise<{
  readonly diagnostics: readonly CatalogDiagnostic[];
  readonly suppressedCount: number;
  readonly skippedReason?: string;
}> {
  const {
    config,
    runtimeDirPosix,
    includeKeys,
    client,
    frag,
    project,
    fragmentSf,
    ownerSf,
    artifactSfs,
    modules,
  } = options;
  const { checker, languageService } = project;
  const { ast, astIs, asyncApi } = modules;

  const dataTypeName = `${frag.name}$data`;
  const typeSources: readonly { readonly filePath: string; readonly sf: SourceFile }[] = [
    { filePath: frag.absFile, sf: fragmentSf },
    ...artifactSfs,
  ];
  const { foundDataAlias, props } = collectTrackedPropsFromSources(typeSources, frag.name, modules);
  if (!foundDataAlias) {
    return {
      diagnostics: [],
      suppressedCount: 0,
      skippedReason: `Fragment type "${dataTypeName}" was not generated in virtual TypeScript output (check @flamme-graphql/content-mapper/vue-plugin configuration).`,
    };
  }
  if (props.length === 0) {
    return { diagnostics: [], suppressedCount: 0 };
  }

  const parentTypeByPath = new Map<string, string>();
  const rootType =
    inferRootTypeName(fragmentSf, frag.name) ??
    artifactSfs.map((item) => inferRootTypeName(item.sf, frag.name)).find((t) => t !== undefined);
  if (rootType !== undefined) {
    parentTypeByPath.set('', rootType);
  }
  const rustSiteByPath = new Map<string, RustFieldSite>();
  const sortedRustSites = [...frag.rustSites].toSorted((a, b) =>
    a.line !== b.line ? a.line - b.line : a.column - b.column,
  );
  const consumedRustSites = new Set<number>();
  for (const prop of props) {
    const site = matchRustSite(prop, sortedRustSites, parentTypeByPath, consumedRustSites);
    if (site !== undefined) {
      rustSiteByPath.set(prop.path, site);
      if (!prop.isLeaf) {
        parentTypeByPath.set(prop.path, unwrapNamedGraphqlType(site.returnType));
      }
    }
  }

  const trackedProps: TrackedPropRecord[] = [];
  const keyFieldByPath = new Map<string, boolean>();
  for (const prop of props) {
    const rustSite = rustSiteByPath.get(prop.path);
    const isTypename = prop.responseKey === '__typename' || rustSite?.schemaField === '__typename';
    const isCacheKey = isCacheKeyOnType(config, rustSite?.parentType, rustSite?.schemaField);
    const isKeyField = isCacheKey || isTypename;
    keyFieldByPath.set(prop.path, isKeyField);
    if (rustSite === undefined) {
      continue;
    }
    if (isKeyField && !includeKeys) {
      continue;
    }
    trackedProps.push(prop);
  }

  const readPaths = new Set<string>();
  const trackedFilePaths = new Set<string>();
  const trackedDeclKeyToPath = new Map<string, string>();
  for (const prop of trackedProps) {
    for (const decl of prop.decls) {
      trackedFilePaths.add(decl.filePath);
      trackedDeclKeyToPath.set(decl.declKey, prop.path);
    }
  }

  const hasUnreadTracked = (): boolean => trackedProps.some((prop) => !readPaths.has(prop.path));
  const unreadResponseKeys = (): Set<string> => {
    const set = new Set<string>();
    for (const prop of trackedProps) {
      if (!readPaths.has(prop.path)) {
        set.add(prop.responseKey);
      }
    }
    return set;
  };

  if (trackedProps.length > 0) {
    const ctx: TypeWalkContext = {
      checker,
      project,
      modules,
      trackedFilePaths,
      trackedDeclKeyToPath,
      readPaths,
      alignVisited: new Set<string>(),
    };
    const ownerAst = collectOwnerAstNodes(ownerSf, modules);

    const initialNameSet = unreadResponseKeys();
    const directAccessNodes = ownerAst.propertyAccesses
      .filter(
        (access) => initialNameSet.has(access.name.text) && !isInsideTypeContext(access, modules),
      )
      .map((access) => access.name);
    if (directAccessNodes.length > 0) {
      const accessSymbols = await checker.getSymbolAtLocation(directAccessNodes);
      const nonNullSymbols = accessSymbols.filter((sym): sym is TsSymbol => sym !== undefined);
      await Promise.all(
        nonNullSymbols.map(async (sym) => {
          const declKeys = await resolveDeclKeysOfSymbol(sym, ctx);
          markTrackedDeclKeysRead(declKeys, ctx);
        }),
      );
    }

    if (hasUnreadTracked() && ownerAst.bindingElements.length > 0) {
      const activeNames = unreadResponseKeys();
      const patternProps = new Map<ObjectBindingPattern, Set<string>>();
      for (const binding of ownerAst.bindingElements) {
        if (!astIs.isObjectBindingPattern(binding.parent)) {
          continue;
        }
        const propName = bindingElementPropertyName(binding, modules);
        if (propName === undefined || !activeNames.has(propName)) {
          continue;
        }
        const existing = patternProps.get(binding.parent);
        if (existing === undefined) {
          patternProps.set(binding.parent, new Set([propName]));
        } else {
          existing.add(propName);
        }
      }
      if (patternProps.size > 0) {
        const patterns = [...patternProps.keys()];
        const patternTypes = await checker.getTypeAtLocation(patterns);
        await Promise.all(
          patterns.map(async (pattern, index) => {
            const patternType = patternTypes[index];
            const names = patternProps.get(pattern);
            if (patternType === undefined || names === undefined) {
              return;
            }
            await Promise.all(
              [...names].map((propName) => markPropertyReadsOnType(ctx, patternType, propName)),
            );
          }),
        );
      }
    }

    if (hasUnreadTracked()) {
      const unreadNameSet = unreadResponseKeys();
      const matchingAccesses = ownerAst.propertyAccesses.filter(
        (access) => unreadNameSet.has(access.name.text) && !isInsideTypeContext(access, modules),
      );
      await Promise.all(
        matchingAccesses.map(async (access) => {
          const branches: Expression[] = [];
          collectBranches(access.expression, branches, modules);
          await Promise.all(
            branches.map(async (branch) => {
              const branchType = await checker.getTypeAtLocation(branch);
              await markPropertyReadsOnType(ctx, branchType, access.name.text);
            }),
          );
        }),
      );
    }

    if (hasUnreadTracked()) {
      const unreadNameSet = unreadResponseKeys();
      const nonNumericElementAccesses = ownerAst.elementAccesses.filter(
        (elemAccess) => elemAccess.argumentExpression.kind !== ast.SyntaxKind.NumericLiteral,
      );
      await Promise.all(
        nonNumericElementAccesses.map(async (elemAccess) => {
          const [argType, recvType] = await Promise.all([
            checker.getTypeAtLocation(elemAccess.argumentExpression),
            checker.getTypeAtLocation(elemAccess.expression),
          ]);
          const argMembers = argType.isUnionType() ? await argType.getTypes() : [argType];
          const hasWideKey = argMembers.some(
            (member) =>
              (member.flags &
                (asyncApi.TypeFlags.String |
                  asyncApi.TypeFlags.Any |
                  asyncApi.TypeFlags.Unknown |
                  asyncApi.TypeFlags.TypeParameter)) !==
              0,
          );
          if (hasWideKey) {
            await recordOpaqueReachableKeys(recvType, ctx);
            return;
          }
          const relevantKeys = argMembers
            .filter((member) => member.isStringLiteralType() && unreadNameSet.has(member.value))
            .map((member) => (member.isStringLiteralType() ? member.value : ''));
          await Promise.all(
            relevantKeys.map((keyName) => markPropertyReadsOnType(ctx, recvType, keyName)),
          );
        }),
      );
    }

    if (hasUnreadTracked()) {
      await Promise.all(
        ownerAst.propertyAssignments.map(async (assignment) => {
          const [ctxType, valType] = await Promise.all([
            checker.getContextualType(assignment.initializer),
            checker.getTypeAtLocation(assignment.initializer),
          ]);
          if (ctxType !== undefined) {
            await alignValueToTargetType(valType, ctxType, ctx);
          }
        }),
      );
    }

    if (hasUnreadTracked()) {
      await Promise.all(
        ownerAst.shorthandAssignments.map(async (shorthand) => {
          if (!astIs.isIdentifier(shorthand.name)) {
            return;
          }
          const [ctxType, valType] = await Promise.all([
            checker.getContextualType(shorthand.name),
            checker.getTypeAtLocation(shorthand.name),
          ]);
          if (ctxType !== undefined) {
            await alignValueToTargetType(valType, ctxType, ctx);
          }
        }),
      );
    }

    if (hasUnreadTracked()) {
      await Promise.all(
        ownerAst.calls.map(async (call) => {
          const callee = classifyCall(call, modules);
          if (callee.skip) {
            return;
          }
          const [externalCallee, resolvedSig] = await Promise.all([
            callee.opaque ? Promise.resolve(true) : isExternalDeclaredCallee(call, checker),
            callee.opaque ? Promise.resolve(undefined) : checker.getResolvedSignature(call),
          ]);
          const targetSig =
            resolvedSig !== undefined && !(await checker.isUnknownSignature(resolvedSig))
              ? ((await resolvedSig.getTarget()) ?? resolvedSig)
              : undefined;
          await Promise.all(
            call.arguments.map(async (arg, argIndex) => {
              const valType = await checker.getTypeAtLocation(arg);
              if (callee.opaque) {
                await recordOpaqueReachableKeys(valType, ctx);
                return;
              }
              const [ctxType, declaredParamType] = await Promise.all([
                checker.getContextualType(arg),
                targetSig === undefined
                  ? Promise.resolve(undefined)
                  : checker.getParameterType(targetSig, argIndex),
              ]);
              const targetType = declaredParamType ?? ctxType;
              if (targetType === undefined || (externalCallee && valType.id === targetType.id)) {
                await recordOpaqueReachableKeys(valType, ctx);
                return;
              }
              await alignValueToTargetType(valType, targetType, ctx);
            }),
          );
        }),
      );
    }

    if (hasUnreadTracked()) {
      await Promise.all(
        ownerAst.spreads.map(async (spread) => {
          const valType = await checker.getTypeAtLocation(spread.expression);
          await recordOpaqueReachableKeys(valType, ctx);
        }),
      );
    }

    if (hasUnreadTracked()) {
      await Promise.all(
        ownerAst.spreadElements.map(async (spreadElem) => {
          const [valType, ctxType] = await Promise.all([
            checker.getTypeAtLocation(spreadElem.expression),
            checker.getContextualType(spreadElem.expression),
          ]);
          if (ctxType !== undefined) {
            await alignValueToTargetType(valType, ctxType, ctx);
          }
        }),
      );
    }

    if (hasUnreadTracked()) {
      await Promise.all(
        ownerAst.typedVarDecls.map(async (decl) => {
          if (decl.initializer === undefined) {
            return;
          }
          const [targetType, valType] = await Promise.all([
            checker.getTypeAtLocation(decl),
            checker.getTypeAtLocation(decl.initializer),
          ]);
          await alignValueToTargetType(valType, targetType, ctx);
        }),
      );
    }

    if (hasUnreadTracked()) {
      await Promise.all(
        ownerAst.returnStmts.map(async (ret) => {
          if (ret.expression === undefined) {
            return;
          }
          let enclosing: Node | undefined = ret.parent;
          while (
            enclosing !== undefined &&
            !astIs.isFunctionDeclaration(enclosing) &&
            !astIs.isFunctionExpression(enclosing) &&
            !astIs.isArrowFunction(enclosing) &&
            !astIs.isMethodDeclaration(enclosing)
          ) {
            enclosing = enclosing.parent;
          }
          if (enclosing === undefined || enclosing.type === undefined) {
            return;
          }
          const [ctxType, valType] = await Promise.all([
            checker.getContextualType(ret.expression),
            checker.getTypeAtLocation(ret.expression),
          ]);
          if (ctxType !== undefined && !ctxType.isTypeParameter()) {
            await alignValueToTargetType(valType, ctxType, ctx);
          }
        }),
      );
    }

    if (hasUnreadTracked()) {
      await Promise.all(
        ownerAst.typedArrowExprs.map(async (arrow) => {
          if (astIs.isBlock(arrow.body)) {
            return;
          }
          const [arrowSig, valType] = await Promise.all([
            checker.getSignatureFromDeclaration(arrow),
            checker.getTypeAtLocation(arrow.body),
          ]);
          const targetType = await arrowSig.getReturnType();
          if (!targetType.isTypeParameter()) {
            await alignValueToTargetType(valType, targetType, ctx);
          }
        }),
      );
    }

    if (hasUnreadTracked()) {
      const unreadNameSet = unreadResponseKeys();
      await Promise.all(
        ownerAst.binaryExprs.map(async (binary) => {
          if (binary.operatorToken.kind === ast.SyntaxKind.EqualsToken) {
            const [targetType, valType] = await Promise.all([
              checker.getTypeAtLocation(binary.left),
              checker.getTypeAtLocation(binary.right),
            ]);
            if (astIs.isPropertyAccessExpression(binary.left) && targetType.id === valType.id) {
              await recordOpaqueReachableKeys(valType, ctx);
              return;
            }
            await alignValueToTargetType(valType, targetType, ctx);
            return;
          }
          if (binary.operatorToken.kind === ast.SyntaxKind.InKeyword) {
            const [leftType, rightType] = await Promise.all([
              checker.getTypeAtLocation(binary.left),
              checker.getTypeAtLocation(binary.right),
            ]);
            if (leftType.isStringLiteralType() && unreadNameSet.has(leftType.value)) {
              await markPropertyReadsOnType(ctx, rightType, leftType.value);
              return;
            }
            await recordOpaqueReachableKeys(rightType, ctx);
          }
        }),
      );
    }

    if (hasUnreadTracked()) {
      await Promise.all(
        ownerAst.arrayLiterals.map(async (arr) => {
          const ctxType = await checker.getContextualType(arr);
          if (ctxType === undefined) {
            return;
          }
          const elemTarget = await ctxType.getNumberIndexType();
          if (elemTarget === undefined || elemTarget.isTypeParameter()) {
            return;
          }
          await Promise.all(
            arr.elements.map(async (elem) => {
              const valType = await checker.getTypeAtLocation(elem);
              await alignValueToTargetType(valType, elemTarget, ctx);
            }),
          );
        }),
      );
    }

    if (hasUnreadTracked()) {
      await Promise.all(
        ownerAst.forInStmts.map(async (forIn) => {
          const valType = await checker.getTypeAtLocation(forIn.expression);
          await recordOpaqueReachableKeys(valType, ctx);
        }),
      );
    }

    if (hasUnreadTracked()) {
      await Promise.all(
        ownerAst.vlsSlotsDecls.map(async (slotsDecl) => {
          const slotsType = await checker.getTypeAtLocation(slotsDecl);
          const slotProps = await slotsType.getProperties();
          await Promise.all(
            slotProps.map(async (slotProp) => {
              const slotFnType = await checker.getNonNullableType(
                await checker.getTypeOfSymbol(slotProp),
              );
              const sigs = await slotFnType.getCallSignatures();
              await Promise.all(
                sigs.map(async (sig) => {
                  const params = await sig.getParameters();
                  const firstParam = params[0];
                  if (firstParam !== undefined) {
                    const payloadType = await checker.getTypeOfSymbol(firstParam);
                    await recordOpaqueReachableKeys(payloadType, ctx);
                  }
                }),
              );
            }),
          );
        }),
      );
    }

    const stillUnread = trackedProps.filter((prop) => !readPaths.has(prop.path));
    if (stillUnread.length > 0) {
      const hasValidReferenceInHandles = async (
        decl: PropDeclSite,
        handles: readonly Awaited<
          ReturnType<typeof languageService.getReferencedSymbolsForNode>
        >[number]['references'][number][],
        index: number,
      ): Promise<boolean> => {
        const handle = handles[index];
        if (handle === undefined) {
          return false;
        }
        const resolved = await handle.resolve(project);
        const isSelf =
          handle.path === decl.filePath &&
          resolved !== undefined &&
          resolved.pos === decl.node.name.pos &&
          resolved.end === decl.node.name.end;
        if (!isSelf && (resolved === undefined || !isInsideTypeContext(resolved, modules))) {
          return true;
        }
        return hasValidReferenceInHandles(decl, handles, index + 1);
      };

      const hasCrossFileReadInDecls = async (
        decls: readonly PropDeclSite[],
        index: number,
      ): Promise<boolean> => {
        const decl = decls[index];
        if (decl === undefined) {
          return false;
        }
        const refSyms = await languageService.getReferencedSymbolsForNode(
          decl.node.name,
          decl.node.name.end,
        );
        const candidateHandles = refSyms
          .flatMap((entry) => entry.references)
          .filter((handle) => {
            const isOwnerFile = handle.path === frag.ownerAbs;
            const isAllowedHelperFile =
              handle.path !== frag.absFile &&
              handle.path !== decl.filePath &&
              !isTestOrGeneratedPath(handle.path, runtimeDirPosix);
            return isOwnerFile || isAllowedHelperFile;
          });
        if (await hasValidReferenceInHandles(decl, candidateHandles, 0)) {
          return true;
        }
        return hasCrossFileReadInDecls(decls, index + 1);
      };

      await mapWithConcurrency(stillUnread, REF_CONCURRENCY, async (prop) => {
        if (await hasCrossFileReadInDecls(prop.decls, 0)) {
          readPaths.add(prop.path);
        }
      });
    }
  }

  const activeParents = new Set<string>();
  const preliminary = trackedProps.map((prop) => {
    const rustSite = rustSiteByPath.get(prop.path);
    const isRead = readPaths.has(prop.path);
    if (isRead) {
      activeParents.add(prop.path);
    }
    return { prop, rustSite, isRead };
  });

  const ignoreDirectives = parseIgnoreDirectives(frag.absFile);
  const fragLines = sortedRustSites.map((site) => site.line);
  const minFragLine = fragLines.length > 0 ? Math.max(1, Math.min(...fragLines) - 2) : 1;
  const maxFragLine = fragLines.length > 0 ? Math.max(...fragLines) + 2 : Number.MAX_SAFE_INTEGER;

  const diagnostics: CatalogDiagnostic[] = [];
  let suppressedCount = 0;

  for (const { prop, rustSite, isRead } of preliminary) {
    if (isRead) {
      continue;
    }
    if (
      prop.parentPath.length > 0 &&
      activeParents.has(prop.parentPath) &&
      !prop.parentHasSpreads &&
      prop.siblingFieldCount === 1 &&
      prop.isLeaf
    ) {
      continue;
    }

    const isKeyField = keyFieldByPath.get(prop.path) === true;
    const line = rustSite?.line ?? 1;
    const column = rustSite?.column ?? 1;
    const coordinate = rustSite?.coordinate ?? prop.responseKey;
    const diagCode: 'FLM1079' | 'FLM1080' = isKeyField ? 'FLM1080' : 'FLM1079';

    const matchingDirective = ignoreDirectives.find(
      (dir) => dir.targetLine === line && dir.codes.includes(diagCode),
    );
    if (matchingDirective !== undefined) {
      matchingDirective.usedCodes.add(diagCode);
      suppressedCount += 1;
      continue;
    }

    if (diagCode === 'FLM1080') {
      diagnostics.push({
        code: 'FLM1080',
        severity: 'info',
        message: `Fragment "${frag.name}" explicitly selects cache key "${prop.path}" (${coordinate}), which Flamme injects automatically and "${frag.ownerRel}" never reads.`,
        file: frag.file,
        line,
        column,
        hint: `Remove "${prop.responseKey}" from ${frag.file} (Flamme injects cache keys automatically) or suppress with "# flamme-ignore-next-line FLM1080".`,
        ...(client === undefined ? {} : { client }),
      });
    } else {
      diagnostics.push({
        code: 'FLM1079',
        severity: 'warning',
        message: `Fragment "${frag.name}" selects "${prop.path}" (${coordinate}), which is never read by "${frag.ownerRel}".`,
        file: frag.file,
        line,
        column,
        hint: `Remove "${prop.responseKey}" from ${frag.file} or suppress with "# flamme-ignore-next-line FLM1079".`,
        ...(client === undefined ? {} : { client }),
      });
    }
  }

  for (const directive of ignoreDirectives) {
    if (directive.commentLine < minFragLine || directive.commentLine > maxFragLine) {
      continue;
    }
    for (const code of directive.codes) {
      if (code === 'FLM1080' && !includeKeys) {
        continue;
      }
      if (!directive.usedCodes.has(code)) {
        diagnostics.push({
          code: 'FLM1081',
          severity: 'warning',
          message: `Unused flamme-ignore-next-line suppression for "${code}" in fragment "${frag.name}".`,
          file: frag.file,
          line: directive.commentLine,
          column: directive.column,
          hint: `Remove the unused "# flamme-ignore-next-line ${code}" comment.`,
          ...(client === undefined ? {} : { client }),
        });
      }
    }
  }

  return { diagnostics, suppressedCount };
}

/**
 * Analyzes all component-owned fragments across the opened TypeScript 7.1 projects
 * and emits `FLM1079` (unread fields), optional `FLM1080` (redundant explicit cache
 * keys), and `FLM1081` (unused `# flamme-ignore-next-line` suppressions).
 */
export async function analyzeUnreadFragmentFields(
  options: UnreadFieldsOptions,
): Promise<UnreadFieldsResult> {
  const { cwd, config, session, includeKeys, client } = options;

  if (config.fragmentOwnership === 'off') {
    return {
      diagnostics: [],
      summary: {
        enabled: true,
        skipped: true,
        skipReason: 'fragmentOwnership is set to "off" in flamme.config.ts.',
        fragmentsAnalyzed: 0,
        fragmentsSkipped: 0,
        warnings: 0,
        suppressed: 0,
      },
    };
  }

  const usageReport = await analyzeSchemaUsage(config);
  const fragments = extractFragmentsFromUsage(config.projectDir, cwd, usageReport.entries);

  if (fragments.length === 0) {
    return {
      diagnostics: [],
      summary: {
        enabled: true,
        skipped: true,
        skipReason: 'No component-owned Vue fragments found in workspace.',
        fragmentsAnalyzed: 0,
        fragmentsSkipped: 0,
        warnings: 0,
        suppressed: 0,
      },
    };
  }

  if (!session.hasVueContentMapper) {
    return {
      diagnostics: [],
      summary: {
        enabled: true,
        skipped: true,
        skipReason: 'No tsconfig in this run configures @vue/content-mapper.',
        fragmentsAnalyzed: 0,
        fragmentsSkipped: fragments.length,
        skippedFragments: fragments.map((frag) => ({
          fragment: frag.name,
          file: frag.file,
          owner: frag.ownerRel,
          reason: 'No opened tsconfig configures @vue/content-mapper.',
        })),
        warnings: 0,
        suppressed: 0,
      },
    };
  }

  const runtimeDirPosix = toPosixPath(resolve(config.runtimeDir));
  const indexedProjects = await buildProjectFileIndexes(session.projects, runtimeDirPosix, client);

  const diagnostics: CatalogDiagnostic[] = [];
  const skippedFragments: SkippedFragment[] = [];
  let fragmentsAnalyzed = 0;
  let suppressed = 0;

  const perFragment = await mapWithConcurrency(fragments, FRAGMENT_CONCURRENCY, async (frag) => {
    const matched = await findProjectForFragment(frag, indexedProjects);
    if (matched === undefined) {
      return {
        skipped: {
          fragment: frag.name,
          file: frag.file,
          owner: frag.ownerRel,
          reason: 'Fragment or owning component is not included in any opened tsconfig project.',
        } satisfies SkippedFragment,
      };
    }
    const result = await analyzeSingleFragment({
      config,
      runtimeDirPosix,
      includeKeys,
      client,
      frag,
      project: matched.entry.project,
      fragmentSf: matched.fragmentSf,
      ownerSf: matched.ownerSf,
      artifactSfs: matched.artifactSfs,
      modules: session.modules,
    });
    if (result.skippedReason !== undefined) {
      return {
        skipped: {
          fragment: frag.name,
          file: frag.file,
          owner: frag.ownerRel,
          reason: result.skippedReason,
        } satisfies SkippedFragment,
      };
    }
    return { result };
  });

  for (const outcome of perFragment) {
    if ('skipped' in outcome && outcome.skipped !== undefined) {
      skippedFragments.push(outcome.skipped);
      continue;
    }
    fragmentsAnalyzed += 1;
    if (outcome.result !== undefined) {
      diagnostics.push(...outcome.result.diagnostics);
      suppressed += outcome.result.suppressedCount;
    }
  }

  const sortedDiagnostics = diagnostics.toSorted((a, b) => {
    const fileCmp = a.file.localeCompare(b.file);
    if (fileCmp !== 0) {
      return fileCmp;
    }
    if (a.line !== b.line) {
      return a.line - b.line;
    }
    if (a.column !== b.column) {
      return a.column - b.column;
    }
    return a.code.localeCompare(b.code);
  });

  const warnings = sortedDiagnostics.filter((diag) => diag.severity === 'warning').length;

  return {
    diagnostics: sortedDiagnostics,
    summary: {
      enabled: true,
      skipped: false,
      fragmentsAnalyzed,
      fragmentsSkipped: skippedFragments.length,
      ...(skippedFragments.length === 0 ? {} : { skippedFragments }),
      warnings,
      suppressed,
    },
  };
}
