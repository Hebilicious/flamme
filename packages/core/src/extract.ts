/**
 * The six-step extraction algorithm, specialized to Vue (`spec/spec.md` §4.3).
 * This module owns steps 1–3 (discovery, offset extraction, scanning) and the
 * parse/name half of step 4; the rewrite (step 5) lives in the bundler layer and
 * incremental rebuild (step 6) in the Vite plugin.
 *
 * Offsets are always absolute offsets into the file's own text:
 * `block.loc.start.offset + offset within block.content`
 * (`research/extraction-and-vite.md` A.1).
 */

import { readFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path';

import { parse as parseBabel, type ParserPlugin } from '@babel/parser';
import {
  Kind,
  OperationTypeNode,
  parse as parseGraphQL,
  type DocumentNode,
} from 'graphql';

import type { ArtifactKind } from './contract.js';
import type { ResolvedConfig } from './config.js';
import { createDiagnostic, errorMessage, type Diagnostic } from './diagnostics.js';
import { matchesAny, walkFiles, type DiscoveredFile } from './glob.js';
import { locationAt, toPosix } from './offsets.js';
import { analyzeVueSfc, type SfcScriptBlock } from './sfc.js';

/** Which surface a document was extracted from (`spec/spec.md` §4.2). */
export type DocumentSurface = 'file' | 'tag' | 'script' | 'gql-block';

/** One extracted document surface, after parsing and naming (§4.1.1). */
export interface RawDocument {
  /** Operation or fragment name; the empty string only for an anonymous operation. */
  readonly name: string;
  /** The document's kind. */
  readonly kind: ArtifactKind;
  /** The document text as written (no printing, no injections). */
  readonly raw: string;
  /** Absolute path of the file the document came from. */
  readonly file: string;
  /** Posix path relative to `projectDir`, the form every diagnostic uses. */
  readonly relativePath: string;
  /** Which surface it came from. */
  readonly surface: DocumentSurface;
  /** Absolute offset of `raw[0]` in the file the document came from. */
  readonly offset: number;
  /** Index among the file's `<gql>` blocks, for the `gql-block` surface only. */
  readonly blockIndex?: number;
  /** The parsed document; extraction always parses, because naming needs it. */
  readonly ast: DocumentNode;
  /** The full text of the file the document came from, for location mapping. */
  readonly source: string;
}

/** A `.gql`/`.graphql` import found in a code file, used for HV1017. */
export interface GqlImport {
  /** Absolute path of the importing file. */
  readonly file: string;
  /** Posix path of the importing file, relative to `projectDir`. */
  readonly relativePath: string;
  /** The specifier as written. */
  readonly specifier: string;
  /** Absolute path the specifier resolves to, or `undefined` when it does not resolve. */
  readonly resolved: string | undefined;
  /** Absolute offset of the import declaration in the importing file. */
  readonly offset: number;
  /** The importing file's text, for location mapping. */
  readonly source: string;
}

/** Everything extraction produces. */
export interface ExtractResult {
  /** Every document found, sorted by `(relativePath, offset)`. */
  readonly documents: readonly RawDocument[];
  /** Extraction diagnostics (HV1011, HV1017 and the unbound-tag warning). */
  readonly diagnostics: readonly Diagnostic[];
  /** Every `.gql`/`.graphql` import found in a code file. */
  readonly imports: readonly GqlImport[];
  /** Every name imported from `$houdini-vue` anywhere in the project (for HV1018). */
  readonly importedNames: readonly string[];
  /** The files the walk discovered, sorted by relative path. */
  readonly files: readonly DiscoveredFile[];
}

/** Options shared by extraction and generation. */
export interface ExtractOptions {
  /** Restricts extraction to these project-relative posix paths (incremental rebuild). */
  readonly files?: readonly string[];
}

/** A minimal structural view of a Babel AST node; avoids a `@babel/types` dependency. */
interface BabelNode {
  readonly type: string;
  readonly [key: string]: unknown;
}

function isNode(value: unknown): value is BabelNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { readonly type?: unknown }).type === 'string'
  );
}

function childNode(node: BabelNode, key: string): BabelNode | undefined {
  const value = node[key];
  return isNode(value) ? value : undefined;
}

function childNodes(node: BabelNode, key: string): readonly BabelNode[] {
  const value = node[key];
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(isNode);
}

function stringField(node: BabelNode | undefined, key: string): string {
  const value = node?.[key];
  return typeof value === 'string' ? value : '';
}

function numberField(node: BabelNode | undefined, key: string): number {
  const value = node?.[key];
  return typeof value === 'number' ? value : 0;
}

/**
 * The `raw` text of a template element. `TemplateElement.value` is `{ raw, cooked }`
 * and carries no `type`, so it must not go through `childNode`.
 */
function templateRaw(quasi: BabelNode | undefined): string {
  const value = quasi?.['value'];
  if (typeof value === 'object' && value !== null) {
    const raw = (value as { readonly raw?: unknown }).raw;
    if (typeof raw === 'string') {
      return raw;
    }
  }
  return '';
}

const SKIPPED_KEYS = new Set(['loc', 'start', 'end', 'range', 'extra', 'errors', 'tokens']);

/** Depth-first walk over every node reachable from `node`, in source order. */
export function walkAst(node: BabelNode, visit: (node: BabelNode) => void): void {
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED_KEYS.has(key) || key.endsWith('Comments')) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (isNode(entry)) {
          walkAst(entry, visit);
        }
      }
    } else if (isNode(value)) {
      walkAst(value, visit);
    }
  }
}

function toBabelNode(value: unknown): BabelNode {
  if (!isNode(value)) {
    throw new Error('Unexpected Babel AST shape: the program node is missing.');
  }
  return value;
}

function pluginsFor(lang: 'js' | 'jsx' | 'ts' | 'tsx'): readonly ParserPlugin[] {
  if (lang === 'ts') {
    return ['typescript'];
  }
  if (lang === 'tsx') {
    return ['typescript', 'jsx'];
  }
  return ['jsx'];
}

/** One string literal discovered by the scanner, before parsing. */
interface Candidate {
  /** The document text, with `` \` `` unescaped exactly once. */
  readonly text: string;
  /** Absolute offset of the text's first character in the file. */
  readonly offset: number;
}

/** Unescapes a template quasi the way the reference implementation does. */
export function unescapeTemplate(raw: string): string {
  return raw.replaceAll('\\`', '`');
}

/** What a scan of one script block found. */
export interface ScanResult {
  readonly candidates: readonly Candidate[];
  readonly diagnostics: readonly Diagnostic[];
  readonly imports: readonly GqlImport[];
  readonly importedNames: readonly string[];
  /** Offsets of `graphql` identifiers seen but not bound to a `$houdini-vue` import. */
  readonly unbound: readonly number[];
}

/**
 * Scans one code block for `graphql` tagged templates, `graphql(…)` calls and
 * `GraphQL<\`…\`>` type signatures. The tag is ours only when the identifier
 * resolves to an import from `$houdini-vue` (§4.3 step 3, §14.2 row 20).
 */
export function scanCode(
  code: string,
  file: string,
  relativePath: string,
  offset: number,
  source: string,
  lang: 'js' | 'jsx' | 'ts' | 'tsx',
): ScanResult {
  const diagnostics: Diagnostic[] = [];
  const candidates: Candidate[] = [];
  const imports: GqlImport[] = [];
  const importedNames: string[] = [];
  const unbound: number[] = [];
  const bound = new Set<string>();

  let ast: BabelNode;
  try {
    const parsed = parseBabel(code, {
      sourceType: 'module',
      plugins: [...pluginsFor(lang)],
      errorRecovery: false,
    });
    ast = toBabelNode(parsed.program);
  } catch (error) {
    diagnostics.push(
      createDiagnostic({
        code: 'HV1011',
        severity: 'error',
        message: `${relativePath}: cannot parse the script block: ${errorMessage(error)}`,
        location: locationAt(source, relativePath, offset),
      }),
    );
    return { candidates, diagnostics, imports, importedNames, unbound };
  }

  // Pass 1: bindings. Which local names are `graphql` imported from `$houdini-vue`?
  walkAst(ast, (node) => {
    if (node.type === 'ImportDeclaration') {
      const specifier = stringField(childNode(node, 'source'), 'value');
      for (const entry of childNodes(node, 'specifiers')) {
        const importedName =
          entry.type === 'ImportSpecifier'
            ? stringField(childNode(entry, 'imported'), 'name')
            : entry.type === 'ImportDefaultSpecifier'
              ? 'default'
              : '*';
        const localName = stringField(childNode(entry, 'local'), 'name');
        if (specifier === '$houdini-vue') {
          for (const name of [importedName, localName]) {
            if (name.length > 0) {
              importedNames.push(name);
            }
          }
          if (importedName === 'graphql' && localName.length > 0) {
            bound.add(localName);
          }
        }
        if ((specifier.endsWith('.gql') || specifier.endsWith('.graphql')) && localName.length > 0) {
          imports.push({
            file,
            relativePath,
            specifier,
            resolved: isAbsolute(specifier) ? specifier : resolve(dirname(file), specifier),
            offset: offset + numberField(node, 'start'),
            source,
          });
        }
      }
      return;
    }
    // `const { graphql } = require('$houdini-vue')`
    if (node.type !== 'VariableDeclarator') {
      return;
    }
    const init = childNode(node, 'init');
    const id = childNode(node, 'id');
    if (init?.type !== 'CallExpression' || id?.type !== 'ObjectPattern') {
      return;
    }
    const args = childNodes(init, 'arguments');
    if (stringField(childNode(init, 'callee'), 'name') !== 'require') {
      return;
    }
    if (stringField(args[0], 'value') !== '$houdini-vue') {
      return;
    }
    for (const property of childNodes(id, 'properties')) {
      const key = stringField(childNode(property, 'key'), 'name');
      const value = stringField(childNode(property, 'value'), 'name');
      if (key === 'graphql' && value.length > 0) {
        bound.add(value);
      }
    }
  });

  // Pass 2: document candidates.
  walkAst(ast, (node) => {
    if (node.type === 'TaggedTemplateExpression') {
      const tag = childNode(node, 'tag');
      const name = stringField(tag, 'name');
      if (tag?.type !== 'Identifier' || name.length === 0) {
        return;
      }
      if (!bound.has(name)) {
        if (name === 'graphql') {
          unbound.push(offset + numberField(node, 'start'));
        }
        return;
      }
      const candidate = readTemplate(
        childNode(node, 'quasi'),
        offset,
        relativePath,
        source,
        diagnostics,
      );
      if (candidate !== undefined) {
        candidates.push(candidate);
      }
      return;
    }
    if (node.type === 'CallExpression') {
      const callee = childNode(node, 'callee');
      const name = stringField(callee, 'name');
      if (callee?.type !== 'Identifier' || name.length === 0) {
        return;
      }
      if (!bound.has(name)) {
        if (name === 'graphql') {
          unbound.push(offset + numberField(node, 'start'));
        }
        return;
      }
      const args = childNodes(node, 'arguments');
      const argument = args[0];
      if (args.length === 1 && argument?.type === 'TemplateLiteral') {
        const candidate = readTemplate(argument, offset, relativePath, source, diagnostics);
        if (candidate !== undefined) {
          candidates.push(candidate);
        }
        return;
      }
      if (args.length === 1 && argument?.type === 'StringLiteral' && typeof argument['value'] === 'string') {
        candidates.push({
          text: argument['value'],
          offset: offset + numberField(argument, 'start') + 1,
        });
        return;
      }
      diagnostics.push(
        createDiagnostic({
          code: 'HV1011',
          severity: 'error',
          message: `${relativePath}: graphql(…) must be called with exactly one static string.`,
          location: locationAt(source, relativePath, offset + numberField(node, 'start')),
        }),
      );
      return;
    }
    if (node.type !== 'TSPropertySignature' && node.type !== 'TSTypeAliasDeclaration') {
      return;
    }
    const annotation = childNode(node, 'typeAnnotation');
    const type =
      annotation?.type === 'TSTypeAnnotation' ? childNode(annotation, 'typeAnnotation') : annotation;
    if (type?.type !== 'TSTypeReference' || stringField(childNode(type, 'typeName'), 'name') !== 'GraphQL') {
      return;
    }
    const parameters = childNode(type, 'typeParameters');
    const first = parameters === undefined ? undefined : childNodes(parameters, 'params')[0];
    if (first?.type !== 'TSTemplateLiteralType') {
      return;
    }
    const quasis = childNodes(first, 'quasis');
    const quasi = quasis[0];
    if (quasi === undefined || quasis.length !== 1) {
      diagnostics.push(
        createDiagnostic({
          code: 'HV1011',
          severity: 'error',
          message: `${relativePath}: GraphQL<…> must be a static string.`,
          location: locationAt(source, relativePath, offset + numberField(first, 'start')),
        }),
      );
      return;
    }
    candidates.push({
      text: unescapeTemplate(templateRaw(quasi)),
      offset: offset + numberField(quasi, 'start'),
    });
  });

  return { candidates, diagnostics, imports, importedNames, unbound };
}

function readTemplate(
  quasi: BabelNode | undefined,
  offset: number,
  relativePath: string,
  source: string,
  diagnostics: Diagnostic[],
): Candidate | undefined {
  if (quasi?.type !== 'TemplateLiteral') {
    return undefined;
  }
  const quasis = childNodes(quasi, 'quasis');
  const expressions = childNodes(quasi, 'expressions');
  const first = quasis[0];
  if (quasis.length !== 1 || expressions.length > 0 || first === undefined) {
    diagnostics.push(
      createDiagnostic({
        code: 'HV1011',
        severity: 'error',
        message: `${relativePath}: graphql\`…\` must be a static string; interpolation is not supported.`,
        location: locationAt(source, relativePath, offset + numberField(quasi, 'start')),
      }),
    );
    return undefined;
  }
  return {
    text: unescapeTemplate(templateRaw(first)),
    offset: offset + numberField(first, 'start'),
  };
}

function kindOf(definition: DocumentNode['definitions'][number]): ArtifactKind | undefined {
  switch (definition.kind) {
    case Kind.OPERATION_DEFINITION:
      switch (definition.operation) {
        case OperationTypeNode.QUERY:
          return 'query';
        case OperationTypeNode.MUTATION:
          return 'mutation';
        case OperationTypeNode.SUBSCRIPTION:
          return 'subscription';
        default:
          return undefined;
      }
    case Kind.FRAGMENT_DEFINITION:
      return 'fragment';
    default:
      return undefined;
  }
}

function nameOf(definition: DocumentNode['definitions'][number]): string {
  if (definition.kind === Kind.OPERATION_DEFINITION) {
    return definition.name?.value ?? '';
  }
  if (definition.kind === Kind.FRAGMENT_DEFINITION) {
    return definition.name.value;
  }
  return '';
}

/** Parses one candidate into a `RawDocument`, reporting HV1011 when malformed. */
function documentFromCandidate(
  candidate: Candidate,
  file: string,
  relativePath: string,
  source: string,
  surface: DocumentSurface,
  diagnostics: Diagnostic[],
  blockIndex?: number,
): RawDocument | undefined {
  let ast: DocumentNode;
  try {
    ast = parseGraphQL(candidate.text);
  } catch (error) {
    diagnostics.push(
      createDiagnostic({
        code: 'HV1011',
        severity: 'error',
        message: `${relativePath}: cannot parse the document: ${errorMessage(error)}`,
        location: locationAt(source, relativePath, candidate.offset),
      }),
    );
    return undefined;
  }
  if (ast.definitions.length !== 1) {
    diagnostics.push(
      createDiagnostic({
        code: 'HV1011',
        severity: 'error',
        message: `${relativePath}: a document must contain exactly one operation or fragment, found ${ast.definitions.length}.`,
        location: locationAt(source, relativePath, candidate.offset),
      }),
    );
    return undefined;
  }
  const definition = ast.definitions[0];
  const kind = definition === undefined ? undefined : kindOf(definition);
  if (definition === undefined || kind === undefined) {
    diagnostics.push(
      createDiagnostic({
        code: 'HV1011',
        severity: 'error',
        message: `${relativePath}: only operations and fragments can be compiled into artifacts.`,
        location: locationAt(source, relativePath, candidate.offset),
      }),
    );
    return undefined;
  }
  return {
    name: nameOf(definition),
    kind,
    raw: candidate.text,
    file,
    relativePath,
    surface,
    offset: candidate.offset,
    ...(blockIndex === undefined ? {} : { blockIndex }),
    ast,
    source,
  };
}

/**
 * Extracts every document of the project: walks `include` minus `exclude`,
 * analyzes each `.vue`, scans each script block and each `<gql>` block, parses
 * and names the documents, and reports the extraction-time diagnostics.
 */
export async function extractProject(
  config: ResolvedConfig,
  options: ExtractOptions = {},
): Promise<ExtractResult> {
  const diagnostics: Diagnostic[] = [];
  const documents: RawDocument[] = [];
  const imports: GqlImport[] = [];
  const importedNames: string[] = [];
  const seen = new Set<string>();

  const allFiles = await walkFiles(
    config.projectDir,
    config.include,
    config.exclude,
    diagnostics,
    'houdini-vue.config.ts',
  );
  const wanted =
    options.files === undefined
      ? allFiles
      : allFiles.filter((entry) => options.files?.includes(entry.relative));

  // Files and their `src` targets are read concurrently: extraction is I/O bound
  // and the per-file work below stays synchronous and ordered.
  const prepared = await Promise.all(wanted.map((entry) => prepareFile(entry, config)));

  const push = (document: RawDocument | undefined): void => {
    if (document === undefined) {
      return;
    }
    const key = `${document.relativePath}#${document.offset}#${document.name}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    documents.push(document);
  };

  for (const { entry, source: fileSource, readError, blockSources, diagnostics: fileDiagnostics } of prepared) {
    diagnostics.push(...fileDiagnostics);
    const extension = extname(entry.relative).toLowerCase();
    if (fileSource === undefined) {
      diagnostics.push(
        createDiagnostic({
          code: 'HV1011',
          severity: 'error',
          message: `${entry.relative}: cannot read the file: ${readError ?? 'unknown error'}`,
          location: { file: entry.relative, line: 1, column: 1, length: 1 },
        }),
      );
      continue;
    }
    const source = fileSource;

    if (extension === '.graphql' || extension === '.gql') {
      if (source.trim().length > 0) {
        push(
          documentFromCandidate(
            { text: source, offset: 0 },
            entry.absolute,
            entry.relative,
            source,
            'file',
            diagnostics,
          ),
        );
      }
      continue;
    }

    if (extension === '.vue') {
      let analysis: ReturnType<typeof analyzeVueSfc>;
      try {
        analysis = analyzeVueSfc(source, entry.absolute);
      } catch (error) {
        diagnostics.push(
          createDiagnostic({
            code: 'HV1011',
            severity: 'error',
            message: `${entry.relative}: ${errorMessage(error)}`,
            location: { file: entry.relative, line: 1, column: 1, length: 1 },
          }),
        );
        continue;
      }

      for (const block of analysis.scripts) {
        const target = resolveBlockSource(block, entry, source, config, blockSources, diagnostics);
        if (target === undefined) {
          continue;
        }
        const scanned = scanCode(
          target.content,
          target.file,
          target.relativePath,
          target.offset,
          target.source,
          block.lang,
        );
        diagnostics.push(...scanned.diagnostics);
        imports.push(...scanned.imports);
        importedNames.push(...scanned.importedNames);
        for (const candidate of scanned.candidates) {
          push(
            documentFromCandidate(
              candidate,
              target.file,
              target.relativePath,
              target.source,
              'script',
              diagnostics,
            ),
          );
        }
        for (const offset of scanned.unbound) {
          diagnostics.push(unboundTagDiagnostic(target.relativePath, target.source, offset));
        }
      }

      for (const block of analysis.customBlocks) {
        if (block.type !== 'gql') {
          continue;
        }
        if (block.src !== undefined) {
          const resolved = resolveBlockTarget(block.src, entry, source, block.offset, config, diagnostics);
          if (resolved === undefined) {
            continue;
          }
          const preparedBlock = blockSources.get(block.src);
          if (preparedBlock === undefined || 'error' in preparedBlock) {
            diagnostics.push(
              createDiagnostic({
                code: 'HV1011',
                severity: 'error',
                message: `<gql src="${block.src}"> cannot be read: ${preparedBlock?.error ?? 'unresolved'}`,
                location: locationAt(source, entry.relative, block.offset),
              }),
            );
            continue;
          }
          const content = preparedBlock.content;
          push(
            documentFromCandidate(
              { text: content, offset: 0 },
              resolved.absolute,
              resolved.relativePath,
              content,
              'gql-block',
              diagnostics,
              block.index,
            ),
          );
          continue;
        }
        if (block.content.trim().length === 0) {
          continue;
        }
        if (block.name === undefined) {
          diagnostics.push(
            createDiagnostic({
              code: 'HV1011',
              severity: 'error',
              message: `${entry.relative}: ${describeBlockFailure(block.content, block.attrs)}`,
              location: locationAt(source, entry.relative, block.offset),
            }),
          );
          continue;
        }
        push(
          documentFromCandidate(
            { text: block.content, offset: block.offset },
            entry.absolute,
            entry.relative,
            source,
            'gql-block',
            diagnostics,
            block.index,
          ),
        );
      }
      continue;
    }

    if (extension === '.ts' || extension === '.tsx' || extension === '.js' || extension === '.jsx') {
      const lang = extension === '.tsx' ? 'tsx' : extension === '.ts' ? 'ts' : 'jsx';
      const scanned = scanCode(source, entry.absolute, entry.relative, 0, source, lang);
      diagnostics.push(...scanned.diagnostics);
      imports.push(...scanned.imports);
      importedNames.push(...scanned.importedNames);
      for (const candidate of scanned.candidates) {
        push(
          documentFromCandidate(
            candidate,
            entry.absolute,
            entry.relative,
            source,
            'tag',
            diagnostics,
          ),
        );
      }
      for (const offset of scanned.unbound) {
        diagnostics.push(unboundTagDiagnostic(entry.relative, source, offset));
      }
    }
  }

  // HV1017: an imported `.gql` file that `include` does not match, or that has no document.
  for (const entry of imports) {
    const relativeTarget =
      entry.resolved === undefined ? entry.specifier : toPosix(relative(config.projectDir, entry.resolved));
    const lexical = relativeTarget.startsWith('..') || isAbsolute(relativeTarget);
    const included = !lexical && matchesAny(config.include, relativeTarget) && !matchesAny(config.exclude, relativeTarget);
    const hasDocument = documents.some((document) => document.relativePath === relativeTarget);
    if (included && hasDocument) {
      continue;
    }
    diagnostics.push(
      createDiagnostic({
        code: 'HV1017',
        severity: 'error',
        message: `${relativeTarget} is imported by ${entry.relativePath} but is not matched by include; add it to houdini-vue.config.ts.`,
        location: locationAt(entry.source, entry.relativePath, entry.offset),
      }),
    );
  }

  return {
    documents: documents.toSorted(
      (a, b) => a.relativePath.localeCompare(b.relativePath) || a.offset - b.offset,
    ),
    diagnostics,
    imports,
    importedNames: [...new Set(importedNames)],
    files: allFiles,
  };
}

function unboundTagDiagnostic(relativePath: string, source: string, offset: number): Diagnostic {
  return createDiagnostic({
    code: 'HV1011',
    severity: 'warning',
    message: `${relativePath}: a graphql\`…\` tag is not bound to an import from '$houdini-vue' and was ignored.`,
    location: locationAt(source, relativePath, offset),
    hint: "import { graphql } from '$houdini-vue'",
  });
}

interface BlockTarget {
  readonly file: string;
  readonly relativePath: string;
  readonly content: string;
  readonly source: string;
  readonly offset: number;
}

/** A file's text plus every `src` target it points at, read ahead of the scan. */
interface PreparedFile {
  readonly entry: DiscoveredFile;
  readonly source: string | undefined;
  readonly readError: string | undefined;
  readonly blockSources: ReadonlyMap<string, { readonly content: string } | { readonly error: string }>;
  readonly diagnostics: readonly Diagnostic[];
}

/** Reads one file and every `<script src>`/`<gql src>` target it references. */
async function prepareFile(entry: DiscoveredFile, config: ResolvedConfig): Promise<PreparedFile> {
  const diagnostics: Diagnostic[] = [];
  let source: string;
  try {
    source = await readFile(entry.absolute, 'utf8');
  } catch (error) {
    return {
      entry,
      source: undefined,
      readError: errorMessage(error),
      blockSources: new Map(),
      diagnostics,
    };
  }
  if (extname(entry.relative).toLowerCase() !== '.vue') {
    return { entry, source, readError: undefined, blockSources: new Map(), diagnostics };
  }

  let analysis: ReturnType<typeof analyzeVueSfc>;
  try {
    analysis = analyzeVueSfc(source, entry.absolute);
  } catch (error) {
    return {
      entry,
      source: undefined,
      readError: errorMessage(error),
      blockSources: new Map(),
      diagnostics,
    };
  }

  const targets = [
    ...analysis.scripts.flatMap((block) => (block.src === undefined ? [] : [block.src])),
    ...analysis.customBlocks.flatMap((block) => (block.src === undefined ? [] : [block.src])),
  ];
  const entries = await Promise.all(
    targets.map(async (src): Promise<readonly [string, { content: string } | { error: string }]> => {
      const resolved = resolveBlockTarget(src, entry, source, 0, config, diagnostics);
      if (resolved === undefined) {
        return [src, { error: 'resolves outside the project' }];
      }
      try {
        return [src, { content: await readFile(resolved.absolute, 'utf8') }];
      } catch (error) {
        return [src, { error: errorMessage(error) }];
      }
    }),
  );
  return { entry, source, readError: undefined, blockSources: new Map(entries), diagnostics };
}

function resolveBlockSource(
  block: SfcScriptBlock,
  entry: DiscoveredFile,
  source: string,
  config: ResolvedConfig,
  blockSources: ReadonlyMap<string, { readonly content: string } | { readonly error: string }>,
  diagnostics: Diagnostic[],
): BlockTarget | undefined {
  if (block.src === undefined) {
    return {
      file: entry.absolute,
      relativePath: entry.relative,
      content: block.content,
      source,
      offset: block.offset,
    };
  }
  const resolved = resolveBlockTarget(block.src, entry, source, block.offset, config, diagnostics);
  if (resolved === undefined) {
    return undefined;
  }
  const prepared = blockSources.get(block.src);
  if (prepared === undefined || 'error' in prepared) {
    diagnostics.push(
      createDiagnostic({
        code: 'HV1011',
        severity: 'error',
        message: `${entry.relative}: cannot read <script src="${block.src}">: ${prepared?.error ?? 'unresolved'}`,
        location: locationAt(source, entry.relative, block.offset),
      }),
    );
    return undefined;
  }
  return {
    file: resolved.absolute,
    relativePath: resolved.relativePath,
    content: prepared.content,
    source: prepared.content,
    offset: 0,
  };
}

function resolveBlockTarget(
  src: string,
  entry: DiscoveredFile,
  source: string,
  offset: number,
  config: ResolvedConfig,
  diagnostics: Diagnostic[],
): { readonly absolute: string; readonly relativePath: string } | undefined {
  const absolute = isAbsolute(src) ? src : resolve(dirname(entry.absolute), src);
  const relativePath = toPosix(relative(config.projectDir, absolute));
  if (relativePath.startsWith('..') || isAbsolute(relativePath)) {
    diagnostics.push(
      createDiagnostic({
        code: 'HV1011',
        severity: 'error',
        message: `${entry.relative}: src="${src}" resolves outside the project.`,
        location: locationAt(source, entry.relative, offset),
      }),
    );
    return undefined;
  }
  return { absolute, relativePath };
}

function describeBlockFailure(
  content: string,
  attrs: Readonly<Record<string, string | true>>,
): string {
  let count = 0;
  try {
    const ast = parseGraphQL(content);
    count = ast.definitions.filter(
      (definition) =>
        definition.kind === Kind.OPERATION_DEFINITION ||
        definition.kind === Kind.FRAGMENT_DEFINITION,
    ).length;
  } catch (error) {
    return `cannot parse the <gql> block: ${errorMessage(error)}`;
  }
  const declared = attrs['name'];
  const suffix = typeof declared === 'string' ? `, and the block declares name="${declared}"` : '';
  return `a <gql> block must contain exactly one operation or fragment, or declare \`name\`; found ${count}${suffix}.`;
}

/** True when `path` is matched by the project's `include` globs and not by `exclude`. */
export function isIncluded(config: ResolvedConfig, path: string): boolean {
  return matchesAny(config.include, path) && !matchesAny(config.exclude, path);
}
