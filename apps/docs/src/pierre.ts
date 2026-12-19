/**
 * Browser and SSR syntax highlighting through `@pierre/highlights`.
 *
 * Uses the lightweight per-language WASM modules (`graphql`, `typescript`, `vue`, `json`) so
 * interactive studios share the exact same Pierre highlighting engine and dual themes
 * (`pierreLight` / `pierreDark`) as build-time markdown blocks without shipping all 200 languages.
 */

import { createHighlighter, type RegisteredHighlighter } from '@pierre/highlights/core';
import graphqlLang from '@pierre/highlights/langs/graphql';
import jsonLang from '@pierre/highlights/langs/json';
import typescriptLang from '@pierre/highlights/langs/typescript';
import vueLang from '@pierre/highlights/langs/vue';
import { pierreDark, pierreLight } from '@pierre/highlights/themes';

/** Supported studio code languages. */
export type StudioLang = 'graphql' | 'typescript' | 'vue' | 'json';

const decoder = new TextDecoder();
let instance: RegisteredHighlighter | null = null;
let loading: Promise<RegisteredHighlighter> | null = null;

/** Initializes the lightweight Pierre highlighter once and caches the instance. */
export function loadPierreHighlighter(): Promise<RegisteredHighlighter> {
  if (instance !== null) return Promise.resolve(instance);
  loading ??= createHighlighter({
    langs: [graphqlLang, typescriptLang, vueLang, jsonLang],
    themes: [pierreLight, pierreDark],
  }).then((ready) => {
    instance = ready;
    return ready;
  });
  return loading;
}

/** Synchronously returns the cached highlighter when already initialized, or `null`. */
export function pierreHighlighterSync(): RegisteredHighlighter | null {
  return instance;
}

/** Highlights one studio snippet with Pierre's dual light/dark CSS-variable output. */
export function renderPierreHtml(
  highlighter: RegisteredHighlighter,
  source: string,
  lang: StudioLang,
): string {
  return decoder.decode(
    highlighter.codeToHtml(source, {
      lang,
      themes: { light: pierreLight, dark: pierreDark },
      defaultColor: false,
    }),
  );
}
