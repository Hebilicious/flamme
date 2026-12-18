<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import SourceCode from './SourceCode.vue';

const header = ref(['name', 'avatarUrl']);
const stars = ref(['stargazerCount', 'viewerHasStarred']);
const testing = ref(false);
const diagnostic = ref('');
const checking = ref(false);
const unavailable = ref(false);
let worker: Worker | undefined;
let revision = 0;
const headerType = computed(
  () => `type UserHeader$data = {
  ${header.value.map((field) => field + ': string').join('\n  ')}
}`,
);
watch([testing, headerType], ([active, shape]) => {
  revision++;
  diagnostic.value = '';
  if (!active) {
    checking.value = false;
    return;
  }
  checking.value = true;
  unavailable.value = false;
  function fail() {
    checking.value = false;
    unavailable.value = true;
    testing.value = false;
    worker?.terminate();
    worker = undefined;
  }
  try {
    if (!worker) {
      worker = new Worker(new URL('../mask-check.ts', import.meta.url), { type: 'module' });
      worker.addEventListener('message', (event: MessageEvent<{ id: number; message: string }>) => {
        if (event.data.id !== revision) return;
        checking.value = false;
        diagnostic.value = event.data.message;
      });
      worker.addEventListener('error', fail);
    }
    worker.postMessage(
      { id: revision, source: shape + '\ndeclare const user: UserHeader$data\nuser.login' },
      { transfer: [] },
    );
  } catch {
    fail();
  }
});
onBeforeUnmount(() => worker?.terminate());
function toggle(fields: string[], field: string) {
  const i = fields.indexOf(field);
  if (i === -1) fields.push(field);
  else fields.splice(i, 1);
}
const size = ref(6);
const page = ref(1);
const tabs = ['RoutePage', 'Types', 'Pagination'] as const;
const tab = ref<(typeof tabs)[number]>('RoutePage');
const templates = ref(false);
const paging = computed(() => tab.value === 'Pagination');
const connection = computed(() =>
  paging.value
    ? `repositories(first: ${size.value}) @paginate(mode: Infinite)`
    : 'repositories(first: $first)',
);
const fragments = computed(() => [
  {
    name: 'UserHeader',
    definition: `fragment UserHeader on User {
  ${header.value.join(' ')}
}`,
    template: `<template>${header.value.includes('avatarUrl') ? '\n  <img :src="user.avatarUrl" alt="" />' : ''}
  <h2>{{ user.name }}${header.value.includes('login') ? ' · {{ user.login }}' : ''}</h2>${header.value.includes('bio') ? '\n  <p>{{ user.bio }}</p>' : ''}
</template>`,
    choices: ['avatarUrl', 'bio', 'login'],
    fields: header.value,
  },
  {
    name: 'RepoList',
    definition: `fragment RepoList${paging.value ? '' : '($first: Int!)'} on User {
  ${connection.value} {
    edges { node { name ...StarButton } }
  }
}`,
    template: `<template>
  <li v-for="{ node } in repos.edges" :key="node.name">
    {{ node.name }} <StarButton :repo="node" />
  </li>${paging.value ? '\n  <button @click="loadNextPage()">More</button>' : ''}
</template>`,
  },
  {
    name: 'StarButton',
    definition: `fragment StarButton on Repository {
  id ${stars.value.join(' ')}
}`,
    template: `<template>
  <button @click="star(repo.id)"${stars.value.includes('viewerHasStarred') ? '\n    :aria-pressed="repo.viewerHasStarred"' : ''}>★${stars.value.includes('stargazerCount') ? ' {{ repo.stargazerCount }}' : ''}</button>
</template>`,
    choices: ['stargazerCount', 'viewerHasStarred'],
    fields: stars.value,
  },
]);
const route = computed(
  () => `query RoutePage {
  viewer {
    login
    ...UserHeader
    ...RepoList(first: ${size.value})
  }
}

${fragments.value.map(({ definition }) => definition).join('\n')}`,
);
const types = computed(
  () => `type RoutePage$result = {
  viewer: { login: string }
    & UserHeader$key & RepoList$key
}

${headerType.value}

type RepoList$data = {
  repositories: {
    edges: { node: { name: string } & StarButton$key }[]
  }
}

type StarButton$data = {
  id: string${stars.value.map((field) => '\n  ' + field + (field === 'stargazerCount' ? ': number' : ': boolean')).join('')}
}`,
);
const pagination = computed(
  () => `query RepoList_Pagination_Query(
  $id: ID!, $first: Int = ${size.value}, $after: String
) {
  node(id: $id) {
    ... on User {
      repositories(first: $first, after: $after) {
        edges { node { name ...StarButton } }
        pageInfo { endCursor hasNextPage }
      }
    }
  }
}`,
);
const variables = computed(() =>
  JSON.stringify({
    id: '42',
    first: size.value,
    after: 'c' + (page.value - 1) * size.value,
  }),
);
function setSize(value: number) {
  size.value = value;
  page.value = 1;
  tab.value = 'RoutePage';
}
function loadNextPage() {
  tab.value = 'Pagination';
  page.value++;
}
</script>

<template>
  <div class="studio instrument">
    <div class="assembly">
      <div class="sources">
        <div class="toolbar">
          <div class="switches">
            <button type="button" :aria-pressed="!templates" @click="templates = false">
              Fragments
            </button>
            <button type="button" :aria-pressed="templates" @click="templates = true">
              Templates
            </button>
          </div>
          <small>Simulation</small>
        </div>
        <div v-for="part in fragments" :key="part.name" class="sheet" :class="part.name">
          <div class="file">
            <svg viewBox="0 0 24 21" fill="currentColor" aria-hidden="true">
              <path d="M0 0h5l7 12L19 0h5L12 21Z" />
              <path d="M5 0h4l3 5 3-5h4l-7 12Z" opacity=".5" />
            </svg>
            {{ part.name }}.vue
          </div>
          <SourceCode
            :source="templates ? part.template : part.definition"
            :lang="templates ? 'vue' : 'graphql'"
          />
          <div v-if="part.fields" class="fields" role="group" :aria-label="part.name + ' fields'">
            <button
              v-for="field in part.choices"
              :key="field"
              type="button"
              :aria-pressed="part.fields.includes(field)"
              @click="toggle(part.fields, field)"
            >
              <span aria-hidden="true">{{ part.fields.includes(field) ? '✓' : '+' }}</span
              >{{ field }}
            </button>
          </div>
          <div v-else class="fields" role="group" aria-label="RepoList arguments and pagination">
            <span>first</span>
            <button
              v-for="n in [3, 6, 12]"
              :key="n"
              type="button"
              :aria-pressed="n === size"
              :aria-label="'first: ' + n"
              @click="setSize(n)"
            >
              {{ n }}
            </button>
            <button type="button" class="paginate" @click="loadNextPage">Load next page ↓</button>
          </div>
        </div>
      </div>
      <svg
        class="merge"
        aria-hidden="true"
        viewBox="0 0 150 500"
        preserveAspectRatio="none"
        fill="none"
      >
        <defs>
          <linearGradient id="prism-faces" x1="0" x2="1" y1="0" y2="1">
            <stop stop-color="var(--sky)" />
            <stop offset=".44" stop-color="var(--text-strong)" />
            <stop offset=".56" stop-color="var(--accent)" />
            <stop offset="1" stop-color="var(--violet)" />
          </linearGradient>
        </defs>
        <g
          v-for="(path, i) in [
            'M0 70 C53 70 30 250 75 250H150',
            'M0 250H150',
            'M0 430 C53 430 30 250 75 250H150',
          ]"
          :key="path"
          :stroke="['var(--sky)', 'var(--ok)', 'var(--violet)'][i]"
        >
          <path :d="path" stroke-width="8" opacity=".07" />
          <path :d="path" stroke-width="1.4" opacity=".6" />
          <path :d="path" pathLength="100" class="packet" stroke-width="3" />
        </g>
        <g stroke="url(#prism-faces)" transform="translate(75 250)">
          <circle r="38" opacity=".3" />
          <circle class="orbit" r="32" stroke-dasharray="8 5 1 5" stroke-width="2" />
          <path d="M-23 0 0 -28 23 0 0 28Z" fill="var(--code-bg)" stroke-width="1.7" />
          <path d="M0 -28 -11 0 0 28 11 0Z" fill="url(#prism-faces)" opacity=".85" />
          <path d="M-23 0H23M0 -28V28M-23 0 0 -13 23 0 0 13Z" />
        </g>
      </svg>
      <div class="inspector">
        <div class="switches">
          <button
            v-for="item in tabs"
            :key="item"
            type="button"
            :aria-pressed="tab === item"
            @click="tab = item"
          >
            {{ item }}
          </button>
        </div>
        <div class="output">
          <div class="status">
            <i class="beacon" />
            <b>1 route request</b>
            <span>{{ paging ? 'RepoList × ' + (page - 1) : '3 fragments' }}</span>
          </div>
          <div class="preview" :key="tab" tabindex="0">
            <template v-if="paging">
              <SourceCode
                lang="typescript"
                :source="`const { loadNextPage } = usePaginatedFragment(\n  () => props.user, RepoList\n)\nawait loadNextPage()`"
              />
              <SourceCode v-if="page > 1" :source="variables" lang="json" />
              <SourceCode :source="pagination" />
            </template>
            <SourceCode
              v-else
              :source="tab === 'Types' ? types : route"
              :lang="tab === 'Types' ? 'typescript' : 'graphql'"
            />
          </div>
          <p aria-live="polite">
            <template v-if="paging"
              ><b>{{ page * size }} repositories</b> · Page {{ page }}. Here
              <code>@paginate</code> uses a fixed page size. Only RepoList fetches more.</template
            >
            <template v-else-if="tab === 'Types'"
              >The parent passes each child a typed key. Only StarButton reads its own star
              fields.</template
            >
            <template v-else
              >Flamme binds <b>first: {{ size }}</b> at the spread and sends all three fragments in
              one typed request.</template
            >
          </p>
        </div>
      </div>
    </div>
    <div
      class="challenge"
      :class="{ error: diagnostic || unavailable, valid: testing && !diagnostic && !checking }"
    >
      <strong><b>TS</b> Fragment masking</strong>
      <p role="status">
        <template v-if="diagnostic">{{ diagnostic }}</template>
        <template v-else-if="checking">Checking user.login with TypeScript…</template>
        <template v-else-if="unavailable"
          >TypeScript could not load. Try again to check this read.</template
        >
        <template v-else-if="testing">✓ UserHeader selects login. This read is valid.</template>
        <template v-else>Can UserHeader read the parent’s <code>login</code> field?</template>
      </p>
      <button
        type="button"
        class="action"
        :disabled="checking"
        @click="diagnostic ? toggle(header, 'login') : (testing = !testing)"
      >
        {{ diagnostic ? 'Add login to fragment' : testing ? 'Reset check' : 'Check user.login' }} →
      </button>
    </div>
  </div>
</template>

<style scoped>
.assembly {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 12% minmax(0, 1fr);
  background: radial-gradient(
    circle 10rem at 50%,
    color-mix(in srgb, var(--sky) 9%, transparent),
    transparent
  );
}
.sources,
.inspector {
  display: grid;
  grid-template-rows: 3rem 10rem 13.5rem 10rem;
  gap: 0.85rem;
  min-width: 0;
}
.inspector {
  grid-template-rows: 3rem minmax(0, 1fr);
}
@media (min-width: 58.01rem) {
  .inspector {
    contain: size;
  }
}
.toolbar,
.file,
.fields,
.challenge,
strong,
.status {
  display: flex;
  align-items: center;
  gap: 0.6rem;
}
.toolbar,
.status {
  justify-content: space-between;
}
small,
.fields {
  font: 0.78rem var(--mono);
  color: var(--text-soft);
}
.switches {
  align-self: center;
}
.sheet,
.output,
.challenge {
  --ink: var(--sky);
  display: grid;
  align-items: center;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 0.48rem;
  padding: 1rem 1.25rem;
  min-width: 0;
  border: 1px solid color-mix(in srgb, var(--ink) 30%, transparent);
  border-radius: 12px;
  background:
    linear-gradient(120deg, color-mix(in srgb, var(--ink) 7%, transparent), transparent 60%),
    var(--code-bg);
  box-shadow:
    inset 0 1px #fff1,
    0 5px 12px #0001;
}
.RepoList,
.valid {
  --ink: var(--ok);
}
.StarButton {
  --ink: var(--violet);
}
.sheet .source {
  overflow: auto;
  max-height: 100%;
  line-height: 1.38;
}
.file,
strong {
  font-size: 0.96rem;
  font-weight: 750;
  color: var(--text-strong);
  line-height: 1.25;
}
.file svg {
  width: 1.15rem;
  color: var(--ink);
}
.fields {
  gap: 0.4rem;
  flex-wrap: wrap;
}
.fields button {
  display: inline-flex;
  gap: 0.35rem;
  align-items: center;
  padding: 0.42rem 0.65rem;
  color: var(--text-soft);
  background: var(--bg-raised);
  border: 1px solid var(--border);
  border-radius: 2rem;
  transition:
    background 0.2s,
    border-color 0.2s;
}
.fields button:is(:hover, [aria-pressed='true']) {
  background: color-mix(in srgb, var(--ink) 11%, var(--code-bg));
  border-color: color-mix(in srgb, var(--ink) 55%, transparent);
  color: var(--ink);
}
.fields button span {
  width: 1ch;
  text-align: center;
}
.fields .paginate {
  margin-left: auto;
  border-radius: 7px;
  font: 700 0.82rem/1.2 var(--sans);
  color: var(--ok);
  border-color: color-mix(in srgb, var(--ok) 44%, transparent);
}
.merge {
  width: 100%;
  height: calc(100% - 3.85rem);
  margin-top: 3.85rem;
  min-height: 0;
}
.packet {
  stroke-dasharray: 12 108;
  animation: transmit 2.3s ease-in-out infinite;
  filter: drop-shadow(0 0 4px var(--sky));
}
.orbit {
  transform-box: fill-box;
  transform-origin: center;
  animation: spin 35s linear infinite;
}
.output {
  --ink: var(--accent);
  padding: 0;
  position: relative;
  gap: 0;
}
.output::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  width: 65%;
  height: 1px;
  background: var(--beam);
}
.status {
  padding: 0.9rem 1.35rem;
  border-bottom: 1px solid var(--border);
  color: var(--accent);
  font: 0.84rem/1.5 var(--mono);
}
.status span {
  margin-left: auto;
  color: var(--text-soft);
}
.preview {
  align-self: stretch;
  overflow: auto;
  scrollbar-width: thin;
  padding: 1rem 1.35rem;
}
.preview .source {
  line-height: 1.46;
}
.preview .source + .source {
  margin-top: 0.9rem;
  border-top: 1px solid var(--border);
  padding-top: 0.9rem;
}
p {
  font-size: 0.885rem;
  line-height: 1.55;
  margin: 0;
  color: var(--text-soft);
}
.output p {
  display: block;
  height: 5.5rem;
  border-top: 1px solid var(--border);
  padding: 0.75rem 1.35rem;
  align-content: center;
  overflow: auto;
}
p b {
  color: var(--accent);
}
.challenge {
  grid-template-rows: 4rem;
  grid-template-columns: auto 1fr 13rem;
  margin-top: 1rem;
  gap: 1.6rem;
  padding-block: 0.55rem;
}
.challenge p {
  color: var(--ink);
}
strong b {
  font: 800 0.92rem var(--sans);
  color: var(--bg);
  border-radius: 5px;
  background: var(--sky);
  padding: 0.7rem 0.25rem 0.14rem 0.6rem;
}
.error {
  --ink: var(--danger);
}
.action {
  font-size: 0.85rem;
  padding-inline: 0.4rem;
}
@media (max-width: 70rem) {
  .sheet {
    padding: 0.85rem;
  }
  .fields {
    font-size: 0.72rem;
    gap: 0.25rem;
  }
  .fields button {
    padding: 0.42rem 0.45rem;
  }
  .challenge {
    gap: 0.85rem;
  }
  .output p {
    font-size: 0.82rem;
  }
}
@media (max-width: 58rem) {
  .assembly {
    grid-template-columns: minmax(0, 1fr);
  }
  .merge {
    display: none;
  }
  .sources {
    grid-template-rows: 3rem 10rem 14rem 10rem;
  }
  .inspector {
    grid-template-rows: 3rem 30rem;
    margin-top: 1.25rem;
  }
  .challenge {
    grid-template-columns: 1fr;
    grid-template-rows: auto 4.6rem auto;
    padding: 1rem;
    gap: 0.45rem;
  }
  .challenge p {
    max-height: 100%;
    overflow: auto;
  }
  .status {
    font-size: 0.75rem;
    padding: 0.75rem 1rem;
  }
  .preview {
    padding: 0.9rem 1rem;
  }
  .output p {
    height: 6.8rem;
    padding: 0.6rem 1rem;
  }
}
@media (max-width: 35rem) {
  .toolbar small {
    display: none;
  }
  .sheet {
    padding: 0.75rem;
  }
  .fields {
    font-size: 0.69rem;
  }
  .fields button {
    gap: 0.25rem;
    padding: 0.48rem 0.42rem;
  }
  .fields .paginate {
    font-size: 0.77rem;
  }
  .switches button {
    padding-inline: 0.5rem;
  }
  .file {
    font-size: 0.9rem;
  }
  .sheet .source {
    font-size: 0.72rem;
  }
}
@media (max-width: 23rem) {
  .sources {
    grid-template-rows: 3rem 10rem 17rem 12rem;
  }
  .fields .paginate {
    margin: 0;
  }
  .switches button {
    font-size: 0.72rem;
    padding-inline: 0.36rem;
  }
}
</style>
