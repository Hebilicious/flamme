<script setup vapor lang="ts">
import { ref } from 'vue';
import Home from '../pages/+page.gql';
import SourceCode from './SourceCode.vue';

const aheadOfTime = ref(true);
const site = Home.selection.fields?.['site']?.selection;
const selection = `{
  "fields": {
${Object.entries(site?.fields ?? {})
  .map(([name, field]) => `    "${name}": ${JSON.stringify(field)}`)
  .join(',\n')}
  },
  "scalarKeys": ${JSON.stringify(site?.scalarKeys)}
}`;
const runtime = `import { parse } from 'graphql';

const document = parse(\`
  query Home {
    site { name tagline }
  }
\`);`;
</script>

<template>
  <div class="instrument studio">
    <div class="toolbar">
      <div class="switches" role="group" aria-label="GraphQL client">
        <button type="button" :aria-pressed="aheadOfTime" @click="aheadOfTime = true">
          Flamme (Rust AOT)
        </button>
        <button type="button" :aria-pressed="!aheadOfTime" @click="aheadOfTime = false">
          Traditional runtime client
        </button>
      </div>
      <a href="/client-benchmarks">View measured benchmarks <span aria-hidden="true">↗</span></a>
    </div>

    <ol class="pipeline" :class="{ runtime: !aheadOfTime }">
      <li>
        <svg viewBox="0 0 130 100" aria-hidden="true">
          <path class="dim" d="M31 31V17h48l17 17v44H81" />
          <path class="paper" d="M22 26h44l18 18v43H22z" />
          <path d="M66 26v18h18M33 39h20m-20 9h26m-19 9h27m-27 9h20m-27 9h16" />
          <path class="lit" d="m99 46-11 10 11 10m10-20 11 10-11 10" />
        </svg>
        <div>
          <small>Source</small>
          <h3>GraphQL documents</h3>
          <p>Write a <code>.gql</code> file or a Vue <code>&lt;fragment&gt;</code> block.</p>
        </div>
      </li>
      <li>
        <svg viewBox="0 0 130 100" aria-hidden="true">
          <g v-if="aheadOfTime">
            <circle class="dim" cx="65" cy="50" r="45" stroke-dasharray="1 5.43" stroke-width="3" />
            <path class="paper" d="M65 11 99 30v40L65 89 31 70V30z" />
            <path class="dim" d="m31 30 34 20 34-20M65 50v39M31 70l68-40M31 30l68 40" />
            <path class="core lit" d="m65 29 18 10v22L65 71 47 61V39z" />
            <path d="M58 44h9a5 5 0 0 1 0 10h-9m3-10v16m6-6 5 6" stroke-width="2.5" />
          </g>
          <g v-else>
            <path class="dim" d="m65 13 41 21v36L65 91 24 70V34zM24 34l41 21 41-21M65 55v36" />
            <path d="m44 23 41 21v12m-39-4-8 6 8 7m42-4 6 3-6 9" />
          </g>
        </svg>
        <div>
          <small>Build</small>
          <h3>{{ aheadOfTime ? 'Rust compiler' : 'Bundle query text' }}</h3>
          <p>
            {{
              aheadOfTime
                ? 'Check queries against the schema and precompute field types and cache keys.'
                : 'Package the document string and a GraphQL parser with the app.'
            }}
          </p>
        </div>
      </li>
      <li>
        <svg viewBox="0 0 130 100" aria-hidden="true">
          <rect x="10" y="12" width="110" height="76" rx="8" class="paper" />
          <path class="dim" d="M10 28h110" />
          <path d="M19 20h1m5 0h1m5 0h1" stroke-width="2.5" />
          <g v-if="aheadOfTime">
            <rect
              v-for="y in [37, 52, 67]"
              :key="y"
              x="26"
              :y="y"
              width="78"
              height="11"
              rx="2"
              class="core"
            />
            <path class="lit" d="M33 42.5h11m8 0h21M33 57.5h11m8 0h41M33 72.5h11m8 0h30" />
          </g>
          <g v-else>
            <path d="M65 37v10H42v12m23-12h23v12M42 59v7H30v9m12-9h12v9m34-16v7H76v9m12-9h12v9" />
            <g class="core">
              <circle cx="65" cy="37" r="4" />
              <circle cx="42" cy="57" r="4" />
              <circle cx="88" cy="57" r="4" />
              <circle v-for="x in [30, 54, 76, 100]" :key="x" :cx="x" cy="75" r="4" />
            </g>
          </g>
        </svg>
        <div>
          <small>Browser</small>
          <h3>{{ aheadOfTime ? 'Read the selection' : 'Parse the document' }}</h3>
          <p>
            {{
              aheadOfTime
                ? 'The cache reads the compiled fields directly. The query text goes on the wire.'
                : 'Build an abstract syntax tree (AST) and walk it to find the requested fields.'
            }}
          </p>
        </div>
      </li>
    </ol>

    <details open>
      <summary>
        <span>Inspect {{ aheadOfTime ? 'the compiled selection' : 'the runtime document' }}</span>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" /></svg>
      </summary>
      <div class="inspector">
        <div class="description">
          <span class="eyebrow">Home · site</span>
          <h3>{{ aheadOfTime ? 'A field map' : 'A parser call' }}</h3>
          <p v-if="aheadOfTime">
            This is the <code>site</code> selection from this page’s own query. Rust adds
            <code>__typename</code> and lists the scalar fields in read order.
          </p>
          <p v-else>
            This example parses the same fields in the browser. The client needs the parser code and
            the query string to create a <code>DocumentNode</code>.
          </p>
        </div>
        <SourceCode
          class="source-view"
          :source="aheadOfTime ? selection : runtime"
          :lang="aheadOfTime ? 'json' : 'typescript'"
        />
      </div>
    </details>
  </div>
</template>

<style scoped>
.toolbar,
summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}
.toolbar {
  flex-wrap: wrap;
}
a {
  color: var(--accent);
  text-underline-offset: 0.25rem;
  font-size: 0.87rem;
  font-weight: 650;
}
.pipeline {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 1.75rem 0 2.25rem;
  padding: 0;
  list-style: none;
  background: radial-gradient(ellipse at 50% 40%, var(--wash), transparent 50%);
}
li {
  position: relative;
  text-align: center;
  padding: 0 1rem;
}
li + li::before {
  content: '';
  position: absolute;
  top: 3.75rem;
  right: calc(50% + 5rem);
  width: calc(100% - 10rem);
  height: 1px;
  background: linear-gradient(90deg, var(--border-strong), var(--accent-bright));
}
li + li::after {
  content: '';
  position: absolute;
  top: calc(3.75rem - 3px);
  right: calc(50% + 5rem);
  width: 7px;
  height: 7px;
  border-top: 1px solid var(--accent-bright);
  border-right: 1px solid var(--accent-bright);
  transform: rotate(45deg);
}
svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--accent);
}
li svg {
  height: 7.5rem;
  width: 100%;
  display: block;
  margin-bottom: 0.7rem;
}
.dim {
  stroke: var(--metal);
  opacity: 0.65;
}
.paper {
  fill: var(--code-bg);
}
.core {
  fill: var(--accent-soft);
}
.lit {
  filter: drop-shadow(0 0 6px var(--accent-bright));
}
.runtime li:nth-child(2) svg {
  color: var(--text-soft);
}
small {
  color: var(--metal);
  font: 600 0.72rem/1.4 var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.14em;
}
h3 {
  margin: 0.4rem 0 0.55rem;
  font-size: clamp(1.1rem, 1.55vw, 1.4rem);
  letter-spacing: -0.035em;
  line-height: 1.3;
}
p {
  margin: 0 auto;
  color: var(--text-soft);
  font-size: 0.93rem;
  line-height: 1.65;
  text-wrap: pretty;
  overflow-wrap: anywhere;
}
li p {
  max-width: 30ch;
  text-wrap: balance;
}
details {
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}
summary {
  cursor: pointer;
  list-style: none;
  padding: 0.95rem 1.25rem;
  font-size: 0.93rem;
  font-weight: 650;
  color: var(--text-strong);
}
summary::-webkit-details-marker {
  display: none;
}
summary:hover {
  color: var(--accent);
}
summary svg {
  width: 1rem;
  flex-shrink: 0;
}
details[open] summary svg {
  transform: rotate(180deg);
}
.inspector {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2.3fr);
  border-top: 1px solid var(--border);
}
.description,
.source-view {
  padding: clamp(1rem, 2vw, 1.5rem);
}
.description {
  border-right: 1px solid var(--border);
  background: var(--wash);
}
.source-view {
  align-self: center;
  font-size: 0.8rem;
}
@media (max-width: 54rem) {
  .pipeline,
  .inspector {
    grid-template-columns: minmax(0, 1fr);
  }
  .pipeline {
    gap: 1.6rem;
    margin: 1.5rem 0;
  }
  li {
    display: grid;
    grid-template-columns: 22% minmax(0, 1fr);
    gap: 1rem;
    align-items: center;
    padding: 0;
    text-align: left;
  }
  li + li::before {
    width: 1px;
    height: 1.5rem;
    top: -1.55rem;
    left: 11%;
    background: linear-gradient(var(--border), var(--accent-bright));
  }
  li + li::after {
    top: -0.5rem;
    left: calc(11% - 3px);
    transform: rotate(135deg);
  }
  li p {
    max-width: none;
    text-wrap: pretty;
  }
  li svg {
    margin: 0;
    height: auto;
    max-height: 5.5rem;
  }
  .description {
    border: 0;
    border-bottom: 1px solid var(--border);
  }
}
@media (max-width: 35rem) {
  .switches {
    display: grid;
    width: 100%;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
  }
  .switches button {
    line-height: 1.4;
  }
  .source-view {
    font-size: 0.74rem;
  }
}
</style>
