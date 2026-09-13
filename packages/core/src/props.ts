/**
 * The generated prop-descriptor module (`props.ts`, §3.6, §8.9): one runtime prop declaration per
 * fragment, carrying the generated `$key` type through Vue's `PropType` **and** a real `validator`.
 *
 * Why the module exists at all: an SFC's `<script setup>` is compiled by `@vue/compiler-sfc` (or
 * Vize), which erases a type argument without evaluating it. `defineProps<{ species: SpriteInfo$key
 * }>()` therefore compiles to the descriptor the compiler can infer, `{ type: Object }`, and no
 * runtime check can ride along. A *runtime* declaration can carry one, so the compiler writes one
 * here. `vue-tsc` still checks the type-only form, and both forms are supported.
 *
 * The emitted module is framework-specific by design (it names `vue`); the rest of the generated
 * tree stays framework-agnostic. It is emitted but deliberately **not** re-exported from `index.ts`,
 * so importing `$flamme` does not pull a `vue` type dependency into a project that never uses it.
 * Users import it as `import { SpriteInfoProp } from '$flamme/props'`.
 */

import { GENERATED_BANNER } from './emit.js';
import { compareNames } from './naming.js';

/**
 * One fragment the descriptor module covers. `rootType` is the GraphQL type the fragment is on; its
 * lower-camel form is the prop name the generated descriptor uses (`Species` → `species`), which is
 * what a parent already calls the object it hands down.
 */
export interface FragmentPropSpec {
  readonly name: string;
  readonly rootType: string;
}

/** Options for {@link emitPropsModule}. */
export interface EmitPropsOptions {
  /**
   * The module a fragment's `$key` type is imported from. Defaults to the generated tree's own
   * artifact path, `./artifacts/<Name>`; fragments that resolve to the same module share one
   * `import type` line.
   */
  readonly artifactModule?: (name: string) => string;
}

/**
 * The prop name a fragment's descriptor is keyed under: the lower-camel of its root type.
 *
 * A prop receives the object the fragment selects *from*, so the root type names it independently of
 * which fragment is used, and every fragment on `Species` yields `species`. A component that wants a
 * different name uses the value form, `defineProps({ sprite: SpriteInfoProp.species })`.
 */
export function fragmentPropName(rootType: string): string {
  return `${rootType.slice(0, 1).toLowerCase()}${rootType.slice(1)}`;
}

/**
 * The module JSDoc. It is emitted verbatim, so it lives here as data rather than as a template
 * literal with escaped backticks. It states the one thing that cannot be fixed (the SFC compiler
 * erases a type argument, so a type argument can never carry a validator) and the two directive
 * decisions the validator makes (`@when` still validates, `@mask_disable` does not).
 */
const MODULE_DOC: readonly string[] = [
  '/**',
  " * Runtime prop descriptors for this project's fragments, and the validators they carry.",
  ' *',
  ' * A type argument alone cannot carry a runtime validator: the SFC compiler (`@vue/compiler-sfc`, or',
  ' * Vize) erases `defineProps<{ species: SpriteInfo$key }>()` without evaluating the type, so the',
  " * compiled component's only check is Vue's inferred `{ type: Object }`. That is a Vue compiler",
  ' * property, not a Flamme limitation, and the same call is still type-checked by `vue-tsc`.',
  ' *',
  ' * These descriptors are the runtime-honest path: `defineProps(SpriteInfoProp)` runs the real',
  ' * `validator` on every incoming value, while `Object as PropType<SpriteInfo$key>` keeps the',
  ' * vue-tsc checking the type-only form had.',
  ' *',
  ' * A value validates when it is a non-null object whose ` $fragments` marker holds a',
  " * `{ parent, variables }` reference under the fragment's own name. That accepts a masked value read",
  ' * from the cache and a loading frame (a frame keeps its references), and rejects `null`, a plain',
  ' * object with the right field names, and a marker for a different fragment.',
  ' *',
  ' * Two directive cases are deliberate:',
  ' *',
  ' * - `@when`/`@when_not` on a spread never removes the reference: the read writes the marker whether',
  " *   or not the condition holds, and only the spread's *fields* are conditional. An excluded spread",
  ' *   therefore still validates; the child read reports `partial: true` with the fields absent.',
  " * - `@mask_disable` writes no marker at all, because the spread is inlined as the parent's own",
  " *   fields. Such a value does not validate, and the generated `$key` type rejects it too: a child",
  " *   that wants the inlined data takes the parent's own type (`$unmasked`), not a `$key`.",
  ' *',
  " * Only each fragment's own marker entry is required. The transitive entries its `$key` also names",
  ' * are written by the same read into the same marker object, so re-checking them adds no signal.',
  ' *',
  " * Queries get no descriptor: a query result carries no ` $fragments` marker, so a validator could",
  " * only repeat Vue's `Object` check. Spread a fragment in the query and hand the child that `$key`.",
  ' */',
];

/** One fragment's validator and descriptor, in the layout the golden files pin. */
function fragmentBlock(fragment: FragmentPropSpec): readonly string[] {
  const { name, rootType } = fragment;
  const prop = fragmentPropName(rootType);
  return [
    '',
    '/**',
    ` * The runtime validator behind \`${name}Prop\`: \`true\` when \`value\` carries a real \`${name}\``,
    ' * reference, meaning a ` $fragments` entry for this fragment that is a `{ parent, variables }`',
    ' * reference. Call it directly when a hand-written parent needs the check before handing a value over.',
    ' */',
    `export function is${name}Key(value: unknown): value is ${name}$key {`,
    `  return hasFragment(value, '${name}')`,
    '}',
    '',
    '/**',
    ` * The \`${prop}\` prop (the root type \`${rootType}\` of this fragment, lower-camel), ready for`,
    ` * \`defineProps(${name}Prop)\`. For a differently named prop use the value form`,
    ` * (\`defineProps({ ${prop}: ${name}Prop.${prop} })\`); for a nullable prop use the type-only`,
    ` * \`defineProps<{ ${prop}: ${name}$key | null }>()\` form.`,
    ' */',
    `export const ${name}Prop = {`,
    `  ${prop}: {`,
    `    type: Object as PropType<${name}$key>,`,
    '    required: true,',
    `    validator: is${name}Key,`,
    '  },',
    '} as const',
  ];
}

/**
 * The `props.ts` module: one `is<Name>Key` validator and one `<Name>Prop` descriptor per fragment,
 * sorted by fragment name so the bytes are independent of the extraction order.
 */
export function emitPropsModule(
  fragments: readonly FragmentPropSpec[],
  options: EmitPropsOptions = {},
): string {
  const artifactModule = options.artifactModule ?? ((name: string) => `./artifacts/${name}`);
  const sorted = [...fragments].toSorted((a, b) => compareNames(a.name, b.name));
  const lines: string[] = [GENERATED_BANNER, '', ...MODULE_DOC];
  if (sorted.length === 0) {
    lines.push('', '// This project declares no fragments, so there are no prop descriptors to emit.');
    return `${lines.join('\n')}\n`;
  }

  // One `import type` per artifact module; fragments sharing a module share the line.
  const modules = new Map<string, string[]>();
  for (const fragment of sorted) {
    const path = artifactModule(fragment.name);
    const names = modules.get(path) ?? [];
    names.push(`${fragment.name}$key`);
    modules.set(path, names);
  }
  lines.push(
    '',
    "import type { PropType } from 'vue'",
    '',
    "import { hasFragment } from '@flamme/runtime'",
  );
  for (const [path, names] of modules) {
    lines.push(`import type { ${names.toSorted(compareNames).join(', ')} } from '${path}'`);
  }
  for (const fragment of sorted) {
    lines.push(...fragmentBlock(fragment));
  }
  return `${lines.join('\n')}\n`;
}
