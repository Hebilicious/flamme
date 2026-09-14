/**
 * Composing hand-written route records with the generated filesystem table.
 *
 * `src/pages/**` is the route table for most apps, and `$flamme/routes` carries it as a flat list of
 * {@link FlammeRoute}s. A project that needs one route the file tree cannot express (a legacy URL, a
 * redirect alias) passes it to `createFlammeRouter` as a hand-written record in the `handwritten`
 * option; this module merges the two flat tables, and `defineFlammeRoutes` nests the result.
 *
 * The rules, and what each one is for:
 *
 * - **`name` decides identity.** A hand-written record whose `name` matches a generated record
 *   **replaces** it, in the generated record's own slot. That is deliberate: taking a filesystem
 *   route over is spelled by naming it, and the generated record's children (the records that nest
 *   under it by `parent`) keep nesting under the replacement.
 * - **`parent` nests.** A hand-written record may nest under a generated record (or under another
 *   hand-written one) by naming it. A `parent` no record declares is `FLM4016`, not a dropped route.
 * - **`path` is unique.** vue-router matches the first record that fits and never reports the loser,
 *   so a hand-written path a different record already owns is `FLM4017`. The record that *replaces*
 *   a generated one may keep that record's path: same name, same route, new definition.
 * - **`path: ''` is a child.** A pathless record renders at its parent's URL, which is exactly what a
 *   route group (`(name)/+page.vue`) emits. Empty paths are exempt from the collision rule, because
 *   any number of pathless children may share one parent path.
 * - **Order.** Generated records keep the generated order (a replacement included); hand-written
 *   records that declare a new name are appended after them, in the order they were given. Sibling
 *   order is stable and predictable rather than interleaved.
 *
 * One name per record is also the rule *within* the hand-written list: two records with one `name`
 * would silently drop the first, so that is `FLM4018`.
 */

import type { FlammeRoute } from './define.js';

/**
 * The generated table with the hand-written records composed into it.
 *
 * ```ts
 * const routes = composeFlammeRoutes(records, [
 *   { name: 'legacy', path: '/pokemon/:id', parent: '+layout', meta: { flamme: 'page' }, redirect: … },
 * ])
 * ```
 *
 * Throws when a hand-written record cannot be placed: an unknown `parent` (`FLM4016`), a `path`
 * another record owns (`FLM4017`), or a duplicated hand-written `name` (`FLM4018`). `generated` may
 * be empty: hand-written records alone are a route table, which is what a project with no
 * `src/pages` has.
 */
export function composeFlammeRoutes(
  generated: readonly FlammeRoute[],
  handwritten: readonly FlammeRoute[],
): readonly FlammeRoute[] {
  if (handwritten.length === 0) {
    // the common case, and the one that must stay allocation-free: an app with no hand-written route
    // installs exactly the generated table
    return generated;
  }

  const replacements = new Map<string, FlammeRoute>();
  for (const route of handwritten) {
    if (replacements.has(route.name)) {
      throw new Error(
        `Two hand-written routes are named "${route.name}" (FLM4018). A record's \`name\` is what ` +
          'the composed table replaces a generated record by and what a `parent` points at, so it ' +
          'has to be unique: rename one of the two.',
      );
    }
    replacements.set(route.name, route);
  }

  // every name the composed table declares: the generated records plus the hand-written ones, which
  // is also the set a `parent` may point at
  const declared = new Set<string>(generated.map((route) => route.name));
  for (const name of replacements.keys()) {
    declared.add(name);
  }
  for (const route of handwritten) {
    if (route.parent !== undefined && !declared.has(route.parent)) {
      throw new Error(
        `The hand-written route "${route.name}" nests under "${route.parent}", which neither the ` +
          'generated table nor the hand-written records declare (FLM4016). Name a record that ' +
          'exists, or drop `parent` to add the record at the top level.',
      );
    }
  }

  // the path each record owns, with the name that owns it, so the diagnostic can name both sides.
  // Empty paths are skipped here: they are the pathless-child convention, and many may share one.
  const generatedNames = new Set(generated.map((route) => route.name));
  const byPath = new Map<string, FlammeRoute>();
  for (const route of generated) {
    if (route.path !== '') {
      byPath.set(route.path, route);
    }
  }
  for (const route of handwritten) {
    if (route.path === '') {
      continue;
    }
    const owner = byPath.get(route.path);
    if (owner !== undefined && owner.name !== route.name) {
      const from = generatedNames.has(owner.name)
        ? 'the generated route'
        : 'the hand-written route';
      throw new Error(
        `The hand-written route "${route.name}" declares the path "${route.path}", which ${from} ` +
          `"${owner.name}" already owns (FLM4017). Two records with one path make the later one ` +
          'unreachable: give the hand-written record a path of its own, nest it under ' +
          `"${owner.name}" with \`path: ''\`, or claim "${owner.name}" as its \`name\` to take that ` +
          'record over deliberately.',
      );
    }
    byPath.set(route.path, route);
  }

  const composed = generated.map((route) => replacements.get(route.name) ?? route);
  for (const route of handwritten) {
    if (!generatedNames.has(route.name)) {
      composed.push(route);
    }
  }
  return composed;
}
