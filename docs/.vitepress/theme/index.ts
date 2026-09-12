/**
 * The site's VitePress theme: the default theme, restyled.
 *
 * There is no bespoke layout here on purpose. The old hand-written site's look is a token set
 * (warm paper and ink, a burnished orange accent with a teal counter-accent, a 1.2 type scale, a
 * 72ch measure on prose only) plus a handful of components the docs actually use. The tokens are
 * re-declared as `--vp-*` overrides in `custom.css`, so every VitePress surface (nav, sidebar,
 * outline, pager, search, appearance switch) inherits the palette without being rewritten.
 *
 * `FlammmeSwitch` is the one piece of behaviour that is not the default theme: the per-page
 * syntax switch. Its markup is emitted by `plugins/switch.mjs` during the build, and the
 * component only re-applies the stored reading style; the listeners live in `client.ts`. It is
 * mounted through the layout's `layout-bottom` slot, which is what makes it run once per page
 * after the built markup exists and again after every client-side navigation.
 */

import { h } from 'vue';
import DefaultTheme from 'vitepress/theme';
import FlammeSwitch from './FlammeSwitch.vue';
import { enhanceSite } from './client';
import './custom.css';
import './styles.css';
import './switch.css';

export default {
  extends: DefaultTheme,
  Layout() {
    return h(DefaultTheme.Layout, null, {
      // Rendered after the page content on every layout, including the home page.
      'layout-bottom': () => h(FlammeSwitch),
    });
  },
  enhanceApp({ app }) {
    app.component('FlammeSwitch', FlammeSwitch);
    // Copy buttons and the syntax switch live in the built HTML and need one delegated
    // listener each. Registered on the client only; during SSR there is nothing to bind to.
    if (typeof window !== 'undefined') enhanceSite();
  },
};
