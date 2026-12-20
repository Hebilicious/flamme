#!/usr/bin/env node
/**
 * Verifies `apps/docs/content/errors/FLM*.md` against the diagnostic and runtime error message
 * templates emitted in `crates/flamme-core/src/**` and `packages/ * /src/**`.
 *
 * Deterministic, zero network calls, zero build artifacts required. Extracts every emitted
 * `FLMxxxx` code, its severity/channel, and its message templates from the Rust compiler and
 * TypeScript packages (including runtime `FlammeRuntimeError` throw sites and dev warnings), then
 * verifies them against the committed error catalog pages.
 *
 * Usage:  node --experimental-strip-types apps/docs/scripts/errors-sync.ts [--check | --list] [--root <dir>]
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const here = dirname(fileURLToPath(import.meta.url));
const computedRepoRoot = resolve(here, '../../..');

/** Placeholder marker used when normalizing source format strings and documented templates. */
const SLOT = '\u0000';

/** `apps/docs/content/errors`, the catalog directory this script checks. */
export const errorsDir = resolve(computedRepoRoot, 'apps/docs/content/errors');

/** Result of comparing `apps/docs/content/errors/FLM*.md` against compiler and runtime sources. */
export interface ErrorsSyncResult {
  readonly current: boolean;
  readonly checkedCodes: number;
  readonly extractedCodes: number;
  readonly issues: readonly string[];
}

/** Options accepted by `checkErrorsSync`. */
export interface ErrorsSyncOptions {
  readonly repoRoot?: string;
}

interface ExtractedRecord {
  readonly code: string;
  readonly channel: string;
  readonly templates: readonly string[];
  readonly source: string;
}

interface ParsedErrorDoc {
  readonly code: string;
  readonly title: string;
  readonly group: string;
  readonly channel: string;
  readonly label: string;
  readonly templates: readonly string[];
  readonly body: string;
  readonly file: string;
}

function walkFiles(dir: string, extension: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, extension, out);
    } else if (entry.isFile() && entry.name.endsWith(extension)) {
      out.push(full);
    }
  }
  return out;
}

/** Finds matching closing delimiter in Rust source, respecting string/raw-string/char literals and comments. */
function findMatchingRustDelimiter(
  src: string,
  openIndex: number,
  openChar: string,
  closeChar: string,
): number {
  let depth = 0;
  let i = openIndex;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (c === 'r' && (next === '"' || next === '#')) {
      let hashes = 0;
      let j = i + 1;
      while (src[j] === '#') {
        hashes += 1;
        j += 1;
      }
      if (src[j] === '"') {
        const closing = `"${'#'.repeat(hashes)}`;
        const end = src.indexOf(closing, j + 1);
        i = end === -1 ? src.length : end + closing.length;
        continue;
      }
    }
    if (c === '"') {
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (c === openChar) depth += 1;
    else if (c === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

/** Splits a Rust argument list at top-level commas. */
function splitRustArgs(text: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    if (c === 'r' && (next === '"' || next === '#')) {
      let hashes = 0;
      let j = i + 1;
      while (text[j] === '#') {
        hashes += 1;
        j += 1;
      }
      if (text[j] === '"') {
        const closing = `"${'#'.repeat(hashes)}`;
        const end = text.indexOf(closing, j + 1);
        i = end === -1 ? text.length : end + closing.length;
        continue;
      }
    }
    if (c === '"') {
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (c === '(' || c === '{' || c === '[') depth += 1;
    else if (c === ')' || c === '}' || c === ']') depth -= 1;
    else if (c === ',' && depth === 0) {
      args.push(text.slice(start, i).trim());
      start = i + 1;
    }
    i += 1;
  }
  const tail = text.slice(start).trim();
  if (tail.length > 0) args.push(tail);
  return args;
}

/** Unescapes a Rust double-quoted string literal (with line-continuation `\` handling). */
function unescapeRustString(raw: string): string | null {
  const rawMatch = /^r(#*)"([\s\S]*)"\1$/u.exec(raw);
  if (rawMatch !== null) {
    return rawMatch[2] ?? '';
  }
  if (!raw.startsWith('"') || !raw.endsWith('"')) return null;
  const inner = raw.slice(1, -1);
  let out = '';
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i];
    if (c !== '\\') {
      out += c ?? '';
      continue;
    }
    const next = inner[i + 1];
    if (next === '\n' || next === '\r') {
      i += 1;
      while (i + 1 < inner.length && /[ \t\r\n]/u.test(inner[i + 1] ?? '')) i += 1;
      continue;
    }
    if (next === '"') out += '"';
    else if (next === '\\') out += '\\';
    else if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else out += next ?? '';
    i += 1;
  }
  return out;
}

/** Converts a Rust `format!(...)` format string into our SLOT-normalized template. */
function rustFormatToTemplate(fmt: string): string {
  return fmt
    .replaceAll('{{', '\u0001')
    .replaceAll('}}', '\u0002')
    .replace(/\{[^}]*\}/gu, SLOT)
    .replaceAll('\u0001', '{')
    .replaceAll('\u0002', '}');
}

/** Finds the next top-level `;` in Rust source, respecting strings and comments. */
function findRustStatementEnd(src: string, from: number): number {
  let depth = 0;
  let i = from;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (c === 'r' && (next === '"' || next === '#')) {
      let hashes = 0;
      let j = i + 1;
      while (src[j] === '#') {
        hashes += 1;
        j += 1;
      }
      if (src[j] === '"') {
        const closing = `"${'#'.repeat(hashes)}`;
        const end = src.indexOf(closing, j + 1);
        i = end === -1 ? src.length : end + closing.length;
        continue;
      }
    }
    if (c === '"') {
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (c === '(' || c === '{' || c === '[') depth += 1;
    else if (c === ')' || c === '}' || c === ']') depth -= 1;
    else if (c === ';' && depth === 0) return i;
    i += 1;
  }
  return -1;
}

/** Extracts Rust `const NAME: &str = ...;` string constants in a file. */
function extractRustStringConstants(src: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /\bconst\s+([A-Z0-9_]+)\s*:\s*&str\s*=/gu;
  for (const match of src.matchAll(re)) {
    const name = match[1];
    if (name === undefined) continue;
    const rhsStart = match.index + match[0].length;
    const end = findRustStatementEnd(src, rhsStart);
    if (end === -1) continue;
    const rhs = src.slice(rhsStart, end).trim();
    const evaluated = evalRustMessageExpr(rhs, map);
    if (evaluated.length === 1 && evaluated[0] !== undefined) {
      map.set(name, evaluated[0]);
    }
  }
  return map;
}

/** Evaluates a Rust message expression into one or more template strings. */
function evalRustMessageExpr(expr: string, consts: ReadonlyMap<string, string>): string[] {
  const trimmed = expr
    .trim()
    .replace(/\.to_string\(\)$/u, '')
    .replace(/\.into\(\)$/u, '')
    .trim();

  const known = consts.get(trimmed);
  if (known !== undefined) {
    return [known];
  }

  const lit = unescapeRustString(trimmed);
  if (lit !== null) {
    return [lit];
  }

  if (trimmed.startsWith('format!(') && trimmed.endsWith(')')) {
    const inner = trimmed.slice('format!('.length, -1);
    const args = splitRustArgs(inner);
    const fmt = args[0] !== undefined ? unescapeRustString(args[0]) : null;
    if (fmt !== null) {
      return [rustFormatToTemplate(fmt)];
    }
  }

  if (trimmed.startsWith('concat!(') && trimmed.endsWith(')')) {
    const inner = trimmed.slice('concat!('.length, -1);
    const parts = splitRustArgs(inner).map((arg) => unescapeRustString(arg));
    if (parts.length > 0 && parts.every((part): part is string => part !== null)) {
      return [parts.join('')];
    }
  }

  if (trimmed.startsWith('if ')) {
    const open1 = trimmed.indexOf('{');
    if (open1 !== -1) {
      const close1 = findMatchingRustDelimiter(trimmed, open1, '{', '}');
      if (close1 !== -1) {
        const rest = trimmed.slice(close1 + 1).trim();
        if (rest.startsWith('else')) {
          const afterElse = rest.slice('else'.length).trim();
          const left = evalRustMessageExpr(trimmed.slice(open1 + 1, close1), consts);
          let right: string[] = [];
          if (afterElse.startsWith('{')) {
            const close2 = findMatchingRustDelimiter(afterElse, 0, '{', '}');
            if (close2 !== -1) {
              right = evalRustMessageExpr(afterElse.slice(1, close2), consts);
            }
          } else if (afterElse.startsWith('if ')) {
            right = evalRustMessageExpr(afterElse, consts);
          }
          if (left.length > 0 || right.length > 0) {
            return [...left, ...right];
          }
        }
      }
    }
  }

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    return evalRustMessageExpr(trimmed.slice(1, -1), consts);
  }

  if (trimmed === 'error.message.clone()' || trimmed === 'error.message') {
    return [SLOT];
  }

  return [];
}

/** Extracts emitted diagnostics from all Rust source files under `crates/flamme-core/src`. */
function extractFromRust(root: string): ExtractedRecord[] {
  const files = walkFiles(join(root, 'crates/flamme-core/src'), '.rs');
  const results: ExtractedRecord[] = [];
  for (const file of files) {
    const rel = relative(root, file).replaceAll('\\', '/');
    const raw = readFileSync(file, 'utf8');
    const src = raw.split('#[cfg(test)]')[0] ?? raw;
    const consts = extractRustStringConstants(src);

    const re = /DiagnosticInput::(error|warning)\s*\(/gu;
    for (const match of src.matchAll(re)) {
      const severity = match[1] ?? 'error';
      const open = match.index + match[0].length - 1;
      const close = findMatchingRustDelimiter(src, open, '(', ')');
      if (close === -1) continue;
      const args = splitRustArgs(src.slice(open + 1, close));
      if (args.length < 2) continue;
      const codeExpr = args[0] ?? '';
      const msgExpr = args[1] ?? '';

      const codes: string[] = [];
      const directCode = /^"(FLM[0-9]{4})"$/u.exec(codeExpr);
      if (directCode !== null && directCode[1] !== undefined) {
        codes.push(directCode[1]);
      } else {
        for (const m of codeExpr.matchAll(/FLM[0-9]{4}/gu)) {
          codes.push(m[0]);
        }
      }
      if (codes.length === 0) continue;

      let templates = evalRustMessageExpr(msgExpr, consts);
      if (templates.length === 0 && /^[a-z_][a-z0-9_]*$/u.test(msgExpr)) {
        const localRe = new RegExp(`let\\s+${msgExpr}(?:\\s*:[^=]+)?\\s*=\\s*([\\s\\S]*?);`, 'gu');
        const before = src.slice(Math.max(0, match.index - 2000), match.index);
        let lastAssign: string | null = null;
        for (const assign of before.matchAll(localRe)) {
          lastAssign = assign[1] ?? null;
        }
        if (lastAssign !== null) {
          templates = evalRustMessageExpr(lastAssign, consts);
        }
      }

      for (const code of codes) {
        results.push({
          code,
          channel: severity,
          templates,
          source: rel,
        });
      }
    }

    const structRe = /DiagnosticInput\s*\{/gu;
    for (const match of src.matchAll(structRe)) {
      const open = match.index + match[0].length - 1;
      const close = findMatchingRustDelimiter(src, open, '{', '}');
      if (close === -1) continue;
      const body = src.slice(open + 1, close);
      const fields = splitRustArgs(body);
      let codeExpr = '';
      let msgExpr = '';
      let severity = 'error';
      for (const field of fields) {
        const colon = field.indexOf(':');
        if (colon === -1) continue;
        const key = field.slice(0, colon).trim();
        const val = field.slice(colon + 1).trim();
        if (key === 'code') codeExpr = val;
        else if (key === 'message') msgExpr = val;
        else if (key === 'severity' && val.includes('Warning')) severity = 'warning';
      }
      const codes = [...codeExpr.matchAll(/FLM[0-9]{4}/gu)].map((m) => m[0]);
      if (codes.length === 0) continue;
      const templates = evalRustMessageExpr(msgExpr, consts);
      for (const code of codes) {
        results.push({ code, channel: severity, templates, source: rel });
      }
    }

    const problemRe = /\bproblem\s*\(/gu;
    for (const match of src.matchAll(problemRe)) {
      const open = match.index + match[0].length - 1;
      const close = findMatchingRustDelimiter(src, open, '(', ')');
      if (close === -1) continue;
      const args = splitRustArgs(src.slice(open + 1, close));
      if (args.length < 5) continue;
      const codes = [...(args[0] ?? '').matchAll(/FLM[0-9]{4}/gu)].map((m) => m[0]);
      if (codes.length === 0) continue;
      const templates = evalRustMessageExpr(args[4] ?? '', consts).map(
        (tpl) => `${SLOT}:${SLOT}:${SLOT} ${tpl}`,
      );
      for (const code of codes) {
        results.push({ code, channel: 'error', templates, source: rel });
      }
    }
  }
  return results;
}

/** Evaluates a TypeScript AST expression into one or more template strings. */
function evalTsExpr(
  node: ts.Expression | undefined,
  consts: ReadonlyMap<string, readonly string[]>,
  depth = 0,
): string[] {
  if (depth > 8 || node === undefined) return [];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
    return evalTsExpr(node.expression, consts, depth + 1);
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return [node.text];
  }
  if (ts.isTemplateExpression(node)) {
    let out = node.head.text;
    for (const span of node.templateSpans) {
      const sub = evalTsExpr(span.expression, consts, depth + 1);
      if (sub.length === 1 && sub[0] !== undefined && !sub[0].includes(SLOT)) {
        out += sub[0];
      } else {
        out += SLOT;
      }
      out += span.literal.text;
    }
    return [out];
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const lefts = evalTsExpr(node.left, consts, depth + 1);
    const rights = evalTsExpr(node.right, consts, depth + 1);
    const lList = lefts.length > 0 ? lefts : [SLOT];
    const rList = rights.length > 0 ? rights : [SLOT];
    const combined: string[] = [];
    for (const l of lList) {
      for (const r of rList) {
        combined.push(l + r);
      }
    }
    return combined;
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
  ) {
    const lefts = evalTsExpr(node.left, consts, depth + 1);
    const rights = evalTsExpr(node.right, consts, depth + 1);
    return [...(lefts.length > 0 ? lefts : [SLOT]), ...(rights.length > 0 ? rights : [SLOT])];
  }
  if (ts.isConditionalExpression(node)) {
    const whenTrue = evalTsExpr(node.whenTrue, consts, depth + 1);
    const whenFalse = evalTsExpr(node.whenFalse, consts, depth + 1);
    if (whenTrue.length === 0 && whenFalse.length === 0) return [];
    return [
      ...(whenTrue.length > 0 ? whenTrue : [SLOT]),
      ...(whenFalse.length > 0 ? whenFalse : [SLOT]),
    ];
  }
  if (ts.isIdentifier(node)) {
    const known = consts.get(node.text);
    if (known !== undefined) return [...known];
  }
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    const known = consts.get(`fn:${node.expression.text}`);
    if (known !== undefined) return [...known];
  }
  return [];
}

function getProperty(obj: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  for (const prop of obj.properties) {
    if (
      ts.isPropertyAssignment(prop) &&
      ((ts.isIdentifier(prop.name) && prop.name.text === name) ||
        (ts.isStringLiteral(prop.name) && prop.name.text === name))
    ) {
      return prop.initializer;
    }
  }
  return undefined;
}

/** Discovers concrete error classes that declare a literal `FLMxxxx` `code` field. */
function collectErrorClassMap(
  root: string,
): ReadonlyMap<
  string,
  { readonly code: string; readonly channel: string; readonly source: string }
> {
  const map = new Map<
    string,
    { readonly code: string; readonly channel: string; readonly source: string }
  >();
  const errorFiles = [
    'packages/runtime/src/errors.ts',
    'packages/core/src/diagnostics.ts',
    'packages/vite/src/errors.ts',
  ];
  for (const rel of errorFiles) {
    const full = join(root, rel);
    if (!existsSync(full)) continue;
    const text = readFileSync(full, 'utf8');
    const sf = ts.createSourceFile(full, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const channel = rel.startsWith('packages/runtime/') ? 'class' : 'error';
    for (const stmt of sf.statements) {
      if (!ts.isClassDeclaration(stmt) || !stmt.name || !stmt.heritageClauses) continue;
      const extendsError = stmt.heritageClauses.some((clause) =>
        clause.types.some((t) => {
          const name = t.expression.getText(sf);
          return name === 'FlammeRuntimeError' || name === 'Error';
        }),
      );
      if (!extendsError) continue;
      for (const member of stmt.members) {
        if (
          ts.isPropertyDeclaration(member) &&
          ts.isIdentifier(member.name) &&
          member.name.text === 'code'
        ) {
          const codeText = member.initializer?.getText(sf) ?? member.type?.getText(sf) ?? '';
          const match = /FLM[0-9]{4}/u.exec(codeText);
          if (match !== null) {
            map.set(stmt.name.text, { code: match[0], channel, source: rel });
          }
        }
      }
    }
  }
  return map;
}

/** Extracts emitted diagnostics and runtime errors from TypeScript package sources. */
function extractFromTypeScript(root: string): ExtractedRecord[] {
  const packagesDir = join(root, 'packages');
  const tsFiles: string[] = [];
  if (existsSync(packagesDir)) {
    for (const pkg of readdirSync(packagesDir, { withFileTypes: true })) {
      if (!pkg.isDirectory()) continue;
      walkFiles(join(packagesDir, pkg.name, 'src'), '.ts', tsFiles);
    }
  }

  const errorClasses = collectErrorClassMap(root);
  const classNames = [...errorClasses.keys()];
  const fileFilter = new RegExp(
    `(?:FLM[0-9]{4}|ConfigError${classNames.length > 0 ? `|${classNames.join('|')}` : ''})`,
    'u',
  );

  const exportedFnTemplates = new Map<string, string[]>();
  const collectFunctionReturns = (
    body: ts.ConciseBody,
    consts: ReadonlyMap<string, readonly string[]>,
  ): string[] => {
    if (!ts.isBlock(body)) {
      return evalTsExpr(body, consts);
    }
    const returns: string[] = [];
    const scanReturns = (node: ts.Node): void => {
      if (ts.isReturnStatement(node) && node.expression) {
        returns.push(...evalTsExpr(node.expression, consts));
      } else if (!ts.isFunctionLike(node)) {
        ts.forEachChild(node, scanReturns);
      }
    };
    scanReturns(body);
    return returns;
  };

  for (const file of tsFiles) {
    const rel = relative(root, file).replaceAll('\\', '/');
    if (rel !== 'packages/core/src/native.ts') continue;
    const text = readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const localConsts = new Map<string, string[]>();
    const scanNative = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const vals = evalTsExpr(node.initializer, localConsts);
        if (vals.length > 0) localConsts.set(node.name.text, vals);
      }
      if (ts.isFunctionDeclaration(node) && node.name && node.body) {
        const returns = collectFunctionReturns(node.body, localConsts);
        if (returns.length > 0) {
          localConsts.set(`fn:${node.name.text}`, returns);
          exportedFnTemplates.set(`fn:${node.name.text}`, returns);
        }
      }
      ts.forEachChild(node, scanNative);
    };
    scanNative(sf);
  }

  const results: ExtractedRecord[] = [];
  for (const file of tsFiles) {
    const rel = relative(root, file).replaceAll('\\', '/');
    const text = readFileSync(file, 'utf8');
    if (!fileFilter.test(text)) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

    const errorWrappers = new Map<
      string,
      { readonly code: string; readonly channel: string; readonly paramIndex: number }
    >();
    const scanWrapperParams = (
      fnName: string,
      params: ts.NodeArray<ts.ParameterDeclaration>,
      body: ts.ConciseBody,
    ): void => {
      const paramNames = params.map((p) => (ts.isIdentifier(p.name) ? p.name.text : ''));
      const findNew = (n: ts.Node): void => {
        if (ts.isNewExpression(n)) {
          const info = errorClasses.get(n.expression.getText(sf));
          const firstArg = n.arguments?.[0];
          if (info !== undefined && firstArg !== undefined && ts.isIdentifier(firstArg)) {
            const idx = paramNames.indexOf(firstArg.text);
            if (idx !== -1) {
              errorWrappers.set(fnName, {
                code: info.code,
                channel: info.channel,
                paramIndex: idx,
              });
            }
          }
        }
        ts.forEachChild(n, findNew);
      };
      findNew(body);
    };

    const consts = new Map<string, string[]>(exportedFnTemplates);
    const collectConsts = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        if (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) {
          scanWrapperParams(node.name.text, node.initializer.parameters, node.initializer.body);
          const returns = collectFunctionReturns(node.initializer.body, consts);
          if (returns.length > 0) consts.set(`fn:${node.name.text}`, returns);
        } else {
          const vals = evalTsExpr(node.initializer, consts);
          if (vals.length > 0) consts.set(node.name.text, vals);
        }
      }
      if (ts.isFunctionDeclaration(node) && node.name && node.body) {
        scanWrapperParams(node.name.text, node.parameters, node.body);
        const returns = collectFunctionReturns(node.body, consts);
        if (returns.length > 0) consts.set(`fn:${node.name.text}`, returns);
      }
      ts.forEachChild(node, collectConsts);
    };
    collectConsts(sf);

    const visit = (node: ts.Node): void => {
      if (ts.isClassDeclaration(node) && node.name && errorClasses.has(node.name.text)) {
        const info = errorClasses.get(node.name.text);
        if (info !== undefined && info.source === rel) {
          results.push({
            code: info.code,
            channel: info.channel,
            templates: [],
            source: rel,
          });
        }
      }

      if (ts.isObjectLiteralExpression(node)) {
        const codeProp = getProperty(node, 'code');
        const msgProp = getProperty(node, 'message');
        if (codeProp && msgProp) {
          const codeVals = evalTsExpr(codeProp, consts);
          const msgVals = evalTsExpr(msgProp, consts);
          const sevProp = getProperty(node, 'severity');
          const sevVals = sevProp ? evalTsExpr(sevProp, consts) : [];
          let channel = sevVals[0] === 'warning' ? 'warning' : 'error';
          if (
            sevVals.length === 0 &&
            (rel === 'packages/router/src/routes-plan.ts' ||
              rel === 'packages/router/src/nuxt-plan.ts')
          ) {
            channel = 'warning';
          }
          for (const rawCode of codeVals) {
            for (const m of rawCode.matchAll(/FLM[0-9]{4}/gu)) {
              results.push({
                code: m[0],
                channel,
                templates: msgVals,
                source: rel,
              });
            }
          }
        }
      }

      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText(sf);
        if ((callee === 'warning' || callee === 'diag') && node.arguments.length >= 5) {
          const codeVals = evalTsExpr(node.arguments[1], consts);
          const opts = node.arguments[4];
          const msgProp =
            opts !== undefined && ts.isObjectLiteralExpression(opts)
              ? getProperty(opts, 'message')
              : undefined;
          const msgVals = msgProp ? evalTsExpr(msgProp, consts) : [];
          for (const rawCode of codeVals) {
            for (const m of rawCode.matchAll(/FLM[0-9]{4}/gu)) {
              results.push({
                code: m[0],
                channel: 'warning',
                templates: msgVals,
                source: rel,
              });
            }
          }
        }
        if (callee === 'devWarn' || callee === 'warnOnce') {
          const msgArg = callee === 'warnOnce' ? node.arguments[1] : node.arguments[0];
          const msgVals = evalTsExpr(msgArg, consts);
          for (const msg of msgVals) {
            for (const m of msg.matchAll(/FLM[0-9]{4}/gu)) {
              results.push({
                code: m[0],
                channel: 'logs',
                templates: [msg],
                source: rel,
              });
            }
          }
        }
        const wrapperInfo = errorWrappers.get(callee);
        if (wrapperInfo !== undefined) {
          const msgArg = node.arguments[wrapperInfo.paramIndex];
          const msgVals = evalTsExpr(msgArg, consts).filter(
            (tpl) => tpl.replaceAll(SLOT, '').trim().length > 0,
          );
          if (msgVals.length > 0) {
            results.push({
              code: wrapperInfo.code,
              channel: wrapperInfo.channel,
              templates: msgVals,
              source: rel,
            });
          }
        }
      }

      if (ts.isNewExpression(node)) {
        const callee = node.expression.getText(sf);
        if (callee === 'ConfigError' && node.arguments && node.arguments.length >= 2) {
          const codeVals = evalTsExpr(node.arguments[0], consts);
          const msgVals = evalTsExpr(node.arguments[1], consts);
          for (const rawCode of codeVals) {
            for (const m of rawCode.matchAll(/FLM[0-9]{4}/gu)) {
              results.push({ code: m[0], channel: 'error', templates: msgVals, source: rel });
            }
          }
        }
        const classInfo = errorClasses.get(callee);
        if (classInfo !== undefined && node.arguments && node.arguments.length >= 1) {
          const msgVals = evalTsExpr(node.arguments[0], consts).filter(
            (tpl) => tpl.replaceAll(SLOT, '').trim().length > 0,
          );
          if (msgVals.length > 0) {
            results.push({
              code: classInfo.code,
              channel: classInfo.channel,
              templates: msgVals,
              source: rel,
            });
          }
        }
        if (callee === 'Error' && node.arguments && node.arguments.length > 0) {
          const msgVals = evalTsExpr(node.arguments[0], consts);
          for (const msg of msgVals) {
            for (const m of msg.matchAll(/FLM[0-9]{4}/gu)) {
              results.push({
                code: m[0],
                channel: 'throws',
                templates: [msg],
                source: rel,
              });
            }
          }
        }
      }

      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return results;
}

/** Normalizes a documented or source template into a comparable skeleton string while preserving fixed punctuation. */
function normalizeTemplate(text: string): string {
  return text
    .replaceAll('\r\n', '\n')
    .replaceAll('\n', ' ')
    .replace(
      /<([A-Za-z0-9_.*-]+):([A-Za-z0-9_.*-]+):([A-Za-z0-9_.*-]+)>/gu,
      `${SLOT}:${SLOT}:${SLOT}`,
    )
    .replace(/<([A-Za-z0-9_.*-]+):([A-Za-z0-9_.*-]+)>/gu, `${SLOT}:${SLOT}`)
    .replace(/<[A-Za-z0-9_.*|/-]+>/gu, SLOT)
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Checks whether a documented template matches a source template without wildcarding away fixed
 * literal text.
 *
 * Matching is strictly one-way (source pattern → documented instance): every fixed literal segment
 * emitted by the source must appear verbatim in order in the documented template. A doc may
 * specialize a dynamic source slot with a concrete example (such as `"+page.gql"` for `{file}`),
 * but a doc placeholder or ellipsis can never swallow fixed literal text from the source.
 */
function templatesMatch(sourceTemplate: string, docTemplate: string): boolean {
  if (/\$\{[^}]+\}/u.test(docTemplate) && !sourceTemplate.includes('${')) {
    return false;
  }
  const sNorm = normalizeTemplate(sourceTemplate);
  const dNorm = normalizeTemplate(docTemplate);
  if (sNorm === dNorm) return true;
  if (sNorm === SLOT) return dNorm === SLOT;
  if (dNorm === SLOT) return false;

  const escaped = sNorm
    .split(SLOT)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
    .join('.*?');
  return new RegExp(`^${escaped}$`, 'u').test(dNorm);
}

function extractInlineCodeSpan(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.startsWith('``')) {
    const close = trimmed.indexOf('``', 2);
    if (close !== -1) return trimmed.slice(2, close).trim();
  }
  if (!trimmed.startsWith('`')) return null;
  let out = '';
  for (let i = 1; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '`') {
      out += '`';
      i += 1;
      continue;
    }
    if (trimmed[i] === '`') {
      return out.trim();
    }
    out += trimmed[i] ?? '';
  }
  return null;
}

/** Parses one `apps/docs/content/errors/FLMxxxx.md` file. */
function parseErrorDoc(filePath: string): ParsedErrorDoc {
  const raw = readFileSync(filePath, 'utf8');
  const fmMatch = /^---\n([\s\S]*?)\n---\n?/u.exec(raw);
  const fields = new Map<string, string>();
  if (fmMatch !== null) {
    for (const line of (fmMatch[1] ?? '').split('\n')) {
      const pair = /^([a-z]+):\s*(.*)$/u.exec(line.trim());
      if (pair !== null) {
        const val = (pair[2] ?? '').trim().replace(/^"(.*)"$/u, '$1');
        fields.set(pair[1] ?? '', val);
      }
    }
  }
  const body = fmMatch === null ? raw : raw.slice(fmMatch[0].length);
  const templates: string[] = [];
  const sectionMatch = /(?:^|\n)## Message templates?\n([\s\S]*?)(?=\n## |$)/u.exec(body);
  if (sectionMatch !== null) {
    const section = sectionMatch[1] ?? '';
    for (const block of section.matchAll(/```text\n([\s\S]*?)\n```/gu)) {
      const text = (block[1] ?? '').trim();
      if (text.length > 0) templates.push(text);
    }
    for (const line of section.split('\n')) {
      const bullet = /^-\s+(.*)$/u.exec(line);
      if (bullet !== null) {
        const span = extractInlineCodeSpan(bullet[1] ?? '');
        if (span !== null && span.length > 0) templates.push(span);
      }
    }
    if (templates.length === 0) {
      for (const line of section.split('\n')) {
        const span = extractInlineCodeSpan(line);
        if (span !== null && span.length > 0) templates.push(span);
      }
    }
  }
  return {
    code: fields.get('code') ?? '',
    title: fields.get('title') ?? '',
    group: fields.get('group') ?? '',
    channel: fields.get('channel') ?? '',
    label: fields.get('label') ?? '',
    templates,
    body,
    file: filePath,
  };
}

/** Error-class codes that throw many field-specific variants; docs list representative templates. */
const REPRESENTATIVE_TEMPLATE_CODES = new Set<string>([
  'FLM2001',
  'FLM2002',
  'FLM2003',
  'FLM2004',
  'FLM2012',
]);

/** Extracts all emitted codes and compares them against `apps/docs/content/errors/`. */
export function checkErrorsSync(options: ErrorsSyncOptions = {}): ErrorsSyncResult {
  const root = options.repoRoot === undefined ? computedRepoRoot : resolve(options.repoRoot);
  const dir = resolve(root, 'apps/docs/content/errors');

  const rustRecords = extractFromRust(root);
  const tsRecords = extractFromTypeScript(root);
  const allSource = [...rustRecords, ...tsRecords];

  const byCode = new Map<
    string,
    {
      readonly channels: Set<string>;
      readonly templates: Set<string>;
      readonly sources: Set<string>;
    }
  >();
  for (const record of allSource) {
    let entry = byCode.get(record.code);
    if (entry === undefined) {
      entry = { channels: new Set(), templates: new Set(), sources: new Set() };
      byCode.set(record.code, entry);
    }
    entry.channels.add(record.channel);
    entry.sources.add(record.source);
    for (const tpl of record.templates) {
      if (tpl.trim().length > 0) entry.templates.add(tpl.trim());
    }
  }

  const docs = new Map<string, ParsedErrorDoc>();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const parsed = parseErrorDoc(join(dir, entry.name));
    if (parsed.code) docs.set(parsed.code, parsed);
  }

  const issues: string[] = [];

  for (const code of [...byCode.keys()].toSorted((a, b) => a.localeCompare(b))) {
    if (!docs.has(code)) {
      const sources = [...(byCode.get(code)?.sources ?? [])].toSorted((a, b) => a.localeCompare(b));
      issues.push(
        `${code}: emitted in ${sources.join(', ')} but missing apps/docs/content/errors/${code}.md`,
      );
    }
  }

  for (const [code, doc] of [...docs.entries()].toSorted(([a], [b]) => a.localeCompare(b))) {
    if (/\blt;|\bgt;/u.test(doc.body)) {
      issues.push(`${code}: contains broken HTML entity fragment (lt;/gt;)`);
    }
    if (/on this branch/iu.test(doc.body)) {
      issues.push(`${code}: contains stale "on this branch" phrasing`);
    }

    const src = byCode.get(code);
    if (src === undefined) {
      issues.push(`${code}: documented in content/errors/${code}.md but no emitter was extracted`);
      continue;
    }

    if (doc.group === 'Compiler' && src.channels.size === 1 && !src.channels.has(doc.channel)) {
      issues.push(
        `${code}: doc channel is "${doc.channel}" but source emits "${[...src.channels].join(', ')}"`,
      );
    }

    const sourceTemplates = [...src.templates];
    if (sourceTemplates.length === 0) {
      issues.push(
        `${code}: emitter in ${[...src.sources].join(', ')} extracted zero message templates`,
      );
      continue;
    }
    if (doc.templates.length === 0) {
      issues.push(
        `${code}: missing ## Message template(s) in apps/docs/content/errors/${code}.md` +
          sourceTemplates.map((tpl) => `\n    source: ${tpl.replaceAll(SLOT, '<*>')}`).join(''),
      );
      continue;
    }

    if (!REPRESENTATIVE_TEMPLATE_CODES.has(code)) {
      for (const sTpl of sourceTemplates) {
        if (!doc.templates.some((dTpl) => templatesMatch(sTpl, dTpl))) {
          issues.push(
            `${code}: source template not matched in doc:\n    source: ${sTpl.replaceAll(SLOT, '<*>')}`,
          );
        }
      }
    }
    for (const dTpl of doc.templates) {
      if (!sourceTemplates.some((sTpl) => templatesMatch(sTpl, dTpl))) {
        issues.push(`${code}: documented template not found in source:\n    doc:    ${dTpl}`);
      }
    }
  }

  return {
    current: issues.length === 0,
    checkedCodes: docs.size,
    extractedCodes: byCode.size,
    issues,
  };
}

function rootArgument(argv: readonly string[]): string | undefined {
  const index = argv.indexOf('--root');
  if (index !== -1) return argv[index + 1];
  const inline = argv.find((argument) => argument.startsWith('--root='));
  return inline === undefined ? undefined : inline.slice('--root='.length);
}

function rootOf(argv: readonly string[]): string {
  return resolve(rootArgument(argv) ?? process.env['FLAMME_REPO_ROOT'] ?? computedRepoRoot);
}

function main(): void {
  const argv = process.argv.slice(2);
  const root = rootOf(argv);
  const result = checkErrorsSync({ repoRoot: root });

  if (argv.includes('--list')) {
    console.log(
      `errors-sync: ${String(result.extractedCodes)} extracted codes, ${String(result.checkedCodes)} documented codes, ${String(result.issues.length)} issues`,
    );
    for (const issue of result.issues) {
      console.log(`  - ${issue}`);
    }
    if (!result.current) process.exitCode = 1;
    return;
  }

  if (!result.current) {
    console.error(
      `errors catalog is out of sync with compiler/runtime sources (${String(result.issues.length)} issue(s)):`,
    );
    for (const issue of result.issues) {
      console.error(`  - ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `errors catalog matches compiler/runtime sources (${String(result.checkedCodes)} codes verified)`,
  );
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
