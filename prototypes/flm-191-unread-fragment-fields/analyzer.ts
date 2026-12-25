/**
 * Throwaway prototype for FLM-191: static detection of selected-but-unread fragment fields
 * in their 1:1 owning Vue components (`FLM1075` / `FLM1076`).
 *
 * Combines Flamme's Rust usage index (`FLM-178`, `analyzeSchemaUsage`) with TypeScript 7.1's
 * programmatic API (`typescript/async`) running `@vue/content-mapper` +
 * `@flamme-graphql/content-mapper` to compare three analysis variants:
 *
 * - `naive-ts7`: direct TS 7.1 `languageService.getReferencedSymbolsForNode` hits in owner.
 * - `escape-aware-ts7`: adds branch-unwrapped union property matching, indexed access matching,
 *   contextual structural forwarding / opaque escape analysis, type-only reference filtering,
 *   and GraphQL minimal-subselection suppression.
 * - `escape-aware-nonkey`: `escape-aware-ts7` plus separation of explicit cache-key / `__typename`
 *   selections that Flamme's compiler auto-injects.
 */

import { readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import {
  analyzeSchemaUsage,
  loadConfig,
  resolveFragmentOwnerFromDisk,
  type ResolvedConfig,
  type UsageEntry,
} from '../../packages/core/dist/index.js';
import {
  SyntaxKind,
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  type Node,
  type PropertyAccessExpression,
  type PropertyAssignment,
  type PropertySignatureDeclaration,
  type SourceFile,
  type SpreadAssignment,
  type TypeNode,
} from 'typescript/ast';
import {
  isArrayTypeNode,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isIndexedAccessTypeNode,
  isIntersectionTypeNode,
  isLiteralTypeNode,
  isParenthesizedExpression,
  isParenthesizedTypeNode,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertySignatureDeclaration,
  isSpreadAssignment,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isTypeOperatorNode,
  isTypeReferenceNode,
  isUnionTypeNode,
} from 'typescript/ast/is';
import {
  API,
  TypeFlags,
  type Checker,
  type LanguageService,
  type Project,
  type Symbol as TsSymbol,
  type Type as TsType,
} from 'typescript/async';

/** Analysis strategy selector for comparing prototype variants. */
export type AnalysisVariant = 'naive-ts7' | 'escape-aware-ts7' | 'escape-aware-nonkey';

/** Reason a field with zero direct symbol references in its owner was suppressed. */
export type SuppressionReason =
  | 'direct-read'
  | 'subfolder-helper-read'
  | 'union-branch-read'
  | 'indexed-read'
  | 'structural-forwarding'
  | 'opaque-escape'
  | 'minimal-subselection'
  | 'unread-ancestor'
  | 'explicit-cache-key';

/** One analyzed field selection inside a component-owned fragment. */
export interface AnalyzedField {
  readonly fragment: string;
  readonly fragmentFile: string;
  readonly ownerFile: string;
  readonly path: string;
  readonly responseKey: string;
  readonly parentPath: string;
  readonly parentType: string | undefined;
  readonly schemaField: string | undefined;
  readonly coordinate: string | undefined;
  readonly line: number | undefined;
  readonly column: number | undefined;
  readonly isLeaf: boolean;
  readonly isCacheKey: boolean;
  readonly isTypename: boolean;
  readonly directOwnerRefCount: number;
  readonly subfolderHelperRefCount: number;
  readonly externalRefFiles: readonly string[];
  readonly resolution: SuppressionReason | 'unread';
  readonly evidence: string;
}

/** Per-app analysis summary returned by {@link analyzeProjectFragments}. */
export interface ProjectAnalysisReport {
  readonly appDir: string;
  readonly variant: AnalysisVariant;
  readonly durationMs: number;
  readonly rustUsageMs: number;
  readonly tsAnalysisMs: number;
  readonly fragmentCount: number;
  readonly totalFields: number;
  readonly leafFields: number;
  readonly reported: readonly AnalyzedField[];
  readonly suppressed: readonly AnalyzedField[];
  readonly allFields: readonly AnalyzedField[];
}

interface DataPropRecord {
  readonly declKey: string;
  readonly path: string;
  readonly responseKey: string;
  readonly parentPath: string;
  readonly node: PropertySignatureDeclaration;
  readonly isLeaf: boolean;
  readonly siblingFieldCount: number;
  readonly parentHasSpreads: boolean;
}

interface FragmentRecord {
  readonly name: string;
  readonly file: string;
  readonly absFile: string;
  readonly ownerAbs: string;
  readonly ownerRel: string;
  readonly isSingleComponentFolder: boolean;
  readonly rustSites: readonly RustFieldSite[];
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

const FLAMME_BRAND_PROPERTIES = new Set([' $fragments', ' $loadingFrame']);

const NON_ESCAPING_CALLEES = new Set([
  'isPending',
  'isComplete',
  'isLoading',
  'isDeferred',
  'fragmentProp',
  'createFragmentRef',
  'useFragment',
  'useDeferred',
  'watch',
  'watchEffect',
  'watchPostEffect',
  'computed',
  'ref',
  'shallowRef',
  'readonly',
  'toRef',
  'toRefs',
  'unref',
  'Boolean',
]);

const MAX_TYPE_WALK_DEPTH = 6;
const OPAQUE_BUILTIN_OBJECTS = new Set(['JSON', 'Object']);
const OPAQUE_OBJECT_METHODS = new Set([
  'keys',
  'values',
  'entries',
  'assign',
  'getOwnPropertyNames',
]);

function isAliasedSpreadPropertyType(typeNode: TypeNode | undefined): boolean {
  if (typeNode === undefined) {
    return false;
  }
  if (isUnionTypeNode(typeNode)) {
    const nonNullish = typeNode.types.filter(
      (part) =>
        part.kind !== SyntaxKind.UndefinedKeyword &&
        part.kind !== SyntaxKind.NullKeyword &&
        part.kind !== SyntaxKind.LiteralType,
    );
    return nonNullish.length === 1 && isAliasedSpreadPropertyType(nonNullish[0]);
  }
  if (isParenthesizedTypeNode(typeNode)) {
    return isAliasedSpreadPropertyType(typeNode.type);
  }
  if (!isTypeLiteralNode(typeNode)) {
    return false;
  }
  let sawFragmentsBrand = false;
  for (const member of typeNode.members) {
    if (!isPropertySignatureDeclaration(member)) {
      return false;
    }
    if (isStringLiteral(member.name) && member.name.text === ' $fragments') {
      sawFragmentsBrand = true;
      continue;
    }
    return false;
  }
  return sawFragmentsBrand;
}

function hasFragmentsSpreadMember(members: readonly Node[]): boolean {
  for (const member of members) {
    if (
      isPropertySignatureDeclaration(member) &&
      isStringLiteral(member.name) &&
      member.name.text === ' $fragments'
    ) {
      return true;
    }
  }
  return false;
}

function makeDeclKey(filePath: string, pos: number, end: number): string {
  return `${filePath}:${String(pos)}:${String(end)}`;
}

function collectDataProps(
  typeNode: TypeNode | undefined,
  filePath: string,
  parentPath: string,
  out: DataPropRecord[],
): boolean {
  if (typeNode === undefined) {
    return false;
  }
  if (isTypeLiteralNode(typeNode)) {
    const parentHasSpreads = hasFragmentsSpreadMember(typeNode.members);
    const fieldMembers: PropertySignatureDeclaration[] = [];
    for (const member of typeNode.members) {
      if (
        isPropertySignatureDeclaration(member) &&
        isIdentifier(member.name) &&
        !isAliasedSpreadPropertyType(member.type)
      ) {
        fieldMembers.push(member);
      }
    }
    const siblingFieldCount = fieldMembers.length;
    let addedAny = false;
    for (const member of fieldMembers) {
      const responseKey = isIdentifier(member.name) ? member.name.text : '';
      const path = parentPath.length > 0 ? `${parentPath}.${responseKey}` : responseKey;
      const insertIndex = out.length;
      const placeholder: DataPropRecord = {
        declKey: makeDeclKey(filePath, member.name.pos, member.name.end),
        path,
        responseKey,
        parentPath,
        node: member,
        isLeaf: true,
        siblingFieldCount,
        parentHasSpreads,
      };
      out.push(placeholder);
      const hasChildren = collectDataProps(member.type, filePath, path, out);
      if (hasChildren) {
        out[insertIndex] = { ...placeholder, isLeaf: false };
      }
      addedAny = true;
    }
    return addedAny;
  }
  if (isUnionTypeNode(typeNode) || isIntersectionTypeNode(typeNode)) {
    let addedAny = false;
    for (const sub of typeNode.types) {
      if (collectDataProps(sub, filePath, parentPath, out)) {
        addedAny = true;
      }
    }
    return addedAny;
  }
  if (isArrayTypeNode(typeNode)) {
    return collectDataProps(typeNode.elementType, filePath, parentPath, out);
  }
  if (isParenthesizedTypeNode(typeNode) || isTypeOperatorNode(typeNode)) {
    return collectDataProps(typeNode.type, filePath, parentPath, out);
  }
  if (isTypeReferenceNode(typeNode) && typeNode.typeArguments !== undefined) {
    let addedAny = false;
    for (const arg of typeNode.typeArguments) {
      if (collectDataProps(arg, filePath, parentPath, out)) {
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

function isSingleComponentDir(vueFilePath: string): boolean {
  try {
    const dir = dirname(vueFilePath);
    const vueFiles = readdirSync(dir).filter((entry) => entry.endsWith('.vue'));
    return vueFiles.length === 1;
  } catch {
    return false;
  }
}

function isTestFilePath(relPath: string): boolean {
  return (
    relPath.startsWith('test/') ||
    relPath.includes('/test/') ||
    relPath.includes('/__tests__/') ||
    /\.(?:test|spec|test-d)\.[cm]?[jt]sx?$/u.test(relPath)
  );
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

function collectBranches(expr: Expression, out: Expression[]): void {
  if (isParenthesizedExpression(expr)) {
    collectBranches(expr.expression, out);
    return;
  }
  if (isBinaryExpression(expr)) {
    const opKind = expr.operatorToken.kind;
    if (
      opKind === SyntaxKind.QuestionQuestionToken ||
      opKind === SyntaxKind.BarBarToken ||
      opKind === SyntaxKind.AmpersandAmpersandToken
    ) {
      collectBranches(expr.left, out);
      collectBranches(expr.right, out);
      return;
    }
  }
  if (isConditionalExpression(expr)) {
    collectBranches(expr.whenTrue, out);
    collectBranches(expr.whenFalse, out);
    return;
  }
  out.push(expr);
}

async function resolveDeclKeysOfSymbol(
  symbol: TsSymbol,
  project: Project,
): Promise<readonly string[]> {
  const resolved = await Promise.all(
    symbol.declarations.map(async (handle) => ({
      path: handle.path,
      node: await handle.resolve(project),
    })),
  );
  const keys: string[] = [];
  for (const { path, node } of resolved) {
    if (node !== undefined && isPropertySignatureDeclaration(node)) {
      keys.push(makeDeclKey(path, node.name.pos, node.name.end));
    }
  }
  return keys;
}

async function isExternalLibType(type: TsType): Promise<boolean> {
  const sym = await type.getSymbol();
  if (sym === undefined) {
    return false;
  }
  const firstDecl = sym.declarations[0];
  return firstDecl !== undefined && firstDecl.path.includes('/node_modules/');
}

async function collectReachableTrackedDeclKeys(
  type: TsType,
  checker: Checker,
  project: Project,
  trackedDeclKeys: ReadonlySet<string>,
  out: Set<string>,
  visited: Set<number>,
  depth = 0,
): Promise<void> {
  if (depth > MAX_TYPE_WALK_DEPTH || visited.has(type.id)) {
    return;
  }
  visited.add(type.id);
  if (type.isUnionType() || type.isIntersectionType()) {
    const members = await type.getTypes();
    await Promise.all(
      members.map((member) =>
        collectReachableTrackedDeclKeys(
          member,
          checker,
          project,
          trackedDeclKeys,
          out,
          visited,
          depth,
        ),
      ),
    );
    return;
  }
  if (await checker.isArrayLikeType(type)) {
    const elemType = await type.getNumberIndexType();
    if (elemType !== undefined) {
      await collectReachableTrackedDeclKeys(
        elemType,
        checker,
        project,
        trackedDeclKeys,
        out,
        visited,
        depth + 1,
      );
    }
    return;
  }
  if (!type.isObjectType() || (await isExternalLibType(type))) {
    return;
  }
  if ((await type.getCallSignatures()).length > 0) {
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
        resolveDeclKeysOfSymbol(prop, project),
        checker.getTypeOfSymbol(prop),
      ]);
      for (const key of declKeys) {
        if (trackedDeclKeys.has(key)) {
          out.add(key);
        }
      }
      await collectReachableTrackedDeclKeys(
        propType,
        checker,
        project,
        trackedDeclKeys,
        out,
        visited,
        depth + 1,
      );
    }),
  );
}

async function isOpaqueTargetType(type: TsType): Promise<boolean> {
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

async function isPureMaskedKeyType(type: TsType): Promise<boolean> {
  if (type.isUnionType()) {
    const members = await type.getTypes();
    const nonNullish = members.filter(
      (member) => (member.flags & (TypeFlags.Null | TypeFlags.Undefined)) === 0,
    );
    if (nonNullish.length === 0) {
      return false;
    }
    const checks = await Promise.all(nonNullish.map((member) => isPureMaskedKeyType(member)));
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
  checker: Checker,
  project: Project,
  trackedDeclKeys: ReadonlySet<string>,
  structuralMatches: Map<string, string>,
  opaqueMatches: Map<string, string>,
  label: string,
  visited: Set<string>,
  depth = 0,
): Promise<void> {
  if (depth > MAX_TYPE_WALK_DEPTH || valType.id === targetType.id) {
    return;
  }
  const visitKey = `${String(valType.id)}->${String(targetType.id)}`;
  if (visited.has(visitKey)) {
    return;
  }
  visited.add(visitKey);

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
  if (await isPureMaskedKeyType(targetType)) {
    return;
  }
  if (targetType.isTypeParameter()) {
    const constraint = await targetType.getConstraint();
    if (constraint !== undefined) {
      await alignValueToTargetType(
        valType,
        constraint,
        checker,
        project,
        trackedDeclKeys,
        structuralMatches,
        opaqueMatches,
        label,
        visited,
        depth,
      );
    }
    return;
  }
  if (await isOpaqueTargetType(targetType)) {
    const reachable = new Set<string>();
    await collectReachableTrackedDeclKeys(
      valType,
      checker,
      project,
      trackedDeclKeys,
      reachable,
      new Set(),
    );
    for (const key of reachable) {
      if (!opaqueMatches.has(key)) {
        opaqueMatches.set(key, label);
      }
    }
    return;
  }
  if (valType.isUnionType() || valType.isIntersectionType()) {
    const members = await valType.getTypes();
    await Promise.all(
      members.map((member) =>
        alignValueToTargetType(
          member,
          targetType,
          checker,
          project,
          trackedDeclKeys,
          structuralMatches,
          opaqueMatches,
          label,
          visited,
          depth,
        ),
      ),
    );
    return;
  }
  if (targetType.isUnionType() || targetType.isIntersectionType()) {
    const members = await targetType.getTypes();
    await Promise.all(
      members.map((member) =>
        alignValueToTargetType(
          valType,
          member,
          checker,
          project,
          trackedDeclKeys,
          structuralMatches,
          opaqueMatches,
          label,
          visited,
          depth,
        ),
      ),
    );
    return;
  }
  if ((await checker.isArrayLikeType(valType)) && (await checker.isArrayLikeType(targetType))) {
    const [valElem, targetElem] = await Promise.all([
      valType.getNumberIndexType(),
      targetType.getNumberIndexType(),
    ]);
    if (valElem !== undefined && targetElem !== undefined) {
      await alignValueToTargetType(
        valElem,
        targetElem,
        checker,
        project,
        trackedDeclKeys,
        structuralMatches,
        opaqueMatches,
        label,
        visited,
        depth + 1,
      );
    }
    return;
  }
  if (!valType.isObjectType() || !targetType.isObjectType()) {
    return;
  }
  const [valExt, targetExt, valCalls, targetCalls] = await Promise.all([
    isExternalLibType(valType),
    isExternalLibType(targetType),
    valType.getCallSignatures(),
    targetType.getCallSignatures(),
  ]);
  if (valExt || targetExt || valCalls.length > 0 || targetCalls.length > 0) {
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
      const valProp = await checker.getPropertyOfType(valType, targetProp.name);
      if (valProp === undefined) {
        return;
      }
      const [valDeclKeys, targetDeclKeys, valPropType, targetPropType] = await Promise.all([
        resolveDeclKeysOfSymbol(valProp, project),
        resolveDeclKeysOfSymbol(targetProp, project),
        checker.getTypeOfSymbol(valProp),
        checker.getTypeOfSymbol(targetProp),
      ]);
      const isSameFragmentProp = targetDeclKeys.some((key) => trackedDeclKeys.has(key));
      if (!isSameFragmentProp) {
        for (const key of valDeclKeys) {
          if (trackedDeclKeys.has(key) && !structuralMatches.has(key)) {
            structuralMatches.set(key, `${label}.${targetProp.name}`);
          }
        }
      }
      await alignValueToTargetType(
        valPropType,
        targetPropType,
        checker,
        project,
        trackedDeclKeys,
        structuralMatches,
        opaqueMatches,
        `${label}.${targetProp.name}`,
        visited,
        depth + 1,
      );
    }),
  );
}

function describeCallee(call: CallExpression): {
  readonly name: string;
  readonly isNonEscaping: boolean;
  readonly isOpaqueBuiltin: boolean;
} {
  const expr = call.expression;
  if (isIdentifier(expr)) {
    const name = expr.text;
    return {
      name,
      isNonEscaping: name.startsWith('__VLS_') || NON_ESCAPING_CALLEES.has(name),
      isOpaqueBuiltin: name === 'structuredClone',
    };
  }
  if (isPropertyAccessExpression(expr)) {
    const propName = expr.name.text;
    const objName = isIdentifier(expr.expression) ? expr.expression.text : '';
    const qualified = objName.length > 0 ? `${objName}.${propName}` : propName;
    const isOpaqueBuiltin =
      (objName === 'JSON' && propName === 'stringify') ||
      (OPAQUE_BUILTIN_OBJECTS.has(objName) && OPAQUE_OBJECT_METHODS.has(propName));
    const isNonEscaping =
      objName.startsWith('__VLS_') ||
      propName.startsWith('__VLS_') ||
      objName === 'console' ||
      NON_ESCAPING_CALLEES.has(propName) ||
      propName === 'has';
    return { name: qualified, isNonEscaping, isOpaqueBuiltin };
  }
  return { name: '<call>', isNonEscaping: false, isOpaqueBuiltin: false };
}

function collectOwnerAstNodes(ownerSf: SourceFile): {
  readonly propertyAccesses: readonly PropertyAccessExpression[];
  readonly elementAccesses: readonly ElementAccessExpression[];
  readonly propertyAssignments: readonly PropertyAssignment[];
  readonly calls: readonly CallExpression[];
  readonly spreads: readonly SpreadAssignment[];
} {
  const propertyAccesses: PropertyAccessExpression[] = [];
  const elementAccesses: ElementAccessExpression[] = [];
  const propertyAssignments: PropertyAssignment[] = [];
  const calls: CallExpression[] = [];
  const spreads: SpreadAssignment[] = [];

  function walk(node: Node): void {
    if (isPropertyAccessExpression(node)) {
      propertyAccesses.push(node);
    } else if (isElementAccessExpression(node)) {
      elementAccesses.push(node);
    } else if (isPropertyAssignment(node)) {
      propertyAssignments.push(node);
    } else if (isCallExpression(node)) {
      calls.push(node);
    } else if (isSpreadAssignment(node)) {
      spreads.push(node);
    }
    node.forEachChild((child) => {
      walk(child);
      return undefined;
    });
  }
  walk(ownerSf);
  return { propertyAccesses, elementAccesses, propertyAssignments, calls, spreads };
}

function isInsideTypeContext(node: Node): boolean {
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
  prop: DataPropRecord,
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
  const fallbackIdx = sites.findIndex(
    (site, i) => !consumedIndices.has(i) && site.responseKey === prop.responseKey,
  );
  if (fallbackIdx >= 0) {
    consumedIndices.add(fallbackIdx);
    return sites[fallbackIdx];
  }
  return undefined;
}

function inferRootTypeName(fragmentSf: SourceFile, fragmentName: string): string | undefined {
  const ownerAlias = `__FlammeOwner_${fragmentName}`;
  for (const stmt of fragmentSf.statements) {
    if (
      isTypeAliasDeclaration(stmt) &&
      stmt.name.text === ownerAlias &&
      isIndexedAccessTypeNode(stmt.type) &&
      isLiteralTypeNode(stmt.type.indexType) &&
      isStringLiteral(stmt.type.indexType.literal)
    ) {
      return stmt.type.indexType.literal.text;
    }
  }
  const match = new RegExp(
    `"[^"]*:${fragmentName}":\\s*\\{\\s*readonly\\s+owner:\\s*"([^"]+)"`,
    'u',
  ).exec(fragmentSf.text);
  return match?.[1];
}

function extractFragmentsFromUsage(
  appDir: string,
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
      readonly isSingleComponentFolder: boolean;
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
        const absFile = resolve(appDir, site.file);
        const ownerAbs = site.file.endsWith('.vue')
          ? absFile
          : resolveFragmentOwnerFromDisk(absFile);
        if (ownerAbs === undefined) {
          continue;
        }
        record = {
          name: site.document,
          file: site.file,
          absFile,
          ownerAbs,
          ownerRel: relative(appDir, ownerAbs),
          isSingleComponentFolder: isSingleComponentDir(ownerAbs),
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

async function analyzeSingleFragment(options: {
  readonly appDir: string;
  readonly config: ResolvedConfig;
  readonly variant: AnalysisVariant;
  readonly frag: FragmentRecord;
  readonly project: Project;
  readonly checker: Checker;
  readonly languageService: LanguageService;
}): Promise<readonly AnalyzedField[]> {
  const { appDir, config, variant, frag, project, checker, languageService } = options;
  const [fragmentSf, ownerSf] = await Promise.all([
    project.program.getSourceFile(frag.absFile),
    project.program.getSourceFile(frag.ownerAbs),
  ]);
  if (fragmentSf === undefined || ownerSf === undefined) {
    return [];
  }

  const dataTypeName = `${frag.name}$data`;
  const props: DataPropRecord[] = [];
  for (const stmt of fragmentSf.statements) {
    if (isTypeAliasDeclaration(stmt) && stmt.name.text === dataTypeName) {
      collectDataProps(stmt.type, frag.absFile, '', props);
    }
  }
  if (props.length === 0) {
    return [];
  }

  const parentTypeByPath = new Map<string, string>();
  const rootType = inferRootTypeName(fragmentSf, frag.name);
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

  const ownerDir = dirname(frag.ownerAbs);
  const directOwnerCounts = new Map<string, number>();
  const subfolderHelperCounts = new Map<string, number>();
  const externalFilesByPath = new Map<string, readonly string[]>();
  const unreadProps: DataPropRecord[] = [];

  const refResults = await Promise.all(
    props.map(async (prop) => {
      const refSyms = await languageService.getReferencedSymbolsForNode(
        prop.node.name,
        prop.node.name.end,
      );
      const handles = refSyms.flatMap((entry) => entry.references);
      const resolvedNodes = await Promise.all(
        handles.map(async (handle) => ({
          handle,
          resolved: await handle.resolve(project),
        })),
      );
      return { prop, resolvedNodes };
    }),
  );

  for (const { prop, resolvedNodes } of refResults) {
    let ownerHits = 0;
    let helperHits = 0;
    const externalFiles = new Set<string>();

    for (const { handle, resolved } of resolvedNodes) {
      const isSelf =
        handle.path === frag.absFile &&
        resolved !== undefined &&
        resolved.pos === prop.node.name.pos &&
        resolved.end === prop.node.name.end;
      if (isSelf) {
        continue;
      }
      if (variant !== 'naive-ts7' && resolved !== undefined && isInsideTypeContext(resolved)) {
        continue;
      }
      const relPath = relative(appDir, handle.path);
      if (relPath.startsWith('.flamme/') || isTestFilePath(relPath)) {
        continue;
      }
      if (handle.path === frag.ownerAbs) {
        ownerHits += 1;
      } else if (
        frag.isSingleComponentFolder &&
        dirname(handle.path) === ownerDir &&
        !handle.path.endsWith('.gql') &&
        !handle.path.endsWith('.graphql')
      ) {
        helperHits += 1;
        externalFiles.add(relPath);
      } else if (handle.path !== frag.absFile) {
        externalFiles.add(relPath);
      }
    }

    directOwnerCounts.set(prop.path, ownerHits);
    subfolderHelperCounts.set(prop.path, helperHits);
    externalFilesByPath.set(prop.path, [...externalFiles].toSorted());

    if (ownerHits === 0 && (variant === 'naive-ts7' || helperHits === 0)) {
      unreadProps.push(prop);
    }
  }

  const unionBranchHits = new Map<string, string>();
  const indexedHits = new Map<string, string>();
  const structuralHits = new Map<string, string>();
  const opaqueHits = new Map<string, string>();

  if (variant !== 'naive-ts7' && unreadProps.length > 0) {
    const trackedDeclKeys = new Set(props.map((prop) => prop.declKey));
    const unreadNameSet = new Set(unreadProps.map((prop) => prop.responseKey));
    const ownerAst = collectOwnerAstNodes(ownerSf);

    const matchingAccesses = ownerAst.propertyAccesses.filter((access) =>
      unreadNameSet.has(access.name.text),
    );
    await Promise.all(
      matchingAccesses.map(async (access) => {
        const propName = access.name.text;
        const branches: Expression[] = [];
        collectBranches(access.expression, branches);
        await Promise.all(
          branches.map(async (branch) => {
            const branchType = await checker.getTypeAtLocation(branch);
            const nonNull = await checker.getNonNullableType(branchType);
            const memberTypes = nonNull.isUnionType() ? await nonNull.getTypes() : [nonNull];
            await Promise.all(
              memberTypes.map(async (member) => {
                const propSym = await checker.getPropertyOfType(member, propName);
                if (propSym === undefined) {
                  return;
                }
                const declKeys = await resolveDeclKeysOfSymbol(propSym, project);
                for (const key of declKeys) {
                  if (trackedDeclKeys.has(key) && !unionBranchHits.has(key)) {
                    unionBranchHits.set(key, `branch access .${propName}`);
                  }
                }
              }),
            );
          }),
        );
      }),
    );

    const nonNumericElementAccesses = ownerAst.elementAccesses.filter(
      (elemAccess) => elemAccess.argumentExpression.kind !== SyntaxKind.NumericLiteral,
    );
    await Promise.all(
      nonNumericElementAccesses.map(async (elemAccess) => {
        const [argType, recvType] = await Promise.all([
          checker.getTypeAtLocation(elemAccess.argumentExpression),
          checker.getTypeAtLocation(elemAccess.expression),
        ]);
        const nonNullRecv = await checker.getNonNullableType(recvType);
        const argMembers = argType.isUnionType() ? await argType.getTypes() : [argType];
        const literalKeys: string[] = [];
        let isWideStringKey = false;
        for (const member of argMembers) {
          if (member.isStringLiteralType()) {
            literalKeys.push(member.value);
          } else if (
            (member.flags & (TypeFlags.String | TypeFlags.Any | TypeFlags.Unknown)) !==
            0
          ) {
            isWideStringKey = true;
          }
        }
        if (isWideStringKey) {
          const reachable = new Set<string>();
          await collectReachableTrackedDeclKeys(
            nonNullRecv,
            checker,
            project,
            trackedDeclKeys,
            reachable,
            new Set(),
          );
          for (const key of reachable) {
            if (!opaqueHits.has(key)) {
              opaqueHits.set(key, 'dynamic index [string]');
            }
          }
          return;
        }
        const relevantKeys = literalKeys.filter((keyName) => unreadNameSet.has(keyName));
        if (relevantKeys.length === 0) {
          return;
        }
        const recvMembers = nonNullRecv.isUnionType()
          ? await nonNullRecv.getTypes()
          : [nonNullRecv];
        await Promise.all(
          relevantKeys.flatMap((keyName) =>
            recvMembers.map(async (recvMember) => {
              const propSym = await checker.getPropertyOfType(recvMember, keyName);
              if (propSym === undefined) {
                return;
              }
              const declKeys = await resolveDeclKeysOfSymbol(propSym, project);
              for (const key of declKeys) {
                if (trackedDeclKeys.has(key) && !indexedHits.has(key)) {
                  indexedHits.set(key, `indexed access [${JSON.stringify(keyName)}]`);
                }
              }
            }),
          ),
        );
      }),
    );

    const alignVisited = new Set<string>();
    await Promise.all(
      ownerAst.propertyAssignments.map(async (assignment) => {
        const ctxType = await checker.getContextualType(assignment.initializer);
        if (ctxType === undefined) {
          return;
        }
        const valType = await checker.getTypeAtLocation(assignment.initializer);
        const propLabel = isIdentifier(assignment.name) ? assignment.name.text : '<prop>';
        await alignValueToTargetType(
          valType,
          ctxType,
          checker,
          project,
          trackedDeclKeys,
          structuralHits,
          opaqueHits,
          `prop:${propLabel}`,
          alignVisited,
        );
      }),
    );

    await Promise.all(
      ownerAst.calls.map(async (call) => {
        const callee = describeCallee(call);
        if (callee.isNonEscaping) {
          return;
        }
        await Promise.all(
          call.arguments.map(async (arg) => {
            const valType = await checker.getTypeAtLocation(arg);
            if (callee.isOpaqueBuiltin) {
              const reachable = new Set<string>();
              await collectReachableTrackedDeclKeys(
                valType,
                checker,
                project,
                trackedDeclKeys,
                reachable,
                new Set(),
              );
              for (const key of reachable) {
                if (!opaqueHits.has(key)) {
                  opaqueHits.set(key, `call:${callee.name}`);
                }
              }
              return;
            }
            const ctxType = await checker.getContextualType(arg);
            if (ctxType === undefined) {
              return;
            }
            await alignValueToTargetType(
              valType,
              ctxType,
              checker,
              project,
              trackedDeclKeys,
              structuralHits,
              opaqueHits,
              `call:${callee.name}`,
              alignVisited,
            );
          }),
        );
      }),
    );

    await Promise.all(
      ownerAst.spreads.map(async (spread) => {
        const valType = await checker.getTypeAtLocation(spread.expression);
        const reachable = new Set<string>();
        await collectReachableTrackedDeclKeys(
          valType,
          checker,
          project,
          trackedDeclKeys,
          reachable,
          new Set(),
        );
        for (const key of reachable) {
          if (!opaqueHits.has(key)) {
            opaqueHits.set(key, 'spread:{...x}');
          }
        }
      }),
    );
  }

  const activeParents = new Set<string>();
  const preliminary: {
    readonly prop: DataPropRecord;
    readonly rustSite: RustFieldSite | undefined;
    readonly resolution: SuppressionReason | 'unread';
    readonly evidence: string;
  }[] = [];

  for (const prop of props) {
    const rustSite = rustSiteByPath.get(prop.path);
    const ownerHits = directOwnerCounts.get(prop.path) ?? 0;
    const helperHits = subfolderHelperCounts.get(prop.path) ?? 0;
    let resolution: SuppressionReason | 'unread' = 'unread';
    let evidence = 'no references in owning component';

    if (ownerHits > 0) {
      resolution = 'direct-read';
      evidence = `${String(ownerHits)} reference(s) in ${frag.ownerRel}`;
    } else if (variant !== 'naive-ts7' && helperHits > 0) {
      resolution = 'subfolder-helper-read';
      evidence = `${String(helperHits)} reference(s) in subfolder helper`;
    } else if (variant !== 'naive-ts7' && unionBranchHits.has(prop.declKey)) {
      resolution = 'union-branch-read';
      evidence = unionBranchHits.get(prop.declKey) ?? 'union branch access';
    } else if (variant !== 'naive-ts7' && indexedHits.has(prop.declKey)) {
      resolution = 'indexed-read';
      evidence = indexedHits.get(prop.declKey) ?? 'indexed access';
    } else if (variant !== 'naive-ts7' && structuralHits.has(prop.declKey)) {
      resolution = 'structural-forwarding';
      evidence = structuralHits.get(prop.declKey) ?? 'structural forwarding';
    } else if (variant !== 'naive-ts7' && opaqueHits.has(prop.declKey)) {
      resolution = 'opaque-escape';
      evidence = opaqueHits.get(prop.declKey) ?? 'opaque escape';
    }

    if (resolution !== 'unread') {
      activeParents.add(prop.path);
    }
    preliminary.push({ prop, rustSite, resolution, evidence });
  }

  const unreadObjectPaths = new Set(
    preliminary
      .filter((entry) => entry.resolution === 'unread' && !entry.prop.isLeaf)
      .map((entry) => entry.prop.path),
  );

  return preliminary.map(({ prop, rustSite, resolution, evidence }) => {
    const isTypename = prop.responseKey === '__typename' || rustSite?.schemaField === '__typename';
    const isCacheKey = isCacheKeyOnType(config, rustSite?.parentType, rustSite?.schemaField);
    let finalResolution = resolution;
    let finalEvidence = evidence;

    if (
      finalResolution === 'unread' &&
      variant !== 'naive-ts7' &&
      prop.parentPath.length > 0 &&
      unreadObjectPaths.has(prop.parentPath)
    ) {
      finalResolution = 'unread-ancestor';
      finalEvidence = `parent selection "${prop.parentPath}" is already unread`;
    } else if (
      finalResolution === 'unread' &&
      variant !== 'naive-ts7' &&
      prop.parentPath.length > 0 &&
      activeParents.has(prop.parentPath) &&
      !prop.parentHasSpreads &&
      prop.siblingFieldCount === 1 &&
      prop.isLeaf
    ) {
      finalResolution = 'minimal-subselection';
      finalEvidence = `sole GraphQL sub-selection under active parent "${prop.parentPath}"`;
    } else if (
      finalResolution === 'unread' &&
      variant === 'escape-aware-nonkey' &&
      (isCacheKey || isTypename)
    ) {
      finalResolution = 'explicit-cache-key';
      finalEvidence = isTypename
        ? 'explicit __typename selection'
        : `explicit cache key on ${rustSite?.parentType ?? 'type'} (compiler auto-injects)`;
    }

    return {
      fragment: frag.name,
      fragmentFile: frag.file,
      ownerFile: frag.ownerRel,
      path: prop.path,
      responseKey: prop.responseKey,
      parentPath: prop.parentPath,
      parentType: rustSite?.parentType,
      schemaField: rustSite?.schemaField,
      coordinate: rustSite?.coordinate,
      line: rustSite?.line,
      column: rustSite?.column,
      isLeaf: prop.isLeaf,
      isCacheKey,
      isTypename,
      directOwnerRefCount: directOwnerCounts.get(prop.path) ?? 0,
      subfolderHelperRefCount: subfolderHelperCounts.get(prop.path) ?? 0,
      externalRefFiles: externalFilesByPath.get(prop.path) ?? [],
      resolution: finalResolution,
      evidence: finalEvidence,
    };
  });
}

/**
 * Runs one analysis variant over all component-owned fragments in `appDir`,
 * returning every field classification plus wall-clock timings.
 */
export async function analyzeProjectFragments(
  appDir: string,
  variant: AnalysisVariant,
): Promise<ProjectAnalysisReport> {
  const startedAt = performance.now();
  const absAppDir = resolve(appDir);

  const rustStart = performance.now();
  const config = await loadConfig(absAppDir);
  const usageReport = await analyzeSchemaUsage(config);
  const fragments = extractFragmentsFromUsage(absAppDir, usageReport.entries);
  const rustUsageMs = performance.now() - rustStart;

  const openFiles = [...new Set(fragments.map((frag) => frag.ownerAbs))];
  const firstOpenFile = openFiles[0];
  if (fragments.length === 0 || firstOpenFile === undefined) {
    return {
      appDir: absAppDir,
      variant,
      durationMs: performance.now() - startedAt,
      rustUsageMs,
      tsAnalysisMs: 0,
      fragmentCount: 0,
      totalFields: 0,
      leafFields: 0,
      reported: [],
      suppressed: [],
      allFields: [],
    };
  }

  const tsStart = performance.now();
  const api = new API({ cwd: absAppDir, runExternalCode: true });
  const allFields: AnalyzedField[] = [];
  try {
    const snapshot = await api.createSnapshot({ openFiles });
    const project = await snapshot.getDefaultProjectForFile(firstOpenFile);
    if (project === undefined) {
      throw new Error(`No TypeScript project found for ${firstOpenFile}`);
    }
    const { checker, languageService } = project;
    const perFragment = await Promise.all(
      fragments.map((frag) =>
        analyzeSingleFragment({
          appDir: absAppDir,
          config,
          variant,
          frag,
          project,
          checker,
          languageService,
        }),
      ),
    );
    for (const fields of perFragment) {
      allFields.push(...fields);
    }
  } finally {
    await api.close();
  }
  const tsAnalysisMs = performance.now() - tsStart;

  const reported = allFields.filter((field) => field.resolution === 'unread');
  const suppressed = allFields.filter(
    (field) => field.resolution !== 'unread' && field.resolution !== 'direct-read',
  );

  return {
    appDir: absAppDir,
    variant,
    durationMs: performance.now() - startedAt,
    rustUsageMs,
    tsAnalysisMs,
    fragmentCount: fragments.length,
    totalFields: allFields.length,
    leafFields: allFields.filter((field) => field.isLeaf).length,
    reported,
    suppressed,
    allFields,
  };
}
