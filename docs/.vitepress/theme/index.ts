/**
 * The site's VitePress theme: the default theme, restyled.
 *
 * There is no bespoke layout here on purpose. The old hand-written site's look is a token set
 * (warm paper and ink, a burnished orange accent with a teal counter-accent, a 1.2 type scale, a
 * 72ch measure on prose only) plus a handful of components the docs actually use. The tokens are
 * re-declared as `--vp-*` overrides in `custom.css`, so every VitePress surface (nav, sidebar,
 * outline, pager, search, appearance switch) inherits the palette without being rewritten.
 *
 * `FlammeSwitch` is the one piece of behaviour that is not the default theme: the site-wide syntax
 * switch. The example panels are emitted by `plugins/switch.mjs` during the build; the control is
 * the component, mounted in the nav bar (and again in the mobile menu, which is the only place the
 * nav bar's content is not visible). It re-applies the stored reading style after every mount and
 * every client-side navigation, and Vue binds its clicks.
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
      // The control sits in the nav bar, after the search box and the appearance switch. The
      // second mount is the mobile menu's copy: the nav bar's own content column is cramped on a
      // phone, so the same component appears in the screen menu with the short labels.
      'nav-bar-content-after': () => h(FlammeSwitch),
      'nav-screen-content-after': () => h(FlammeSwitch),
    });
  },
  enhanceApp({ app }) {
    app.component('FlammeSwitch', FlammeSwitch);
    // The copy buttons live in the built HTML and need one delegated listener. Registered on the
    // client only; during SSR there is nothing to bind to.
    if (typeof window !== 'undefined') enhanceSite();
  },
};
