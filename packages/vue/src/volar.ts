/**
 * Volar `VueLanguagePlugin` (`version: 2.1`) for `<fragment>`, `<fragment lang="graphql">`,
 * and `<fragment lang="gql">` Vue SFC custom blocks.
 *
 * Compatible with `@vue/language-core` v2 (`vue-tsc@2.x`) and v3 (`vue-tsc@3.x`) on
 * TypeScript 5.x/6.x with zero runtime dependencies. Injects virtual TypeScript declarations
 * referencing `$flamme/artifacts/<Name>` (`const <Name>`, `type <Name>$key`, `type <Name>$data`)
 * with Volar source mappings for go-to-definition and hover.
 */

/** Minimal structural slice of Volar's `CodeInformation` accepted by v2 and v3. */
export interface VolarCodeInformation {
  readonly navigation?: boolean | { readonly shouldRename?: () => boolean };
  readonly semantic?: boolean;
  readonly verification?: boolean;
  readonly completion?: boolean;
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
  readonly lang: string;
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

/** One GraphQL fragment definition extracted from a `<fragment>` SFC custom block. */
export interface ExtractedSfcFragment {
  readonly name: string;
  readonly blockName: string;
  readonly nameStart: number;
  readonly nameEnd: number;
}

interface NameToken {
  readonly value: string;
  readonly start: number;
  readonly end: number;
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

/** Returns `true` when `block` is a Flamme GraphQL `<fragment>` custom block. */
export function isGraphqlFragmentBlock(block: VolarCustomBlockLike): boolean {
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

class FragmentHeaderScanner {
  private readonly text: string;
  private pos = 0;

  constructor(text: string) {
    this.text = text;
  }

  scan(blockName: string): readonly ExtractedSfcFragment[] {
    const out: ExtractedSfcFragment[] = [];
    this.skipIgnored();
    while (this.pos < this.text.length) {
      const keyword = this.readName();
      if (keyword === undefined || keyword.value !== 'fragment') {
        return out;
      }
      const name = this.readName();
      if (name === undefined || name.value === 'on') {
        return out;
      }
      this.skipArguments();
      const onKeyword = this.readName();
      if (onKeyword === undefined || onKeyword.value !== 'on') {
        return out;
      }
      const typeCondition = this.readName();
      if (typeCondition === undefined) {
        return out;
      }
      this.skipDirectives();
      this.skipIgnored();
      if (this.pos >= this.text.length || this.text.charCodeAt(this.pos) !== 123) {
        return out;
      }
      out.push({
        name: name.value,
        blockName,
        nameStart: name.start,
        nameEnd: name.end,
      });
      this.skipBalanced(123, 125);
      this.skipIgnored();
    }
    return out;
  }

  private skipIgnored(): void {
    const text = this.text;
    const len = text.length;
    while (this.pos < len) {
      const ch = text.charCodeAt(this.pos);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 44 || ch === 0xfeff) {
        this.pos += 1;
        continue;
      }
      if (ch === 35) {
        while (
          this.pos < len &&
          text.charCodeAt(this.pos) !== 10 &&
          text.charCodeAt(this.pos) !== 13
        ) {
          this.pos += 1;
        }
        continue;
      }
      break;
    }
  }

  private readName(): NameToken | undefined {
    this.skipIgnored();
    const start = this.pos;
    const text = this.text;
    const len = text.length;
    if (start >= len) {
      return undefined;
    }
    const first = text.charCodeAt(start);
    if (!isNameStart(first)) {
      return undefined;
    }
    this.pos += 1;
    while (this.pos < len && isNameContinue(text.charCodeAt(this.pos))) {
      this.pos += 1;
    }
    return { value: text.slice(start, this.pos), start, end: this.pos };
  }

  private skipDirectives(): void {
    this.skipIgnored();
    while (this.pos < this.text.length && this.text.charCodeAt(this.pos) === 64) {
      this.pos += 1;
      if (this.readName() === undefined) {
        return;
      }
      this.skipArguments();
      this.skipIgnored();
    }
  }

  private skipArguments(): void {
    this.skipIgnored();
    if (this.pos < this.text.length && this.text.charCodeAt(this.pos) === 40) {
      this.skipBalanced(40, 41);
    }
  }

  private skipBalanced(open: number, close: number): void {
    const text = this.text;
    const len = text.length;
    let depth = 0;
    while (this.pos < len) {
      const ch = text.charCodeAt(this.pos);
      if (ch === 35) {
        while (
          this.pos < len &&
          text.charCodeAt(this.pos) !== 10 &&
          text.charCodeAt(this.pos) !== 13
        ) {
          this.pos += 1;
        }
        continue;
      }
      if (ch === 34) {
        this.skipString();
        continue;
      }
      this.pos += 1;
      if (ch === open) {
        depth += 1;
      } else if (ch === close) {
        depth -= 1;
        if (depth <= 0) {
          return;
        }
      }
    }
  }

  private skipString(): void {
    const text = this.text;
    const len = text.length;
    if (
      this.pos + 2 < len &&
      text.charCodeAt(this.pos + 1) === 34 &&
      text.charCodeAt(this.pos + 2) === 34
    ) {
      this.pos += 3;
      while (this.pos < len) {
        if (
          text.charCodeAt(this.pos) === 92 &&
          this.pos + 3 < len &&
          text.charCodeAt(this.pos + 1) === 34 &&
          text.charCodeAt(this.pos + 2) === 34 &&
          text.charCodeAt(this.pos + 3) === 34
        ) {
          this.pos += 4;
          continue;
        }
        if (
          this.pos + 2 < len &&
          text.charCodeAt(this.pos) === 34 &&
          text.charCodeAt(this.pos + 1) === 34 &&
          text.charCodeAt(this.pos + 2) === 34
        ) {
          this.pos += 3;
          return;
        }
        this.pos += 1;
      }
      return;
    }
    this.pos += 1;
    while (this.pos < len) {
      const ch = text.charCodeAt(this.pos);
      this.pos += 1;
      if (ch === 92) {
        if (this.pos < len) {
          this.pos += 1;
        }
        continue;
      }
      if (ch === 34 || ch === 10 || ch === 13) {
        return;
      }
    }
  }
}

/** Extracts all unique GraphQL fragment definitions across an SFC's `<fragment>` custom blocks. */
export function extractSfcFragments(sfc: VolarSfcLike): readonly ExtractedSfcFragment[] {
  const out: ExtractedSfcFragment[] = [];
  const seen = new Set<string>();
  for (const block of sfc.customBlocks) {
    if (!isGraphqlFragmentBlock(block) || block.content.trim().length === 0) {
      continue;
    }
    for (const fragment of new FragmentHeaderScanner(block.content).scan(block.name)) {
      if (seen.has(fragment.name)) {
        continue;
      }
      seen.add(fragment.name);
      out.push(fragment);
    }
  }
  return out;
}

/** Finds the insertion offset after leading triple-slash reference directives in `content`. */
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

/** Builds mapped virtual TypeScript declaration segments for extracted SFC fragments. */
export function buildFragmentDeclarationSegments(
  fragments: readonly ExtractedSfcFragment[],
): VolarCodeSegment[] {
  const segments: VolarCodeSegment[] = [];
  for (const fragment of fragments) {
    const specifier = JSON.stringify(`$flamme/artifacts/${fragment.name}`);
    segments.push(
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
  return segments;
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
    const injected = buildFragmentDeclarationSegments(fragments);
    const insertAt = findInsertionIndex(embeddedFile.content);
    embeddedFile.content.splice(insertAt, 0, ...injected);
  },
});

export default flammeVolarPlugin;
