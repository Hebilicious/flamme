/**
 * Volar `VueLanguagePlugin` (`version: 2.1`) for `<fragment>`, `<fragment lang="graphql">`,
 * and `<fragment lang="gql">` Vue SFC custom blocks.
 *
 * Compatible with `@vue/language-core` v2 (`vue-tsc@2.x`) and v3 (`vue-tsc@3.x`) on
 * TypeScript 5.x/6.x with zero runtime dependencies. Injects virtual TypeScript declarations
 * referencing `$flamme/artifacts/<Name>` (`const <Name>`, `type <Name>$key`, `type <Name>$data`)
 * with Volar source mappings for go-to-definition, hover, and missing-artifact verification.
 */

/** Minimal structural slice of Volar's `CodeInformation` accepted by v2 and v3. */
export interface VolarCodeInformation {
  readonly navigation?: boolean | { readonly shouldRename?: () => boolean };
  readonly semantic?: boolean;
  readonly verification?: boolean;
}

/** One plain or source-mapped segment inside Volar's `VueEmbeddedCode.content`. */
export type VolarCodeSegment = string | [string, string | undefined, number, VolarCodeInformation];

/** Minimal structural slice of Volar's custom block (`SfcBlock` in v2, `IRCustomBlock` in v3). */
export interface VolarCustomBlockLike {
  readonly name: string;
  readonly type: string;
  readonly lang: string;
  readonly content: string;
  readonly attrs?: Readonly<Record<string, string | true>>;
}

/** Minimal structural slice of Volar's parsed SFC (`Sfc` in v2, `IR` in v3). */
export interface VolarSfcLike {
  readonly customBlocks: readonly VolarCustomBlockLike[];
}

/** Minimal structural slice of Volar's `VueEmbeddedCode`. */
export interface VolarEmbeddedFileLike {
  readonly id: string;
  content: VolarCodeSegment[];
}

/** Return shape of a Volar `version: 2.1` `VueLanguagePlugin`. */
export interface VolarLanguagePluginInstance {
  readonly version: 2.1;
  readonly name: string;
  readonly order: number;
  requiredCompilerOptions: string[];
  resolveEmbeddedCode(
    fileName: string,
    sfc: VolarSfcLike,
    embeddedFile: VolarEmbeddedFileLike,
  ): void;
}

/** Factory signature loaded by `@vue/language-core` from `vueCompilerOptions.plugins`. */
export type FlammeVolarPlugin = (ctx?: unknown) => VolarLanguagePluginInstance;

interface ExtractedSfcFragment {
  readonly name: string;
  readonly blockName: string;
  readonly nameStart: number;
}

const SCRIPT_TS_EMBEDDED_ID = /^script_tsx?$/u;
const LEADING_REFERENCE_DIRECTIVES = /^\s*(?:\/\/\/[^\n]*\r?\n\s*)+$/u;

const NAV_AND_SEMANTIC: VolarCodeInformation = {
  navigation: { shouldRename: () => false },
  semantic: true,
};

const NAV_ONLY: VolarCodeInformation = {
  navigation: { shouldRename: () => false },
};

const VERIFICATION_ONLY: VolarCodeInformation = {
  verification: true,
};

function isNameStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function isNameContinue(code: number): boolean {
  return isNameStart(code) || (code >= 48 && code <= 57);
}

function isGraphqlFragmentBlock(block: VolarCustomBlockLike): boolean {
  if (block.type !== 'fragment') {
    return false;
  }
  if (block.attrs !== undefined) {
    if (!Object.hasOwn(block.attrs, 'lang')) {
      return true;
    }
    const rawLang = block.attrs['lang'];
    if (typeof rawLang !== 'string') {
      return true;
    }
    const normalized = rawLang.trim().toLowerCase();
    return normalized === '' || normalized === 'graphql' || normalized === 'gql';
  }
  const fallback = block.lang.trim().toLowerCase();
  return fallback === '' || fallback === 'graphql' || fallback === 'gql';
}

function skipLineComment(text: string, pos: number): number {
  let i = pos;
  while (i < text.length && text.charCodeAt(i) !== 10 && text.charCodeAt(i) !== 13) {
    i += 1;
  }
  return i;
}

function skipGraphqlIgnored(text: string, pos: number): number {
  let i = pos;
  while (i < text.length) {
    const ch = text.charCodeAt(i);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 44 || ch === 0xfeff) {
      i += 1;
      continue;
    }
    if (ch === 35) {
      i = skipLineComment(text, i);
      continue;
    }
    break;
  }
  return i;
}

function skipGraphqlString(text: string, pos: number): number {
  if (text.startsWith('"""', pos)) {
    let i = pos + 3;
    while (i < text.length) {
      if (text.startsWith('\\"""', i)) {
        i += 4;
        continue;
      }
      if (text.startsWith('"""', i)) {
        return i + 3;
      }
      i += 1;
    }
    return i;
  }
  let i = pos + 1;
  while (i < text.length) {
    const ch = text.charCodeAt(i);
    i += 1;
    if (ch === 92) {
      if (i < text.length) {
        i += 1;
      }
      continue;
    }
    if (ch === 34 || ch === 10 || ch === 13) {
      return i;
    }
  }
  return i;
}

function skipGraphqlBalanced(text: string, pos: number, open: number, close: number): number {
  let i = pos;
  let depth = 0;
  while (i < text.length) {
    const ch = text.charCodeAt(i);
    if (ch === 35) {
      i = skipLineComment(text, i);
      continue;
    }
    if (ch === 34) {
      i = skipGraphqlString(text, i);
      continue;
    }
    i += 1;
    if (ch === open) {
      depth += 1;
    } else if (ch === close) {
      depth -= 1;
      if (depth <= 0) {
        return i;
      }
    }
  }
  return i;
}

function readGraphqlName(
  text: string,
  pos: number,
): { readonly value: string; readonly start: number; readonly next: number } | undefined {
  const start = skipGraphqlIgnored(text, pos);
  if (start >= text.length || !isNameStart(text.charCodeAt(start))) {
    return undefined;
  }
  let end = start + 1;
  while (end < text.length && isNameContinue(text.charCodeAt(end))) {
    end += 1;
  }
  return { value: text.slice(start, end), start, next: end };
}

function scanFragmentHeaders(text: string, blockName: string): readonly ExtractedSfcFragment[] {
  const out: ExtractedSfcFragment[] = [];
  let pos = skipGraphqlIgnored(text, 0);
  while (pos < text.length) {
    const keyword = readGraphqlName(text, pos);
    if (keyword?.value !== 'fragment') {
      return out;
    }
    const name = readGraphqlName(text, keyword.next);
    if (name === undefined || name.value === 'on') {
      return out;
    }
    pos = skipGraphqlIgnored(text, name.next);
    if (pos < text.length && text.charCodeAt(pos) === 40) {
      pos = skipGraphqlBalanced(text, pos, 40, 41);
    }
    const onKeyword = readGraphqlName(text, pos);
    if (onKeyword?.value !== 'on') {
      return out;
    }
    const typeCondition = readGraphqlName(text, onKeyword.next);
    if (typeCondition === undefined) {
      return out;
    }
    pos = skipGraphqlIgnored(text, typeCondition.next);
    while (pos < text.length && text.charCodeAt(pos) === 64) {
      const directive = readGraphqlName(text, pos + 1);
      if (directive === undefined) {
        break;
      }
      pos = skipGraphqlIgnored(text, directive.next);
      if (pos < text.length && text.charCodeAt(pos) === 40) {
        pos = skipGraphqlBalanced(text, pos, 40, 41);
      }
      pos = skipGraphqlIgnored(text, pos);
    }
    if (pos >= text.length || text.charCodeAt(pos) !== 123) {
      return out;
    }
    out.push({ name: name.value, blockName, nameStart: name.start });
    pos = skipGraphqlIgnored(text, skipGraphqlBalanced(text, pos, 123, 125));
  }
  return out;
}

function extractSfcFragments(sfc: VolarSfcLike): readonly ExtractedSfcFragment[] {
  const out: ExtractedSfcFragment[] = [];
  const seen = new Set<string>();
  for (const block of sfc.customBlocks) {
    if (!isGraphqlFragmentBlock(block) || block.content.trim().length === 0) {
      continue;
    }
    for (const fragment of scanFragmentHeaders(block.content, block.name)) {
      if (seen.has(fragment.name)) {
        continue;
      }
      seen.add(fragment.name);
      out.push(fragment);
    }
  }
  return out;
}

function findInsertionIndex(content: readonly VolarCodeSegment[]): number {
  let index = 0;
  while (index < content.length) {
    const segment = content[index];
    if (typeof segment === 'string' && LEADING_REFERENCE_DIRECTIVES.test(segment)) {
      index += 1;
      continue;
    }
    break;
  }
  return index;
}

/**
 * Volar `VueLanguagePlugin` factory (`version: 2.1`) that declares `<fragment>` GraphQL
 * artifact bindings (`const <Name>`, `type <Name>$key`, `type <Name>$data`) inside Vue SFC
 * virtual TypeScript modules.
 */
export const flammeVolarPlugin: FlammeVolarPlugin = () => ({
  version: 2.1,
  name: '@flamme-graphql/vue/volar',
  order: 10,
  requiredCompilerOptions: [],
  resolveEmbeddedCode(_fileName, sfc, embeddedFile) {
    if (!SCRIPT_TS_EMBEDDED_ID.test(embeddedFile.id)) {
      return;
    }
    const fragments = extractSfcFragments(sfc);
    if (fragments.length === 0) {
      return;
    }
    const injected: VolarCodeSegment[] = [];
    for (const fragment of fragments) {
      const specifier = JSON.stringify(`$flamme/artifacts/${fragment.name}`);
      injected.push(
        'declare const ',
        [fragment.name, fragment.blockName, fragment.nameStart, NAV_AND_SEMANTIC],
        ': typeof import(',
        [specifier, fragment.blockName, fragment.nameStart, VERIFICATION_ONLY],
        ').default;\n',
        'export type ',
        [fragment.name, fragment.blockName, fragment.nameStart, NAV_ONLY],
        `$key = import(${specifier}).${fragment.name}$key;\n`,
        'export type ',
        [fragment.name, fragment.blockName, fragment.nameStart, NAV_ONLY],
        `$data = import(${specifier}).${fragment.name}$data;\n`,
      );
    }
    embeddedFile.content.splice(findInsertionIndex(embeddedFile.content), 0, ...injected);
  },
});

export default flammeVolarPlugin;
