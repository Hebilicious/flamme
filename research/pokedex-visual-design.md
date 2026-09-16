# Houdini Pokédex + pokedex.org: visual design reference

Research date: 2026-09-16. All artifacts copied to `research/visual/` in this repo.

---

## 0. Headline correction

There is no `houdini-pokedex` directory in the Houdini repo, and the directory that *was* removed
from `HoudiniGraphql/houdini` is not the Pokédex. The archived
`github.com/HoudiniGraphql/houdini/tree/main/example` at 2022-06-06 is a **SvelteKit todo-list
example** (`schema/`, `src/`, `static/`, `api.cjs`, `README.md` = "This is an example houdini
project built with SvelteKit"). Commit `73f713c` in the Houdini repo is
`📦 Release latest versions (#1748)`, a changeset-only release commit; its message and file list
contain nothing about an example.

The Pokédex app that the docs, the tutorial and every screenshot refer to exists in **three
places**, all of which I recovered in full:

| # | Where | Stack | What it is |
|---|-------|-------|-----------|
| A | [`HoudiniGraphql/example-react-pokedex`](https://github.com/HoudiniGraphql/example-react-pokedex) | React 18 + Vite + houdini 1.2.0-react.1 + `react-feather` | The standalone React port. **This is the canonical "houdini-pokedex" example.** Complete source alive on `main`. |
| B | [`HoudiniGraphql/intro`](https://github.com/HoudiniGraphql/intro) branches `svelte`, `svelte-final`, `react`, `react-final` | SvelteKit / React, Svelte 5 runes in `svelte-final` | The tutorial app that `npx degit houdinigraphql/intro#svelte hello-houdini` installs. Same design, per-component `<style>` blocks instead of global CSS. Branch `final` no longer exists (README is stale). |
| C | `HoudiniGraphql/houdini` → `site/src/components/pokedex/*` at commits `d92bfc02e8` … `77603c2ec8` | Svelte + `feather-icons` | The docs-site embedded demo. Removed 2026-06-08 by `77603c2ec8` ("migrate docs"). Same design, plus a shimmering `LoadingState` skeleton. |

Live deployments:

- **`https://houdini-intro.pages.dev/` is up and working right now** (verified, screenshotted). It serves the Svelte build and matches the design exactly. This is your best living reference: open it, resize, click.
- `https://pokedex-gray-two.vercel.app/` is listed as the `intro` repo homepage but the domain has been **taken over by an unrelated app** (dark-mode toggle, Portuguese "Pesquisar Pokémon"). Do not use it.

`https://www.pokedex.org/` is also live and matches its source.

---

## 1. Source URLs

### Houdini Pokédex, primary sources (all returned HTTP 200)

```
https://github.com/HoudiniGraphql/example-react-pokedex
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/static/style.css
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/static/colors.css
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/static/elements.css
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/App.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/index.html
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/package.json
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/components/Container.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/components/Sprite.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/components/Display.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/components/SpeciesPreview.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/components/SpeciesPreviewPlaceholder.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/components/SpeciesPreviewNumber.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/components/FavoritesContainer.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/components/FavoritePreview.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/components/MoveDisplay.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/components/UpButton.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/components/DownButton.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/components/Icon.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/router/Router.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/src/router/Link.tsx
https://raw.githubusercontent.com/HoudiniGraphql/example-react-pokedex/main/server/schema.graphql
```

Svelte variant (`HoudiniGraphql/intro` @ `svelte-final` = `146d8ea5`):

```
https://raw.githubusercontent.com/HoudiniGraphql/intro/svelte-final/static/styles/colors.css
https://raw.githubusercontent.com/HoudiniGraphql/intro/svelte-final/static/styles/elements.css
https://raw.githubusercontent.com/HoudiniGraphql/intro/svelte-final/src/components/Container.svelte   # 8.8 KB, all shell CSS inline
https://raw.githubusercontent.com/HoudiniGraphql/intro/svelte-final/src/components/Sprite.svelte
https://raw.githubusercontent.com/HoudiniGraphql/intro/svelte-final/src/components/MoveDisplay.svelte
https://raw.githubusercontent.com/HoudiniGraphql/intro/svelte-final/src/components/FavoritesContainer.svelte
https://raw.githubusercontent.com/HoudiniGraphql/intro/svelte-final/src/components/Shimmer.svelte
```

Docs-site component (`HoudiniGraphql/houdini` @ `d92bfc02e8`):

```
https://raw.githubusercontent.com/HoudiniGraphql/houdini/d92bfc02e8/site/static/styles/pokedex.css
https://raw.githubusercontent.com/HoudiniGraphql/houdini/d92bfc02e8/site/src/components/pokedex/Case.svelte
https://raw.githubusercontent.com/HoudiniGraphql/houdini/d92bfc02e8/site/src/components/pokedex/Display.svelte
https://raw.githubusercontent.com/HoudiniGraphql/houdini/d92bfc02e8/site/src/components/pokedex/Sprite.svelte
https://raw.githubusercontent.com/HoudiniGraphql/houdini/d92bfc02e8/site/src/components/pokedex/Number.svelte
https://raw.githubusercontent.com/HoudiniGraphql/houdini/d92bfc02e8/site/src/components/pokedex/LoadingState.svelte
https://raw.githubusercontent.com/HoudiniGraphql/houdini/d92bfc02e8/site/src/components/pokedex/Icon.svelte
```

Docs pages describing it:

```
https://houdinigraphql.com/svelte/v3/your-first-app/getting-started/   # embeds /images/pokedex-preview.png, says "a deployed version is available here"
https://houdinigraphql.com/react/v2/your-first-app/getting-started/
https://github.com/HoudiniGraphql/intro/tree/final   # stale README, branch gone
```

### Screenshots / screen recordings

```
https://houdinigraphql.com/images/pokedex-preview.png        # 1751x1372, the docs hero shot (favourites bar populated: Bulbasaur/Mewtwo/Sandshrew/Kangaskhan, Kangaskhan selected, favourite star gold)
https://raw.githubusercontent.com/HoudiniGraphql/houdini/d92bfc02e8/site/static/images/pokedex-preview.png   # same bytes, blob 175003
https://houdini-intro.pages.dev/                             # LIVE, interactive
```

Locally captured (see `research/visual/screenshots/`):

- `houdini-docs-preview.png`: the docs hero shot.
- `houdini-live-bulbasaur.png`: live app, species 1, favourites empty, "previous" disabled.
- `houdini-live-ivysaur.png`: live app, species 2, both nav buttons enabled.
- `houdini-live-favourited.png`: live app, star gold, favourites bar holding one transparent-background sprite.

No screen recording exists anywhere I could find.

### Archive.org

The CDX index resolves, but **`web.archive.org/web/...` replay is unreachable via `curl` in this
environment** (returns an unrelated `https.io` domain-parking page). Replay *does* work through the
browser, and I pulled `colors.css` and `elements.css` from the 2025-02-28 snapshot of
`houdini-intro.pages.dev`. They are byte-for-byte the same rules as the current source, only with
`#id` selectors instead of `.class` and `[disabled]` instead of `[data-disabled]`. Useful CDX rows:

```
20220606103510  https://github.com/HoudiniGraphql/houdini/tree/main/example      (todo example, not pokedex)
20230216143053  https://houdini-intro.pages.dev/
20250228072203  https://houdini-intro.pages.dev/styles/colors.css
20250228072203  https://houdini-intro.pages.dev/styles/elements.css
20250228072203  https://houdini-intro.pages.dev/_app/immutable/assets/_page-d92b08d4.css   (3753 B, SvelteKit scoped component CSS)
```

### pokedex.org

```
https://pokedex.org/
https://github.com/nolanlawson/pokedex.org
https://raw.githubusercontent.com/nolanlawson/pokedex.org/master/src/css/style.css      # 16147 B, quoted below
https://raw.githubusercontent.com/nolanlawson/pokedex.org/master/src/index.html
https://raw.githubusercontent.com/nolanlawson/pokedex.org/master/src/vendor/mui.css     # 53842 B, MUI v0.x
https://raw.githubusercontent.com/nolanlawson/pokedex.org/master/src/js/shared/monster/typesToColors.js
https://raw.githubusercontent.com/nolanlawson/pokedex.org/master/src/js/shared/monster/getMonsterBackground.js
https://raw.githubusercontent.com/nolanlawson/pokedex.org/master/src/js/shared/monster/getMonsterPrimaryType.js
https://raw.githubusercontent.com/nolanlawson/pokedex.org/master/src/js/shared/monster/getMonsterLightTheme.js
https://raw.githubusercontent.com/nolanlawson/pokedex.org/master/src/js/shared/monster/getMonsterDarkTheme.js
https://raw.githubusercontent.com/nolanlawson/pokedex.org/master/src/js/client/main/detailViewOrchestrator.js
https://raw.githubusercontent.com/nolanlawson/pokedex.org/master/src/js/client/main/scrollingList.js
https://raw.githubusercontent.com/nolanlawson/pokedex.org/master/src/js/client/main/themeManager.js
https://pocketjavascript.com/blog/2015/11/23/introducing-pokedex-org/
```

Sprite sheets (huge, not copied): `src/css/sprites.css` (4.3 MB), `src/css/sprites-webp.css` (1.4 MB).

---

## 2. Houdini Pokédex: design spec

### 2.1 Concept

It is a **physical Pokédex device**, not a web page. An 800x600 two-panel red clamshell sits on a
blue studio backdrop. A white favourites drawer floats above it, detached from the case. Everything
inside the case that shows text is a **green backlit LCD**; everything that shows a Pokémon is a
**green-tinted LCD panel** with a pixelated sprite. Chrome, buttons and the shell use the handheld's
red plastic, with dark-red inset shadows and black outline strokes.

The whole thing is fixed-size and centred. There is no responsive layout, no media queries, no
scrolling. `margin: 0 auto` + a 200px top margin.

### 2.2 Page backdrop

`body` is a diagonal brushed-metal gradient blended over a saturated blue with `overlay`. The
visible result is deep blue at bottom-left sweeping to near-white at top-right.

```css
:root {
	--pokedex-red: #e61515;
	--pokedex-shadow: #891313;
}

body {
	margin: 0;
	padding: 0;
	background: linear-gradient(
		15deg,
		rgba(41, 41, 41, 1) 4%,
		rgba(49, 49, 49, 1) 24%,
		rgba(128, 128, 128, 1) 64%,
		rgba(138, 138, 138, 1) 70%,
		rgba(230, 230, 230, 1) 81%,
		rgba(255, 255, 255, 1) 86%,
		rgba(220, 220, 220, 1) 89%,
		rgba(230, 230, 230, 1) 100%
	);
	background-color: #09a8ff;
	background-blend-mode: overlay;
	min-height: 100vh;
	min-width: 100vw;
	display: flex;
	flex-direction: column;
}
```

### 2.3 Fonts

Loaded from Google Fonts in `index.html`:

```html
<link href="https://fonts.googleapis.com/css2?family=Staatliches&family=VT323&display=swap" rel="stylesheet" />
```

- **VT323** (monospace terminal face): every LCD readout, the favourites title, the `previous` / `next` buttons.
- **Staatliches** (condensed display face): only the roman numerals above the evolution previews.
- Nothing else declares a family, so ordinary text falls back to the platform default sans.

The Svelte `LoadingState.svelte` injects the same two families through `<svelte:head>`, so the font link must be present even on the skeleton path.

### 2.4 Layout tree

```
body
├── #favorites-container            (absolute, top 0, full width, white drawer)
│   ├── h2.favoritesTitle           "Favorites"
│   └── div                         (horizontal scroller)
│       └── a > .sprite.transparent > img          (one per favourite)
└── #pokedex                        (800x600, flex row, align-items flex-end, margin-top 200px)
    ├── #left-panel.panel           (flex-grow 1, height 81%, red)
    │   ├── #species-name           LCD, flex space-between: name | "no.N"
    │   ├── #species-sprite         LCD sprite panel, height 250px, flex-grow 1
    │   ├── #species-flavor_text    LCD, 20px, height 3em
    │   └── button#favorite         (absolute, top 10%, right 54.5%) > svg 50x50
    ├── #middle-panel.panel         (width 30px, height 100%, border-top-right-radius 10px)
    │   └── #divider                (height calc(90% + 23px), inset #460f0f 4px frame)
    │       └── gap, hinge, gap, hinge, gap, hinge, gap     (4 gaps / 3 hinges)
    ├── #right-panel.panel          (flex-grow 1, height 80%, margin-top -30px, flex column, gap 30px)
    │   ├── #species-evolution-chain   (flex row space-between, 3 previews)
    │   │   └── a / div
    │   │       ├── .preview-number-container   "I" / "II" / "III"
    │   │       ├── .sprite.preview-sprite      102x102
    │   │       └── .displayContainer           species name
    │   ├── #move-summary              (flex row)
    │   │   ├── #move-display          LCD, padding 10px 20px, height 80px
    │   │   │   ├── left: h3 move name + 3 dotted-leader stat lines
    │   │   │   └── .move-display-right-column: type pill + "Learn: Lvl N"
    │   │   └── #move-controls         (flex column space-between) UpButton, DownButton
    │   └── nav                        (absolute bottom 18px, left 54%, right 20px)
    │       └── a "previous" | a "next"
    └── div                          (decoration layer, absolute children)
        ├── #ball-highlight, #ball            blue lens + specular dot
        ├── #highlights (3x .highlight)       tiny white dots above the LEDs
        ├── #light-container (red/yellow/green .light)
        ├── #left-header, #left-cap, #left-cap-border, #left-cap-shadow
        ├── #right-cap, #right-cap-shadow
        ├── #outer-line, #border-spacing, #inner-border
        ├── .corner x4  (top-left, middle, bottom-right, bottom-left)
        ├── #right-panel-shadow
        └── #background
```

The `#pokedex` container itself has only three real children. **All the "device" chrome is a stack of
absolutely-positioned, `clip-path`-cut overlay `div`s** in a fourth sibling, painted at z-index 2..13.
The `clip-path` polygons are what produce the angled shoulders where the two halves meet.

### 2.5 Geometry, measured live

| Element | Measured |
|---|---|
| `#pokedex` | 800x600 at (300, 200) in a 1400x1000 viewport, `margin-top: 200px` |
| `#left-panel` | 381x486, padding `13px 16px 16px 12px`, `margin-right: 4px`, `border-bottom-left-radius: 5px` |
| `#right-panel` | 385x480 at y=320 (30px lower than the left, hence `margin-top: -30px` + `align-items: flex-end`), padding `16px`, `gap: 30px`, `border-bottom-right-radius: 5px` |
| `#divider` | 30x568 at y=242, `margin-bottom: -10px`, background `#460f0f` |
| `#ball` | 60x60 box, 74x74 rendered with border, `background: #429bd3`, `border: 7px solid #d8d8d8`, `outline: 3px solid black`, at top 10 / left 20 |
| `#ball-highlight` | 18x18 `#90c3e2` at top 24 / left 35 |
| `.light` | 15x15, `border: 2px solid black`, `margin-right: 10px`, container at top 10 / left 105 |
| `#species-sprite` | 353x316 (declared `height: 250px; flex-grow: 1`) |
| `.corner` | 50x50, `border-radius: 13px` |

### 2.6 The shell CSS, verbatim

From `src/static/style.css` of `example-react-pokedex`. This is the entire device. Reproduce it as-is.

```css
.pokedex {
    display: flex;
    flex-direction: row;
    height: 600px;
    width: 800px;
    flex-shrink: 0;
    align-items: flex-end;
    margin: 0 auto;
    margin-top: 200px;
    position: relative;
}

.left-panel,
.divider,
.right-panel {
    background-color: var(--pokedex-red);
}

.divider {
    height: calc(90% + 23px);
    display: flex;
    flex-direction: column;
    align-items: center;
    border: inset #460f0f 4px;
    background: #460f0f;
    border-top-width: 3px;
    margin-bottom: -10px;
    border-bottom-color: black;
    border-bottom-width: 2px;
}

.left-panel {
    width: 10px;
    flex-grow: 1;
    border-bottom-left-radius: 5px;
    padding: 16px;
    padding-top: 13px;
    padding-left: 12px;
    margin-right: 4px;
    box-sizing: border-box;
    height: 81%;
    background-color: var(--pokedex-red);
}

.right-panel {
    width: 10px;
    height: 80%;
    flex-grow: 1;
    padding: 1em;
    box-sizing: border-box;
    margin-top: -30px;
    border-bottom-right-radius: 5px;
    display: flex;
    flex-direction: column;
    gap: 30px;
}

.right-panel *:not(#cap) {
    z-index: 10;
}

.middle-panel {
    height: 100%;
    width: 30px;
    display: flex;
    justify-content: flex-end;
    flex-direction: column;
    border-top-right-radius: 10px;
}

.panel {
    z-index: 10;
    display: flex;
    flex-direction: column;
}

.divider > * {
    border-radius: 4px;
    border: solid #2d0d0d 2px;
}

.gap {
    background-color: #b31818;
    border-top-color: #891313 !important;
    border-right-color: #b31818 !important;
    flex: 1;
    width: 95%;
}
.gap:first-child {
    border-radius: 0 0 5px 5px;
    border-top: none;
}
.gap:last-child {
    border-radius: 5px 5px 0 0;
}

.hinge {
    background: #e61515;
    border-right-color: #fd5555 !important;
    border-top-color: #fd5555 !important;
    flex: 10;
    width: 100%;
    border-left-color: #5f1010 !important;
}

.right-cap {
    height: 128px;
    position: absolute;
    left: calc(50% + 15px);
    right: 0px;
    bottom: 70%;
    clip-path: polygon(
        0% 1px,
        calc(30% + 2px) 1%,
        calc(60% - 2px) calc(49.8% + 1px),
        97% calc(49.8% + 1px),
        100% 62%,
        100% 100%,
        0% 100%
    );
    background: var(--pokedex-red);
    z-index: 5;
}

.right-cap-shadow {
    height: calc(21%);
    position: absolute;
    left: calc(50% + 15px);
    right: 3px;
    bottom: calc(70% + 3px);
    clip-path: polygon(
        0% 1px,
        calc(30% + 1px) 1%,
        calc(60.1% - 1px) calc(49.8% + 3px),
        101% calc(49.8% + 3px),
        100% 62%,
        99% 99%,
        calc(90% - 15px) 100%,
        calc(30% + 1px) 4%,
        0 4%
    );
    background: var(--pokedex-shadow);
    z-index: 6;
}

.outer-line {
    position: absolute;
    background: black;
    left: -10px;
    right: -10px;
    top: -10px;
    bottom: -10px;
    clip-path: polygon(
        /* top of left panel */ 3% 0%,
        49% 0%,
        calc(50% + 15px) 3%,
        calc(50% + 15px) calc(10% - 9px),
        /* right panel */ calc(65% + 10px) calc(10% - 9px),
        80% calc(19% - 1px),
        100% calc(19% - 1px),
        /* bottom line */ 100% 97%,
        97% 100%,
        3% 100%,
        0% 97%,
        0% 3%
    );
}

.border-spacing {
    position: absolute;
    background: var(--pokedex-red);
    left: -7px;
    right: -7px;
    top: calc(-7px - 0.1%);
    bottom: -7px;
    clip-path: polygon(
        /* top of left panel */ calc(3% - 4px) 0%,
        calc(48% + 3px) 0%,
        calc(49.1% + 18px) calc(3%),
        calc(49.1% + 18px) calc(10% - 8px),
        calc(49% + 22px) calc(10% - 8px),
        /* right panel */ calc(65% + 10px) calc(10% - 8px),
        calc(80% + 1px) calc(19% + 0px),
        100% calc(19%),
        /* bottom line */ 100% calc(97% + 3px),
        calc(97% + 3px) 100%,
        calc(3% - 3px) 100%,
        0% calc(97% + 3px),
        0% calc(3% - 3px)
    );
    z-index: 2;
}

.inner-border {
    position: absolute;
    background: black;
    left: -4px;
    right: -3px;
    top: -4px;
    bottom: -3px;
    clip-path: polygon(
        /* top of left panel */ calc(3% - 3px) 1px,
        calc(48.3% + 20px) 1px,
        calc(48.3% + 20px) calc(10% - 7px),
        /* right panel */ calc(65% + 12px) calc(10% - 7px),
        calc(80% + 2px) calc(19% + 2px),
        100% calc(19% + 2px),
        /* bottom line */ 100% calc(97% + 3px),
        calc(97% + 3px) 100%,
        50% 100%,
        1px calc(3% - 3px)
    );
    z-index: 3;
}

.top-left-corner {
    top: -10px;
    left: -10px;
    clip-path: polygon(0 0, 50% 0, 50% 50%, 0 50%);
    border: 3px solid black;
}

.bottom-right-corner {
    bottom: -10px;
    right: -10px;
    clip-path: polygon(100% 50%, 100% 100%, 50% 100%, 50% 50%);
    border: 10px double black;
}

.middle-corner {
    top: -10px;
    right: calc(50% - 15px);
    clip-path: polygon(50% 0%, 100% 0%, 100% 50%, 50% 50%);
    border: 3px solid black;
}

.bottom-left-corner {
    bottom: -10px;
    left: -10px;
    clip-path: polygon(0% 50%, 50% 50%, 50% 100%, 0% 100%);
    border: 3px solid black;
}

.corner {
    background-color: var(--pokedex-red);
    height: 50px;
    width: 50px;
    border-radius: 13px;

    position: absolute;
    z-index: 5;
}

.left-cap {
    height: 128px;
    position: absolute;
    right: calc(50% + 14px);
    left: 0px;
    bottom: calc(70% + 3px);
    clip-path: polygon(
        0% 1px,
        calc(30% + 2px) 1%,
        calc(60% - 2px) calc(49.8% + 1px),
        100% calc(49.8% + 1px),
        100% 62%,
        100% 100%,
        0% 100%
    );
    background: var(--pokedex-red);
    z-index: 5;
    transform: scaleX(-1);
}

.left-cap-shadow {
    height: 128px;
    position: absolute;
    right: calc(50% + 15px);
    left: -7px;
    bottom: calc(70% + 10px);
    clip-path: polygon(
        0% 3px,
        calc(30% + 1px) 2%,
        calc(60% - 4px) calc(49.8% + 2px),
        100% calc(49.8% + 2px),
        100% 62%,
        100% 56.4%,
        0% 56.4%
    );
    background: var(--pokedex-shadow);
    z-index: 4;
    transform: scaleX(-1);
}

.left-cap-border {
    height: calc(12% - 5px);
    position: absolute;
    right: calc(50% - 15px);
    left: calc(-6px - 0.2%);
    top: 41px;
    background: black;
    z-index: 4;
    clip-path: polygon(
        100% 0,
        100% 100%,
        0 100%,
        0 calc(100% - 4px),
        37.9% calc(100% - 4px),
        64.5% 0
    );
}

.left-header {
    height: calc(18% + 3px);
    position: absolute;
    right: calc(49.9% - 12px);
    left: calc(-6px - 0.2%);
    top: -4px;
    background: var(--pokedex-red);
    z-index: 4;
    transform: scaleX(-1);
}

.right-panel-shadow {
    position: absolute;
    background-color: var(--pokedex-shadow);
    right: 0;
    bottom: 0;
    top: calc(20% - 3px);
    width: 4px;
    z-index: 12;
    border-bottom-right-radius: 12px;
}

.ball {
    position: absolute;
    width: 60px;
    height: 60px;
    border-radius: 50%;
    background-color: #429bd3;
    top: 10px;
    left: 20px;
    z-index: 10;
    border: 7px solid #d8d8d8;
    outline: 3px solid black;
}

.ball-highlight {
    position: absolute;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background-color: #90c3e2;
    top: 24px;
    left: 35px;
    z-index: 11;
}

.light-container {
    position: absolute;
    top: 10px;
    left: 105px;
    height: 20px;
    width: 100px;
    display: flex;
    flex-direction: row;
    z-index: 12;
}

.light {
    height: 15px;
    width: 15px;
    border-radius: 50%;
    margin-right: 10px;
    border: 2px solid black;
}

.red-light {
    background: rgb(167, 3, 3);
}

.yellow-light {
    background: rgb(250, 226, 10);
}

.green-light {
    background: rgb(16, 145, 33);
}

.highlights {
    position: absolute;
    top: 15px;
    left: 111px;
    height: 20px;
    width: 100px;
    display: flex;
    flex-direction: row;
}

.highlight {
    height: 4px;
    width: 4px;
    border-radius: 50%;
    margin-right: 25px;
    background: rgba(255, 255, 255, 0.5);
    z-index: 13;
}

.background {
    position: absolute;
    top: 28%;
    left: 10px;
    right: 10px;
    bottom: 10px;
    background: var(--pokedex-red);
    z-index: 3;
}
```

### 2.7 The LCD display style, verbatim

```css
.displayContainer {
    background: linear-gradient(14deg, rgb(165, 205, 83) 60%, rgb(193, 217, 144) 65%);
    padding: 5px;
    border-radius: 3px;
    font-family: 'VT323';
    border: inset #879a65 3px;
    color: black;
}
```

Three of these sit in the left panel and one per evolution preview plus one for the move readout. The
gradient angle is `14deg` (the device chrome uses `15deg`; the mismatch is in the original).

### 2.8 Sprite presentation

```css
.sprite-container {
    display: flex;
    image-rendering: pixelated;
    border: inset #9aa28b 3px;
    border-radius: 5px;
    margin: 10px 0;
    box-sizing: border-box;
    background: linear-gradient(
        15deg,
        #cad5b5 64%,
        #dde2d4 70%,
        #dde2d4 81%,
        #fff 86%,
        #dde2d4 89%,
        #dde2d4 100%
    );
    align-items: center;
    justify-content: center;
}

.sprite-container.transparent { 
    background: none;
    border: none;
}

.preview-sprite {
    height: 102px;
    width: 102px;
}
```

The image markup is a plain `<img height="100%">`:

```tsx
<div className={`sprite-container ${className ?? ''} ${transparent ? 'transparent': ''}`}>
  <img height="100%" src={info.sprites.front} alt={`${info.name} sprite`} />
</div>
```

Confirmed live: sprites come from
`https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/{id}.png`, i.e. the 96x96
generation-1-style pixel art, scaled up with `image-rendering: pixelated` so it stays crisp and
blocky. In the big left panel the sprite fills a ~353x316 gradient panel; in the evolution previews
it is 102x102; in the favourites bar it renders at roughly 80px tall with **no panel and no border**
(the `transparent` variant), so the creature appears to float on the white drawer.

Sizes by context: left panel `height: 250px; flex-grow: 1` → ~316px actual; evolution preview
`102x102`; favourites bar inline, natural sprite size scaled to the bar.

### 2.9 Favourites bar, verbatim

```css
.favorites-container {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    display: flex;
    flex-direction: column;
    border: 10px double black;
    background: white;
    border-radius: 15px;
    height: 130px;
}

.favorites-container div {
    display: flex;
    flex-direction: row;
    overflow-x: auto;
    overflow-y: hidden;
    height: 100%;
}

.favorites-container ~ #pokedex {
    margin-top: 200px;
}

.favorites-container p {
    padding: 0;
    margin: 0;
    margin-top: -10px;
    margin-left: 10px;
    display: flex;
    flex-grow: 1;
    flex-direction: row;
    align-items: center;
}

.favorites-container p,
.favoritesTitle {
    font-size: 24px;
    font-family: 'VT323';
}

.favoritesTitle {
    padding: 0;
    margin: 0;
    margin-left: 10px;
    margin-top: 3px;
}
```

It is a **full-bleed horizontal drawer pinned to the viewport top**, 130px tall, white, with a heavy
`10px double black` frame and a 15px radius. It is *not* part of the device: the case is pushed 200px
down so the drawer has room. Empty state text is `No Favorites Selected`. Each favourite is a
`<a>` wrapping a transparent sprite, so the row scrolls horizontally when full. Height is fixed at
130px, so it does not grow.

Vertical offset, in the three variants:

| Source | Rule that produces the 200px gap |
|---|---|
| React `style.css` | `margin-top: 200px` directly on `.pokedex` |
| Svelte `Container.svelte` (`intro@146d8ea5`) | `margin-top: 100px` on `#pokedex`, overridden to 200px by `.favorites-container ~ #pokedex { margin-top: 200px; }` |
| Deployed `houdini-intro.pages.dev` | measured `margin-top: 200px` |

So 200px is the shipped value in every variant that renders the favourites drawer.

### 2.10 Left panel readouts

```css
.species-name {
	font-size: 28px;
	letter-spacing: 4px;
	text-transform: capitalize;
	height: 45px;
	box-sizing: border-box;
	display: flex;
	justify-content: space-between;
}

.species-sprite {
	height: 250px;
	flex-grow: 1;
}

.species-flavor_text {
	font-size: 20px;
	height: 3em;
}
```

The name bar is one LCD with `space-between`: species name left, `no.N` right. Note the JSX renders
`no.{id}` lowercase in the React version, while the deployed Svelte build renders `No.2` with a
capital N. The CSS `text-transform: capitalize` on the container capitalises each word, so either
source string displays capitalised. Flavour text is clamped to exactly `3em` and overflows visually
if longer.

### 2.11 Right panel: evolution previews

```css
.species-evolution-chain {
	display: flex;
	flex-direction: row;
	justify-content: space-between;
}

.preview-number-container {
    text-align: center;
    font-family: 'Staatliches', cursive;
    font-size: 1.25em;
    letter-spacing: 2px;
    background: transparent;
    border: none;
    text-shadow: #e78181 -1px 1px;
    color: black;
}
```

Always exactly three slots. Stages that exist render a `SpeciesPreview`; missing stages render a
`SpeciesPreviewPlaceholder` so the row never collapses. The numeral is a roman numeral literal built
by repeating `"I"` (`I`, `II`, `III`), in Staatliches, with a pink `#e78181` offset text-shadow that
gives it a stamped look on the red plastic.

Placeholder:

```css
.placeholder-background {
    background: linear-gradient(15deg, #83887b 64%, #8b8f81 70%, #8b8f81 81%, #babfb1 86%, #8b8f81 89%, #8b8f81 100%);
    display: flex;
    justify-content: center;
    align-items: center;
    width: 102px;
    height: 102px;
}

.poke-ball {
    border: solid black 4px;
    background: black;
    border-radius: 50%;
    height: 50px;
    width: 50px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    align-items: center;
    position: relative;
    opacity: 0.8;
}

.poke-ball-top   { background: #83887a; flex: 1; width: 100%; opacity: 0.3; }
.poke-ball-bottom{ background: #83887a; flex: 1; width: 100%; }
.poke-ball-center{
    display: flex; width: 22px; height: 22px;
    border: solid black 4px; border-radius: 50%;
    align-items: center; justify-content: center;
    position: absolute; top: 10px;
}
```

The placeholder is the greyed-out LCD variant of the sprite panel plus a hand-built 50px Poké Ball
drawn from three nested `div`s, and the caption reads `No Data`. Its grey gradient is the green
sprite gradient desaturated, same stop percentages.

### 2.12 Move readout and arrow buttons

```css
.move-display {
    position: relative;
    padding: 10px 20px;
    height: 80px;
    flex-direction: row;
    display: flex;
}

.move-display {
    flex-grow: 1;
}

h3 {
    margin: 0;
    font-weight: normal;
    font-size: 24px;
    border-bottom: 2px solid black;
    padding: 0 4px;
    width: 103px;
    text-align: center;
    white-space: nowrap;
}

.move-display-type-pill {
    font-size: 18px;
    text-transform: uppercase;
    border: solid black 2px;
    border-radius: 7px;
    padding: 2px 10px;
    text-align: center;
}

.move-display-right-column {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    flex-grow: 1;
}

.move-display-learn-data  { margin-right: 10px; }
.move-display-stat        { margin-top: 3px; }

.move-summary {
	display: flex;
	flex-direction: row;
}

.move-summary ~ nav {
	position: absolute;
	bottom: 18px;
	left: 54%;
	right: 20px;
}

.move-controls {
	margin: 0 10px;
	display: flex;
	flex-direction: column;
	justify-content: space-between;
	align-items: center;
}
```

The stat lines are **dot-leader text, not a table**. `MoveDisplay.tsx` pads both sides with literal
periods:

```tsx
const padValue = (val: number | null) => {
  if (val === null) { return "..0"; }
  return Array.from({ length: 3 - val.toString().length }).map(() => ".").join("") + val;
};

const padKey = (val: string) => {
  return val + Array.from({ length: 8 - val.toString().length }).map(() => ".").join("");
};
```

rendering `Accuracy......90`, `Power..........0`, `PP............10` in VT323 inside the LCD. The
move name has a 2px black underline capped at 103px wide. The type pill is an uppercase black-outlined
capsule reading `Type: Grass`. The right column bottom-right reads `Learn: Lvl 1` or `Learn: TM`.

Arrow buttons:

```css
.arrow-button {
	height: 40px;
	width: 40px;
	font-size: 37px;
	border: groove grey 3px;
	border-radius: 50%;
	display: flex;
	justify-content: center;
	align-items: center;
	text-shadow: #e78181 -1px 1px;
	cursor: pointer;
	transform: rotate(60deg);
	background: none;
}

.arrow-button svg {
	transform: rotate(-60deg) !important;
}

.arrow-button[data-disabled="true"] { 
	opacity: .2;
	cursor: default;
}
```

40px circles with a `groove grey 3px` border (raised plastic ring), rotated 60deg with the glyph
counter-rotated so the arrow still points up/down. Disabled state is `opacity: .2`. They sit in a
column to the right of the move LCD, `space-between`, hopping between moves via `@paginate(mode: SinglePage)`.

### 2.13 Navigation buttons

```css
nav {
	display: flex;
	flex-direction: row;
	justify-content: space-between;
}

nav a {
	width: 45%;
	height: 40px;
	background-color: black;
	border-radius: 3px;
	display: flex;
	justify-content: center;
	align-items: center;
	font-size: 24px;
	text-decoration: none;

	border-top: 2px solid #3a3a3a;
	border-right: 2px solid #3a3a3a;
	color: white;
	font-family: 'VT323';
	box-sizing: border-box;
}

nav a[data-disabled='true'] {
	background-color: #3a3a3a;
	border-top: none;
	border-right: none;
	color: #727272;
}

a[data-disabled='true'] {
	pointer-events: none;
}
```

Two black slabs, 45% width each, 40px tall, 3px radius, VT323 24px white lowercase text
(`previous` / `next`). A disabled button loses its lighter top/right bevel and drops to `#3a3a3a`
with `#727272` text. The `!important`-free bevel is a subtle raised-plastic cue. In the deployed
Svelte build the disabled state uses the boolean `disabled` attribute rather than `data-disabled`,
so the greyed style only appears where the attribute is literally `"true"`.

### 2.14 Favourite star

```css
.favorite {
	position: absolute;
	top: 10%;
	right: 54.5%;
	background: none;
	display: inline-block;
	border: none;
	margin: 0;
	padding: 0;
	cursor: pointer;
}

.favorite-star {
	height: 50px !important;
	width: 50px !important;
	stroke-width: 1px;
}
```

A single 50px Feather `Star` icon, absolutely positioned at the top of the left panel just left of the
hinge (`right: 54.5%`). `fill` is `"gold"` when favourited and `"lightgrey"` when not, so the two
states are a filled gold star vs. a hollow grey-outlined star. No transition, no animation.

### 2.15 Icon set

React version uses `react-feather` v2; Svelte versions use `feather-icons`. Only three glyphs appear:
`Star`, `ArrowUp`, `ArrowDown`. `Icon.tsx` renders them at `height="1em" width="1em"` with a
`fill` override. The CSS `.iconContainer` (`width: 1em; height: 1em; overflow: visible;
transform-origin: 50% 50%`) matches the Svelte `Icon.svelte` scoped style.

### 2.16 Loading skeleton (docs-site variant only)

`site/src/components/pokedex/` adds a `LoadingState.svelte` with shimmer animation. This is worth
copying if the rebuild wants loading states, because it is designed to sit inside the same case:

```css
@keyframes displayShimmer {
	0%   { background-position: -468px 0; }
	100% { background-position: 468px 0; }
}

.shine {
	background: rgba(0, 0, 0, 0);
	background-image: linear-gradient(
		to right,
		rgba(0, 0, 0, 0) 0%,
		rgb(213, 243, 153) 20%,
		rgba(0, 0, 0, 0) 40%
	);
	background-repeat: no-repeat;
	display: inline-block;
	position: relative;
	height: 100%;
	width: 100%;

	animation-duration: 1s;
	animation-fill-mode: forwards;
	animation-iteration-count: infinite;
	animation-name: displayShimmer;
	animation-timing-function: linear;
}
```

The sprite variant of the shimmer uses `rgb(214, 227, 208)` as the highlight instead of
`rgb(213, 243, 153)`. The skeleton lays out the full device with empty Displays (heights `30px`,
`78px`, `106px`), three 96px sprites, disabled arrow buttons and disabled nav buttons, so the case
does not reflow when data lands. Note the case itself is duplicated as `Case.svelte` (9 KB) rather
than reused from `Container.svelte`.

### 2.17 Interaction and motion

There is essentially **none**. No CSS transitions, no keyframes, no hover states on the chrome in the
React/`intro` variants. The only motion in the whole app is the docs-site shimmer skeleton. Selection
changes are instant swaps of the LCD contents and sprite. The device is deliberately static: the
"physical object" illusion comes from the layered `clip-path` chrome, not from animation.

Runtime behaviour that affects the visuals:

- Route is the species id (`/1` … `/151`). `Link` uses React `useTransition`, so navigation is
  non-blocking but renders no pending visual except the `<Container />` fallback from `SuspenseRouter`.
- Out-of-range or unknown ids render a bare `<div>not found</div>` (React) with no case around it.
- `App.tsx` hard-caps nav at 151 (`id >= 151 ? "150" : ...`), and the toy server schema only has
  generation 1.
- Evolution chain and moves paginate: the up/down arrows page through `moves(first: 1)`, not through
  species.

---

## 3. pokedex.org: design spec

### 3.1 Correction on "red shell"

pokedex.org has **no red shell**. Its chrome is purple `#a040a0` on white, over a `#eee` page. The
only place red appears is inside the detail view, and only for fire- or fighting-typed Pokémon,
because the detail view background and header are painted with the **monster's own type colour**.
Measured live on Charizard: backdrop `linear-gradient(90deg, rgb(240,128,48) 50%, rgb(168,144,240) 50%)`
(fire left, flying right), header band `rgb(171,79,13)`, appbar and `<meta name="theme-color">` also
`rgb(171,79,13)`. I describe the real palette below and flag this so the rebuild does not invent a
red frame.

### 3.2 Shell and layout

From `src/index.html` and `src/css/style.css`:

- `#header`: `position: fixed; top/right/left: 0; z-index: 2; transition: transform 0.2s ease-in-out;`
  containing `.mui-appbar` at `background-color: #a040a0`, with a 17x23 white hamburger SVG.
- `#sidedrawer`: `position: fixed; top: 0; bottom: 0; width: 200px; left: 0;
  transform: translate(-200px, 0); overflow: auto; z-index: 2; background-color: #fff;
  transition: transform 0.2s ease-in-out;`. Brand "Pokedex.org" in the drawer head, then
  "Pokémon" and "About". `strong { display: block; padding: 15px 22px; }`,
  `strong:hover { background-color: #E0E0E0; }`.
- `#content-wrapper`: `min-height: 100%; overflow-x: hidden; transform: translate(0, 0);
  transition: transform 0.2s ease-in-out; margin-bottom: -160px; padding-bottom: 160px;`.
- **Desktop breakpoint is `@media (min-width: 768px)`**: drawer becomes permanent
  (`transform: translate(0,0)`, content `margin-left: 200px`); below it, the drawer is off-canvas and
  the hamburger reveals it, sliding both drawer and content together.
- `#footer`: `height: 160px; font-size: 13px; background-color: #a040a0; color: #fff;` with white
  underlined links.
- `<meta name="theme-color" content="#a040a0">` is the app theme; **it is programmatically
  overwritten** when a detail view opens (`themeManager.js` sets both the meta tag and
  `.mui-appbar`'s background to the monster's primary type colour, and restores `#a040a0` on close).
  On Android this tints the browser chrome to match the Pokémon.

Fonts: MUI v0.x defaults from `src/vendor/mui.css`, system sans stack. No web fonts.

### 3.3 List rows, verbatim

```css
#monsters-list-wrapper { position: relative; text-align: center; }
#monsters-list { padding: 0; }

#monsters-list > li {
  margin: 10px;
  position: relative;
  width: 140px;
  height: 140px;
  overflow: hidden;
  display: inline-flex;
  list-style-type: none;
  cursor: pointer;
  z-index: 20000;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.24);
}

@media (max-width: 767px) { #monsters-list li { margin: 5px; } }
@media (max-width: 320px) { #monsters-list > li { width: 110px; height: 110px; } }
@media (min-width: 992px) { #monsters-list > li { width: 160px; height: 160px; } }

#monsters-list .monster-sprite {
  top: 0; left: 0; right: 0; bottom: 0;
  z-index: 10;
  position: absolute;
  background-color: transparent;
  border: none;
}

#monsters-list .monster-sprite:hover { background-color: rgba(255, 255, 255, .3); }
#monsters-list .monster-sprite > .mui-ripple-effect { background-color: rgb(255, 255, 255); }

#monsters-list button.monster-sprite:active,
#monsters-list button.monster-sprite:focus {
  background-color: initial;
  /* remove orange outline in android */
  outline: none;
}

.monster-sprite {
  background-repeat: no-repeat;
  background-position: center center;
  width: 140px;
  height: 140px;
}

@media (max-width: 320px) { .monster-sprite { width: 110px; height: 110px; } }
@media (min-width: 992px) { .monster-sprite { width: 160px; height: 160px; } }

#monsters-list li span {
  color: white;
  font-size: 14px;
  background-color: rgba(0, 0, 0, 0.5);
  bottom: 0; left: 0; right: 0;
  z-index: 20;
  position: absolute;
  text-align: center;
  pointer-events: none;
}
```

So a row is a **square tile, 140px by default (110 / 160 at the breakpoints), 10px gutters, no
border radius, no gaps inside**, carrying a flat Material elevation shadow
(`0 1px 3px rgba(0,0,0,.12), 0 1px 2px rgba(0,0,0,.24)`). The sprite is a `background-image` centred
in the tile, and the name is an absolutely-positioned translucent black bar across the bottom with
white 14px text and `pointer-events: none` so clicks reach the button underneath. Hover adds a 30%
white wash over the tile; click produces a white MUI ripple. The sprite is **not** pixelated here:
these are the modern smooth sprites drawn from a sprite sheet, scaled up.

### 3.4 Tile colours

The tile background is generated per monster in JS, not CSS:

```js
// getMonsterBackground.js
module.exports = monster => {
  var types = monster.types;
  if (types.length === 1) {
    return typesToColors[types[0].name];
  }
  var color1 = typesToColors[types[1].name];
  var color2 = typesToColors[types[0].name];
  return `linear-gradient(90deg, ${color1} 50%, ${color2} 50%)`;
};
```

```js
// typesToColors.js
module.exports = {
  normal: '#A8A878',   fire: '#F08030',    fighting: '#C03028',
  water: '#6890F0',    grass: '#78C850',   poison: '#A040A0',
  electric: '#F8D030', ground: '#E0C068',  rock: '#B8A038',
  bug: '#A8B820',      dragon: '#7038F8',  ghost: '#705898',
  dark: '#705848',     fairy: '#EE99AC',   steel: '#B8B8D0',
  psychic: '#F85888',  ice: '#98D8D8',     flying: '#A890F0'
};
```

**Each tile is split hard down the middle at exactly 50%.** Left half is the primary type colour,
right half the secondary; single-typed monsters get one flat colour. This is the single most
recognisable thing about pokedex.org's list and it must be a real `linear-gradient(90deg, A 50%, B 50%)`
with a hard stop, never a blend.

The same string is reused as the detail-view backdrop, so the tile colour and the detail background
are literally the same value.

`getMonsterPrimaryType` is `(monster.types[1] || monster.types[0]).name`, meaning the array is stored
secondary-first; the CSS-visible result is primary on the left.

### 3.5 Detail view, verbatim

```css
#detail-view { position: absolute; top: 0; left: 0; right: 0; bottom: 0; z-index: 1000; color: #333; }
.detail-view-bg { position: absolute; top: 0; left: 0; right: 0; bottom: 0; z-index: 2000; }
.detail-view-fg { position: absolute; top: 0; left: 0; right: 0; bottom: 0; z-index: 3000; }
#detail-view-container { position: fixed; top: 0; bottom: 0; left: 0; right: 0; z-index: 3; }

.detail-back-button { will-change: transform; }
.detail-back-button.animating { transition: transform 0.2s ease-in-out; }

.back-button {
  background: url(../svg/ic_arrow_back_36px.svg);
  background-repeat: no-repeat;
  width: 36px; height: 36px;
  border: none;
  margin: 10px 10px;
}
.back-button:focus { outline: 0; }

.mui-panel.detail-panel {
  will-change: transform;
  max-width: 600px;
  margin: 58px auto 10px;
  padding: 0;
  position: absolute;
  bottom: 0; top: 0; left: 10px; right: 10px;
  overflow-y: scroll;
  -webkit-overflow-scrolling: touch;
}
.detail-panel.animating { transition: transform 0.33333s cubic-bezier(0,0,0.21,1); }

.detail-panel-header {
  max-width: 600px;
  margin: 0 auto;
  color: white;
  text-align: center;
  padding: 15px;
  font-size: 24px;
}
.detail-panel-content { padding: 15px; }

.detail-sprite {
  will-change: opacity;
  width: 140px; height: 140px; min-width: 140px;
}
@media (max-width: 320px) { .detail-sprite { width: 110px; height: 110px; min-width: 110px; } }
@media (min-width: 992px) { .detail-sprite { width: 160px; height: 160px; min-width: 160px; } }

.detail-header { display: flex; }
.detail-below-header { margin-top: 30px; }
@media (max-width: 767px) { .detail-below-header { margin-top: 10px; } }

.detail-national-id { flex-grow: 1; flex-shrink: 1; text-align: right; font-size: 30px; }
@media (max-width: 767px) { .detail-national-id { font-size: 18px; } }
@media (max-width: 320px) { .detail-national-id { font-size: 14px; } }

.detail-infobox { flex-grow: 1; margin-right: 10px; }

.detail-stats { min-width: 200px; max-width: 300px; margin-top: 10px; font-size: 14px; }
@media(max-width: 320px) { .detail-stats { font-size: 12px; } }
@media (max-width: 767px) { .detail-stats { min-width: 150px; max-width: 200px; } }

.detail-stats-row { display: flex; margin-top: 2px; margin-left: 2px; }
.detail-stats-row span:nth-child(even) { flex-basis: 0; flex-grow: 2; color: white; }
.detail-stats-row span:nth-child(odd)  { flex-basis: 0; flex-grow: 1; }

.stat-bar    { position: relative; background: #ededed; }
.stat-bar-bg { position: absolute; top:0; left:0; right:0; bottom:0; z-index: 100000; transform-origin: left; }
.stat-bar-fg { position: absolute; top:0; left:0; right:0; bottom:0; z-index: 200000; margin-left: 2px; }

.detail-types-and-num { display: flex; align-items: center; justify-content: center; }

.monster-type {
  color: white;
  padding: 1px 4px 4px;
  border-radius: 2px;
  font-size: 16px;
  font-variant: small-caps;
  font-weight: 600;
  margin-right: 5px;
  padding: 1px 10px 5px;
}
@media (max-width: 320px) { .monster-type { font-size: 13px; padding: 0 3px 2px; } }

.monster-description { font-size: 14px; margin: 0 20px 20px; }

.detail-subheader { font-size: 20px; color: #fff; padding-left: 10px; margin: 20px 0 20px; }

.monster-species { font-size: 14px; font-weight: bold; margin: 10px 20px 10px; }

.monster-minutia { display: flex; margin: 0 20px 10px; }
.monster-minutia > strong { flex-basis: 20%; flex-grow: 1; flex-shrink: 1; margin-right: 3px; font-size: 14px; }
.monster-minutia > span   { flex-basis: 30%; flex-grow: 1; flex-shrink: 1; margin: 0 2px; }
```

Layout of the detail view, as observed live on `/pokemon/1`:

- Full-viewport backdrop in the monster's split type gradient; the two halves of the *screen* are the
  two type colours, 50/50.
- A white `mui-panel`, max 600px wide, centred, inset 10px from the sides, starting at y=58 and
  running to the bottom, independently scrollable.
- At the top of the panel, a **coloured header band** in the primary type's dark theme (see the
  theme table below) with the display name in white 24px centred. Below it, the colour is dropped:
  content is plain white with `#333` text.
- Row one: type pills (small-caps, 16px, `border-radius: 2px`, white text on the type colour), the
  140px sprite and stat bars on the left, `#N` national dex number right-aligned at 30px.
- Stat bars: label, value, then a `#ededed` track with a coloured fill. The fill is the
  `.stat-bar-bg` layer with `transform-origin: left`, which is what `scaleX` animates.
- Section headers ("Profile", "Damage When Attacked", "Evolutions") are full-width bars using the
  **same** dark theme colour as the header band, with white 20px text, `margin: 20px 0`.
- "Profile" is a two-column `flex` of `strong` / `span` pairs (Height, Weight, Catch Rate, Gender
  Ratio, Egg Groups, Hatch Steps, Abilities, EVs).
- "Damage When Attacked" is sets of type chips with `2x` / `0.5x` / `0.25x` multipliers.
- "Evolutions" is a row of sprites with arrow SVGs.

Theme colours. There is no dark-mode toggle; "theme" here means the per-monster colour derived from
the primary type. The derivation is **multiplicative on HSL lightness**, not a fixed subtraction:

```js
// getMonsterDarkTheme.js  -> used for the header band, every section bar, and the appbar/meta theme
cached[primaryType] = color(typesToColors[primaryType]).darken(0.35).rgbString();
// getMonsterLightTheme.js -> present in the tree, not on the detail-view code path
cached[primaryType] = color(typesToColors[primaryType]).darken(0.15).rgbString();
```

`color(x).darken(n)` in the pinned version computes `l -= l * n`, i.e. `l * (1 - n)`. Verified against
the live DOM for Charizard (fire, `#F08030`, HSL lightness 56.5%):

| Use | Rule | Measured live |
|---|---|---|
| Detail header band, all section bars, `.mui-appbar`, `<meta name="theme-color">` | `l * 0.65` | `rgb(171, 79, 13)` = `#AB4F0D` |
| Stat-bar fill and type-pill background | `l * 0.90` | `rgb(237, 109, 18)` = `#ED6D12` |
| Type-pill border | `l * 1.40` | `rgb(247, 191, 151)` = `#F7BF97` |

```js
// renderMonsterDetailView/index.js
var darkColor = getMonsterDarkTheme(monster);
h('h1.detail-panel-header', { style: { background: darkColor } }, name)
// renderMinutia.js -> h('h2.detail-subheader', { style: { background: darkColor } })
```

Header and section bars share one colour. Palette for all 18 types, computed with the same
multiplicative rule (each channel within about 1 to 2 of what the app renders, due to the colour
library's HSL round-trip):

| type | base (tile / backdrop) | header + section `l*0.65` | bar + pill `l*0.90` | pill border `l*1.40` |
|---|---|---|---|---|
| normal | `#A8A878` | `#727249` | `#9D9D66` | `#D5D5BE` |
| fire | `#F08030` | `#AF500D` | `#EE7015` | `#F8C29B` |
| fighting | `#C03028` | `#7D1F1A` | `#AD2B24` | `#DF6C66` |
| water | `#6890F0` | `#144ACB` | `#4979ED` | `#E5ECFC` |
| grass | `#78C850` | `#4B8A2C` | `#68C03C` | `#BAE3A5` |
| poison | `#A040A0` | `#682A68` | `#903A90` | `#C773C7` |
| electric | `#F8D030` | `#BA9606` | `#F7C913` | `#FCEAA3` |
| ground | `#E0C068` | `#B18B24` | `#DAB54D` | `#F6EDD5` |
| rock | `#B8A038` | `#786824` | `#A69032` | `#D6C57A` |
| bug | `#A8B820` | `#6D7815` | `#97A61D` | `#D1E04E` |
| dragon | `#7038F8` | `#3C07BF` | `#5B1BF7` | `#C4ADFC` |
| ghost | `#705898` | `#493963` | `#654F89` | `#A291BF` |
| dark | `#705848` | `#49392F` | `#654F41` | `#9C7B65` |
| fairy | `#EE99AC` | `#DA244D` | `#E87791` | `#FFFFFF` (clamped) |
| steel | `#B8B8D0` | `#656599` | `#A0A0C0` | `#FFFFFF` (clamped) |
| psychic | `#F85888` | `#D20945` | `#F73871` | `#FDD9E4` |
| ice | `#98D8D8` | `#42AEAE` | `#7DCECE` | `#FFFFFF` (clamped) |
| flying | `#A890F0` | `#4D1EDC` | `#8D6EEB` | `#FFFFFF` (clamped) |

Stat bars are not linear, and the value text flips colour:

```js
// renderStats.js
function smoothExponentially(value, max) {
  var a = -max / Math.pow(max, 2);
  return a * Math.pow(value - max, 2) + max;
}
var ratio = smoothExponentially(statValue, 255) / 255;
var fontColor = statValue < 20 ? '#333' : '#fff';
// -> h('div.stat-bar-bg', { style: { background: barColor, transform: `scaleX(${ratio})` } })
```

So a 45 HP stat renders a `scaleX(0.518)` bar and a 65 renders `scaleX(0.550)`: low stats still read
as substantial, and the curve opens downward so the top of the range compresses. Type pills are
rendered in `.reverse()` order relative to the data array.

### 3.6 What animates, and what does not

The virtual list is the key point. `scrollingList.js` keeps only the visible window plus
`PLACEHOLDER_OFFSET = 30` items of padding on each side in the DOM, recomputed by binary search on
scroll (`progressiveDebounce(onViewportChange, 200)`) and on resize (`debounce(..., 50)`). Patches
arrive from a web worker and are applied with `vdom-serialized-patch`.

Consequences for the visuals:

- **Scrolling the list does not animate anything.** Items pop into and out of existence as the window
  moves. There is no enter/exit transition, no fade, no stagger, no FLIP on scroll. Tiles are inert
  once painted.
- **Filtering by the search bar does not animate.** It patches the list in place; tiles appear and
  disappear instantly.
- **Generation switching does not animate.** It is the same patch path. The only feedback is
  `#progress-mask`, a white full-screen overlay whose opacity goes `0 → 0.3` over `transition: opacity 0.1s`
  while work is in flight, plus the `.big-spinner-holder` (`opacity 0 → 1` over `0.5s`,
  `rgba(255,255,255,0.2)` scrim) on slow paths.
- **Opening a detail view animates in two stages, and this is the signature motion.** Both stages are
  FLIP animations (`detailViewOrchestrator.js`) with `0.33333s cubic-bezier(0,0,0.21,1)` easing:
  1. **Part one** clones the tapped tile's sprite into a fixed-position `.monster-sprite-facade` at
     z-index 99999990, then simultaneously (a) scales `.detail-view-bg` from the tile's rect up to
     full screen using `translate(...) scale(scaleX, scaleY)` with `transform-origin: 0 0`, and
     (b) slides the facade clone to where the detail sprite will land. The detail panel is hidden
     during this stage. The back button starts at `translateX(-40px)` and slides in.
  2. **Part two** runs only after part one's `transitionend` (queued if still running), or after a
     500ms stagger on low-performance devices (`animationDelay = utils.canRunHighPerfAnims() ? 0 : 500`).
     It slides `.detail-panel` up from `translateY(screenHeight * 0.6)` to zero, fades the real
     `.detail-sprite` in (`opacity 0 → 1`), then hides the facade and posts to the worker for the
     moves list. A spinner is shown if part two is delayed more than 5 seconds.
- **Closing** reverses it: the panel is flung down to `translateY(screenHeight * 1.1)` (further than
  the entry distance, deliberately, because it "looks better"), the background scales back down to
  the tile rect, the facade clone flies back, and the back button exits to `translateX(-60px)`.
- Theme colour changes are **queued** until part one finishes, so the purple app bar does not flip
  mid-transform.
- Body scroll is locked (`overflowY: hidden`) for the duration and restored on exit.
- Stat bars animate their `scaleX` (via `.stat-bar-bg` with `transform-origin: left`) as part of the
  panel reveal.
- Move rows expand/collapse with `.moves-row-detail.animating { transition: transform 0.2s ease-in-out;
  transform-origin: center 0; }` and the chevron rotates with
  `.dropdown-button-image.animating { transition: transform 0.2s linear; }`.
- The offline toast fades with `transition: opacity 0.5s ease-in-out` on a
  `rgba(0,0,0,0.8)` bar.
- The spinner keyframe cycles stroke colour between `#A040A0` and `#78C850` over 2.8s:
  `@keyframes rotator { 0% { transform: rotate(0deg); stroke: #A040A0;} … 100% { transform: rotate(720deg); stroke: #A040A0;} }`
  with `.spinner-path { stroke-dasharray: 187; stroke-dashoffset: 93; transform-origin: center; }`.

The net rule for a rebuild: **list is static and virtual, detail is a two-phase FLIP**. Do not add
list transitions; the performance model is the aesthetic.

---

## 4. Differences that matter for a rebuild

- The Houdini case and the pokedex.org shell are opposite design languages. The Houdini app is a
  fixed 800x600 skeuomorphic object with an LCD palette, zero motion, and a detached white drawer. The
  pokedex.org app is a responsive Material shell, flat type-coloured tiles with hard 50/50 splits,
  Material elevation shadows, and one heavily choreographed FLIP transition.
- Colour anchors do not overlap: Houdini uses `#e61515` / `#891313` / `#09a8ff` / `#cad5b5` /
  `rgb(165,205,83)`; pokedex.org uses `#a040a0` / `#eee` / the 18 type hexes.
- The Houdini device is a **fixed 800x600** with no breakpoints. Any mobile rebuild needs its own
  scaling decision (a `transform: scale()` wrapper is the obvious route; the original has none).
- The favourites bar in the original is `position: absolute` against the viewport, not the case, and
  forcibly pushes the case down by 200px. If you make favourites part of the layout, drop
  `.favorites-container ~ #pokedex { margin-top: 200px }`.
- The `#species-name` `text-transform: capitalize` will mangle names like `Mr. Mime` / `Farfetch'd`
  only mildly, but it also capitalises the `no.N` prefix, which is why `no.1` renders as `No.1`.
- The original caps at 151 species. Anything past that has no design in the reference.

## 5. Notes on method and gaps

- `github.com/HoudiniGraphql/example-react-pokedex` and `raw.githubusercontent.com` served every file
  directly, so all quoted Houdini CSS is from source, not from an archive or a re-typed copy.
- All geometry in section 2.5 was measured with `getComputedStyle` against the live
  `houdini-intro.pages.dev` build.
- `web.archive.org` replay is blocked for `curl` in this environment. Browser replay works; I used it
  to confirm the archived 2025 CSS matches current source. The archived SvelteKit scoped stylesheet
  `_page-d92b08d4.css` was listed in CDX but not retrieved.
- No screen recording of the Houdini Pokédex exists in any source I searched. The app has no motion to
  record.
- The `intro` repo README still advertises a `final` branch that no longer exists; use
  `svelte-final` / `react-final`.
- GitHub forks: `HoudiniGraphql/example-react-pokedex` is the only surviving copy of the React source
  and it is not archived, so it could disappear. `research/visual/houdini-react/` now holds a local
  copy of its three CSS files.
