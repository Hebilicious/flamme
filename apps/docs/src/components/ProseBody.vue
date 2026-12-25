<script setup vapor lang="ts">
/**
 * Renders build-time markdown HTML inside a scoped prose container.
 *
 * All prose typography, callouts, code frames, file/style/package-manager switchers, inline
 * directive/error badges, and Twoslash inline query styles live here rather than in a global
 * stylesheet.
 */
defineProps<{
  readonly html: string;
  readonly testId?: string;
}>();
</script>

<template>
  <div class="body" :data-testid="testId" v-html="html" />
</template>

<style scoped>
.body {
  overflow-wrap: anywhere;
  min-width: 0;
  line-height: 1.8;
}
.body :deep(h1) {
  margin: 0 0 0.7rem;
  font-size: clamp(2.15rem, 3.55vw, 3.6rem);
  line-height: 1.18;
  letter-spacing: -0.05em;
}
.body :deep(h1 + p) {
  font-size: 1.12rem;
  line-height: 1.7;
  color: var(--text-soft);
}
.body :deep(h2) {
  margin: 3rem 0 0.9rem;
  padding-top: 1.35rem;
  border-top: 1px solid var(--border);
  font-size: clamp(1.4rem, 2vw, 1.9rem);
  line-height: 1.3;
  letter-spacing: -0.035em;
}
.body :deep(h3) {
  margin: 2.1rem 0 0.6rem;
  font-size: 1.08rem;
  line-height: 1.4;
  color: var(--text-strong);
}
.body :deep(h2:first-child),
.body :deep(h3:first-child) {
  margin-top: 0;
}
@media (forced-colors: none) {
  .body :deep(h1),
  .body :deep(h2) {
    background: var(--spectral) 0% 50% / 175% 100%;
    background-clip: text;
    color: transparent;
    padding-bottom: 0.16em;
    padding-inline-end: 0.04em;
    animation: refracted-light 15s ease-in-out alternate infinite;
  }
}
.body :deep(p),
.body :deep(li) {
  max-width: var(--prose-measure, 60rem);
}
.body :deep(p) {
  margin: 0 0 1.1rem;
}
.body :deep(ul),
.body :deep(ol) {
  margin: 0 0 1.1rem;
  padding-left: 1.25rem;
}
.body :deep(li + li) {
  margin-top: 0.3rem;
}
.body :deep(li > p) {
  margin-bottom: 0.5rem;
}
.body :deep(a) {
  font-weight: 650;
}
.body :deep(li::marker) {
  color: var(--metal);
}
.body :deep(table) {
  width: 100%;
  margin: 1.4rem 0;
  border-collapse: collapse;
  font-size: 0.9rem;
  line-height: 1.55;
}
.body :deep(th),
.body :deep(td) {
  padding: 0.6rem 0.8rem;
  text-align: left;
  vertical-align: top;
  border-bottom: 1px solid var(--border);
}
.body :deep(thead th) {
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-faint);
  border-bottom: 1px solid var(--border-strong);
}
.body :deep(tbody tr:hover) {
  background: var(--bg-raised);
}
.body :deep(table:not(.benchmark-table table)) {
  display: block;
  overflow: auto;
}
.body :deep(table:not(.benchmark-table table) :is(th, td)) {
  min-width: 8rem;
}
.body :deep(table:not(.benchmark-table table) td:last-child:not(:first-child)) {
  min-width: 13rem;
}
.body :deep(blockquote) {
  margin: 1.4rem 0;
  padding: 0.1rem 0 0.1rem 1.1rem;
  border-left: 2px solid var(--border-strong);
  color: var(--text-soft);
}
.body :deep(hr) {
  margin: 2.5rem 0;
  border: none;
  border-top: 1px solid var(--border);
}
.body :deep(img) {
  max-width: 100%;
  height: auto;
}

.body :deep(.doc-anchor) {
  display: inline-block;
  margin-left: 0.4rem;
  color: var(--text-faint);
  text-decoration: none;
  opacity: 0;
  transition: opacity 120ms ease;
}
.body :deep(.doc-anchor::after) {
  content: '';
  display: inline-block;
  width: 0.58em;
  height: 0.68em;
  transform: skewX(-12deg);
  --line: linear-gradient(currentColor, currentColor);
  background:
    var(--line) 26% 0 / 0.06em 100% no-repeat,
    var(--line) 74% 0 / 0.06em 100% no-repeat,
    var(--line) 0 33% / 100% 0.06em no-repeat,
    var(--line) 0 67% / 100% 0.06em no-repeat;
}
.body :deep(h1:hover .doc-anchor),
.body :deep(h2:hover .doc-anchor),
.body :deep(h3:hover .doc-anchor),
.body :deep(.doc-anchor:focus-visible) {
  opacity: 1;
}

.body :deep(.code-block),
.body :deep(.style-switch),
.body :deep(.pm-switch),
.body :deep(.files-viewer) {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  background: linear-gradient(155deg, var(--wash), transparent 38%), var(--code-bg);
}
.body :deep(.code-block) {
  position: relative;
  margin: 1.4rem 0;
  overflow: hidden;
}
.body :deep(.code-block::before) {
  content: '';
  position: absolute;
  inset: 0 35% auto 0;
  height: 1px;
  background: var(--beam);
  opacity: 0.75;
}
.body :deep(.code-head) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.36rem 0.55rem 0.36rem 0.95rem;
  border-bottom: 1px solid var(--border);
  background: var(--plate);
}
.body :deep(.code-meta) {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
}
.body :deep(.code-path) {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.25rem 0.5rem;
  min-width: 0;
  font-family: var(--mono);
  font-size: 0.76rem;
  line-height: 1.4;
}
.body :deep(.code-path-text) {
  min-width: 0;
  overflow-wrap: anywhere;
}
.body :deep(.code-path-dir) {
  color: var(--text-faint);
}
.body :deep(.code-path-file) {
  color: var(--text-strong);
  font-weight: 600;
}
.body :deep(.code-excerpt) {
  flex: none;
  padding: 0.05rem 0.42rem;
  border: 1px solid color-mix(in srgb, var(--metal) 36%, var(--border));
  border-radius: 999px;
  background: color-mix(in srgb, var(--metal) 11%, transparent);
  color: var(--metal);
  font-size: 0.62rem;
  font-weight: 650;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  line-height: 1.45;
}
.body :deep(.code-lang-name) {
  font-family: var(--mono);
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-soft);
}
.body :deep(.code-block pre) {
  min-width: 0;
  margin: 0;
  padding: 1.15rem 1.35rem;
  overflow-x: auto;
}
.body :deep(.code-block pre code) {
  font-size: 0.87rem;
  line-height: 1.65;
}
@media (max-width: 30rem) {
  .body :deep(.code-head) {
    padding-inline: 0.7rem 0.35rem;
    gap: 0.4rem;
  }
  .body :deep(.code-path) {
    font-size: 0.7rem;
  }
}

.body :deep(.callout) {
  --tone: var(--accent);
  margin: 1.4rem 0;
  padding: 1.1rem 1.4rem;
  border: 1px solid color-mix(in srgb, var(--tone) 30%, transparent);
  border-left: 3px solid var(--tone);
  border-radius: var(--radius-sm);
  background:
    linear-gradient(105deg, color-mix(in srgb, var(--tone) 9%, transparent), transparent),
    var(--bg-raised);
  font-size: 0.95rem;
}
.body :deep(.callout-tip) {
  --tone: var(--ok);
}
.body :deep(.callout-warning) {
  --tone: var(--warning);
}
.body :deep(.callout-danger) {
  --tone: var(--danger);
}
.body :deep(.callout-title) {
  display: flex;
  gap: 0.6rem;
  align-items: baseline;
  margin: 0 0 0.45rem;
  font-weight: 750;
  color: var(--tone);
}
.body :deep(.callout-title::before) {
  content: '◆';
  font-size: 0.75em;
}
.body :deep(.callout > :last-child) {
  margin-bottom: 0;
}

.body :deep(.style-switch),
.body :deep(.pm-switch),
.body :deep(.files-viewer) {
  margin: 1.4rem 0;
  overflow: hidden;
}
.body :deep(.files-tabs) {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
  padding: 0.45rem 0.55rem;
  border-bottom: 1px solid var(--border);
  background: var(--plate);
}
.body :deep(.files-bar) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.3rem 0.55rem 0.3rem 1.35rem;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 65%, transparent);
}
.body :deep(.style-switch-tabs),
.body :deep(.pm-switch-tabs) {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
  padding: 0.4rem 0.5rem;
  border-bottom: 1px solid var(--border);
  background: var(--plate);
}
.body :deep(.pm-switch) {
  container-type: inline-size;
}
.body :deep(.pm-actions) {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin-left: auto;
}
@container (max-width: 34rem) {
  .body :deep(.pm-switch-tabs) {
    gap: 0.15rem;
  }
  .body :deep(.pm-switch-tabs .pm-switch-tab) {
    flex: 1;
    padding-inline: 0.35rem;
  }
  .body :deep(.code-block pre) {
    padding-inline: 1rem;
  }
}

.body :deep(.style-switch-tab),
.body :deep(.pm-switch-tab),
.body :deep(.files-tab) {
  position: relative;
  overflow: hidden;
  font-family: var(--mono);
  font-size: 0.8rem;
  font-weight: 600;
  padding: 0.4rem 0.85rem;
  border: 1px solid transparent;
  border-radius: 6px;
  background: none;
  color: var(--text-soft);
  cursor: pointer;
  transition:
    color 0.24s,
    box-shadow 0.24s;
}
.body :deep(.files-tab) {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.36rem 0.68rem;
  font-size: 0.76rem;
  white-space: nowrap;
}
.body :deep(.files-tab-icon) {
  flex: none;
  display: block;
}
.body :deep(:is(.style-switch-tab, .pm-switch-tab, .files-tab)::before) {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  transform: translateX(-100%);
  background: linear-gradient(
    107deg,
    transparent 27%,
    color-mix(in srgb, var(--sky) 11%, transparent),
    #fff2 48%,
    color-mix(in srgb, var(--violet) 9%, transparent),
    transparent 72%
  );
}
.body :deep(:is(.style-switch-tab, .pm-switch-tab, .files-tab):hover::before) {
  animation: specular 0.85s both;
}
.body :deep(:is(.style-switch-tab, .pm-switch-tab, .files-tab):hover) {
  background: var(--facet);
  box-shadow:
    inset 0 0 0 1px color-mix(in srgb, var(--metal) 25%, transparent),
    inset 0 1px 0 #fff2,
    inset 0 -1px 0 color-mix(in srgb, var(--sky) 18%, transparent);
  color: var(--text-strong);
}
.body :deep(.style-switch-tab[aria-pressed='true']),
.body :deep(.files-tab[aria-selected='true']) {
  border-color: var(--border-strong);
  background: var(--accent-soft);
  box-shadow:
    inset 0 0 0 1px color-mix(in srgb, var(--metal) 25%, transparent),
    inset 0 1px 0 #fff2,
    inset 0 -1px 0 color-mix(in srgb, var(--sky) 18%, transparent);
  color: var(--accent);
}
.body :deep(.style-switch-panel),
.body :deep(.pm-switch-panel),
.body :deep(.files-panel) {
  padding: 0;
}
.body :deep(.files-panel[hidden]) {
  display: none;
}
.body :deep(.style-switch-panel .code-block),
.body :deep(.pm-switch-panel .code-block),
.body :deep(.files-panel .code-block) {
  margin: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.body :deep(.style-switch-panel .code-block::before),
.body :deep(.pm-switch-panel .code-block::before),
.body :deep(.files-panel .code-block::before) {
  display: none;
}

.body :deep(.inline-directive) {
  padding: 0.1em 0.42em;
  border: 1px solid color-mix(in srgb, var(--violet) 38%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--violet) 12%, transparent);
  color: var(--violet);
  font-weight: 600;
  cursor: help;
}
.body :deep(.inline-directive:hover),
.body :deep(.inline-directive:focus-visible) {
  background: color-mix(in srgb, var(--violet) 22%, transparent);
  border-color: color-mix(in srgb, var(--violet) 70%, transparent);
}
.body :deep(.inline-file) {
  padding: 0.08em 0.36em;
  border: 1px solid color-mix(in srgb, var(--sky) 28%, transparent);
  border-radius: 5px;
  background: color-mix(in srgb, var(--sky) 8%, var(--bg-sunken));
  color: var(--text-strong);
}
.body :deep(.flm-code-link) {
  display: inline-flex;
  align-items: center;
  gap: 0.34em;
  padding: 0.06em 0.44em;
  border: 1px solid color-mix(in srgb, var(--accent) 36%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-sunken));
  color: var(--accent-strong);
  font-family: var(--mono);
  font-size: 0.86em;
  font-weight: 650;
  line-height: 1.45;
  text-decoration: none;
  vertical-align: baseline;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;
}
.body :deep(.flm-code-link::before) {
  content: '';
  width: 0.42em;
  height: 0.42em;
  border-radius: 50%;
  background: var(--danger);
  flex: none;
}
.body :deep(.flm-code-link[data-flm-channel='warning']::before) {
  background: var(--warning);
}
.body :deep(.flm-code-link[data-flm-channel='class']::before),
.body :deep(.flm-code-link[data-flm-channel='logs']::before) {
  background: var(--sky);
}
.body :deep(.flm-code-link[data-flm-channel='throws']::before) {
  background: var(--violet);
}
.body :deep(.flm-code-link:hover),
.body :deep(.flm-code-link:focus-visible) {
  background: color-mix(in srgb, var(--accent) 20%, var(--bg-raised));
  border-color: var(--accent);
  color: var(--text-strong);
  text-decoration: none;
}
.body :deep(.proof-anchor) {
  display: block;
  height: 0;
}

.body :deep(.twoslash-hover) {
  cursor: help;
  border-bottom: 1px dotted color-mix(in srgb, var(--accent) 45%, transparent);
  border-radius: 2px;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease;
}
.body :deep(.twoslash-hover:hover),
.body :deep(.twoslash-hover:focus-visible) {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  border-bottom-color: var(--accent);
  outline: none;
}
.body :deep(.twoslash-error) {
  border-bottom: none;
  text-decoration: underline wavy var(--danger);
  text-decoration-thickness: 1.5px;
  text-underline-offset: 3px;
  background: color-mix(in srgb, var(--danger) 12%, transparent);
}
.body :deep(.twoslash-error:hover),
.body :deep(.twoslash-error:focus-visible) {
  background: color-mix(in srgb, var(--danger) 22%, transparent);
}
.body :deep(.twoslash-query-line) {
  display: block;
  margin: 0.2rem 0 0.35rem;
  white-space: pre;
}
.body :deep(.twoslash-query-pad) {
  user-select: none;
}
.body :deep(.twoslash-query-box) {
  position: relative;
  display: inline-flex;
  flex-direction: column;
  gap: 0.2rem;
  max-width: min(38rem, 92%);
  padding: 0.35rem 0.65rem;
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--accent) 9%, var(--bg-raised));
  white-space: pre-wrap;
  vertical-align: top;
}
.body :deep(.twoslash-query-arrow) {
  position: absolute;
  top: -5px;
  left: 0.55rem;
  width: 8px;
  height: 8px;
  border-top: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
  border-left: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
  background: color-mix(in srgb, var(--accent) 9%, var(--bg-raised));
  transform: rotate(45deg);
}
.body :deep(.twoslash-query-type) {
  font-family: var(--mono);
  font-size: 0.78rem;
  color: var(--text-strong);
}
.body :deep(.twoslash-query-docs) {
  font-family: var(--sans);
  font-size: 0.74rem;
  color: var(--text-soft);
}
</style>

<style>
html:not([data-pm]) .body .pm-switch-tab[data-pm='pnpm'],
html[data-pm='pnpm'] .body .pm-switch-tab[data-pm='pnpm'],
html[data-pm='npm'] .body .pm-switch-tab[data-pm='npm'],
html[data-pm='yarn'] .body .pm-switch-tab[data-pm='yarn'],
html[data-pm='bun'] .body .pm-switch-tab[data-pm='bun'] {
  border-color: var(--border-strong);
  background: var(--accent-soft);
  box-shadow:
    inset 0 0 0 1px color-mix(in srgb, var(--metal) 25%, transparent),
    inset 0 1px 0 #fff2,
    inset 0 -1px 0 color-mix(in srgb, var(--sky) 18%, transparent);
  color: var(--accent);
}
html[data-flamme-style='ts'] .body .style-switch-panel[data-style='gql'],
html[data-flamme-style='gql'] .body .style-switch-panel[data-style='ts'],
html:not([data-pm]) .body .pm-switch-panel:not([data-pm='pnpm']),
html[data-pm='pnpm'] .body .pm-switch-panel:not([data-pm='pnpm']),
html[data-pm='npm'] .body .pm-switch-panel:not([data-pm='npm']),
html[data-pm='yarn'] .body .pm-switch-panel:not([data-pm='yarn']),
html[data-pm='bun'] .body .pm-switch-panel:not([data-pm='bun']) {
  display: none;
}
</style>
