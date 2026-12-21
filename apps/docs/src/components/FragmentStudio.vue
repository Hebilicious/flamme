<script setup vapor lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { StudioHover } from '../pierre.js';
import UserHeader from './UserHeader.vue';
import RepoList from './RepoList.vue';
import SourceCode from './SourceCode.vue';

const fragmentStyle = ref<'sfc' | 'file'>('sfc');
const closeScript = ['</', 'script>'].join('');
const closeFragment = ['</', 'fragment>'].join('');

const fragmentStudioHovers: readonly StudioHover[] = [
  {
    text: 'fragmentProp',
    type: 'function fragmentProp<A extends Artifact<"fragment">>(artifact: A): FragmentPropDescriptor<ArtifactKey<A>>',
    docs: 'Runtime Vue prop descriptor typed to the component fragment key.',
  },
  {
    text: 'useFragment',
    type: 'function useFragment<A extends Artifact<"fragment">>(ref: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>, artifact: A): FragmentHandle<ArtifactData<A>>',
    docs: 'Reads masked fragment fields reactively from the normalized cache.',
  },
];

const header = ref(['name', 'avatarUrl', 'bio']);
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

const names = ['UserHeader', 'RepoList', 'StarButton'] as const;
type Part = (typeof names)[number];
const selected = ref<Part>('UserHeader');
const hovered = ref<Part>();
const active = computed(() => hovered.value ?? selected.value);
const repo = ref('flamme');
const size = ref(3);
const limit = ref(size.value);
const paging = computed(() => limit.value > size.value);
const expanded = ref(false);
const change = ref<{ name: string; detail: string }>();
let confirmation: number | undefined;
onBeforeUnmount(() => window.clearTimeout(confirmation));

function select(name: Part) {
  selected.value = name;
  hovered.value = undefined;
}
function inspect(name: string) {
  if (name) repo.value = name;
  select(name ? 'StarButton' : 'RepoList');
}
function preview(name: string) {
  if (name) repo.value = name;
  hovered.value = name ? 'StarButton' : 'RepoList';
}
function toggle(field: string) {
  select('UserHeader');
  expanded.value = true;
  const index = header.value.indexOf(field);
  if (index === -1) header.value.push(field);
  else header.value.splice(index, 1);
}
function setSize(value: number) {
  size.value = value;
  limit.value = value;
  expanded.value = false;
}
function star(name: string, count: number, starred: boolean) {
  inspect(name);
  window.clearTimeout(confirmation);
  const update = name + ' · ' + count + ' stars';
  change.value = { name, detail: update + ' · Optimistic' };
  confirmation = window.setTimeout(() => {
    change.value = { name, detail: update + (starred ? ' · Starred' : ' · Unstarred') };
  }, 550);
}
function checkLogin() {
  select('UserHeader');
  if (diagnostic.value) toggle('login');
  else testing.value = !testing.value;
}

const fragments = computed(() => {
  const raw = {
    UserHeader: `fragment UserHeader on User {
  ${header.value.join(' ')}
}`,
    RepoList: `fragment RepoList${paging.value ? '' : '($first: Int!)'} on User {
  repositories(first: ${paging.value ? size.value : '$first'})${paging.value ? ' @paginate(mode: Infinite)' : ''} {
    edges { node { name language ...StarButton } }
  }
}`,
    StarButton: `fragment StarButton on Repository {
  id
  stargazerCount
  viewerHasStarred
}`,
  };
  if (fragmentStyle.value === 'file') {
    return {
      UserHeader: `# components/UserHeader/UserHeader.gql\n${raw.UserHeader}`,
      RepoList: `# components/RepoList/RepoList.gql\n${raw.RepoList}`,
      StarButton: `# components/StarButton/StarButton.gql\n${raw.StarButton}`,
    };
  }
  return {
    UserHeader: `<fragment lang="graphql">
${raw.UserHeader}
${closeFragment}

<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ user: fragmentProp(UserHeader) });
const { data } = useFragment(() => props.user, UserHeader);
${closeScript}`,
    RepoList: `<fragment lang="graphql">
${raw.RepoList}
${closeFragment}

<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ user: fragmentProp(RepoList) });
const { data } = useFragment(() => props.user, RepoList);
${closeScript}`,
    StarButton: `<fragment lang="graphql">
${raw.StarButton}
${closeFragment}

<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ repo: fragmentProp(StarButton) });
const { data } = useFragment(() => props.repo, StarButton);
${closeScript}`,
  };
});
const route = computed(
  () => `# pages/+page.gql
query RoutePage${paging.value ? '' : '($first: Int! = ' + size.value + ')'} {
  viewer {
    login
    ...UserHeader
    ...RepoList${paging.value ? '' : '(first: $first)'}
  }
}`,
);
const selection = computed(
  () => `query RoutePage {
  viewer {
    ${[...new Set(['login', ...header.value])].join(' ')}
    repositories(first: ${size.value}) {
      edges { node { name language id stargazerCount viewerHasStarred } }
    }
  }
}`,
);
const pagination = computed(
  () => `query RepoList_Pagination_Query(
  $id: ID!, $first: Int = ${size.value}, $after: String
) {
  node(id: $id) {
    ... on User {
      repositories(first: $first, after: $after) {
        edges { node { name language ...StarButton } }
        pageInfo { endCursor hasNextPage }
      }
    }
  }
}`,
);
const showPage = computed(() => paging.value && active.value === 'RepoList');
</script>

<template>
  <div class="studio instrument" :class="active">
    <div class="workspace">
      <div class="preview" @pointerleave="hovered = undefined">
        <div class="title">
          <svg viewBox="0 0 24 21" fill="currentColor" width="21" aria-hidden="true">
            <path d="M0 0h5l7 12L19 0h5L12 21Z" />
            <path d="M5 0h4l3 5 3-5h4l-7 12Z" opacity=".5" />
          </svg>
          Vue preview <small>Pick a component to inspect</small>
        </div>
        <UserHeader
          :fields="header"
          :error="diagnostic"
          :class="{ spotlight: active === 'UserHeader' }"
          @pointermove="hovered = 'UserHeader'"
          @click="select('UserHeader')"
          @focus="select('UserHeader')"
        />
        <RepoList
          :size="size"
          :limit="limit"
          :focus="active === 'StarButton' ? repo : ''"
          :class="{ spotlight: active === 'RepoList' }"
          @inspect="inspect"
          @preview="preview"
          @resize="setSize"
          @more="limit += size"
          @star="star"
        />
      </div>
      <div class="inspector">
        <div class="title">
          <svg
            width="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path d="M9 3H3v6m0 6v6h6m6 0h6v-6m0-6V3h-6M8 8l4 11 2-5 5-2Z" />
          </svg>
          Fragment inspector
          <div class="style-toggle" role="group" aria-label="Fragment authoring style">
            <button
              type="button"
              :aria-pressed="fragmentStyle === 'sfc'"
              @click="fragmentStyle = 'sfc'"
            >
              &lt;fragment&gt; SFC
            </button>
            <button
              type="button"
              :aria-pressed="fragmentStyle === 'file'"
              @click="fragmentStyle = 'file'"
            >
              .gql file
            </button>
          </div>
        </div>
        <div class="editor">
          <div class="tabs" role="group" aria-label="Inspect component">
            <button
              v-for="name in names"
              :key="name"
              type="button"
              :aria-pressed="name === active"
              @click="select(name)"
            >
              {{ name }}
            </button>
          </div>
          <SourceCode
            class="snippet"
            :key="active + ':' + fragmentStyle"
            :source="fragments[active]"
            :lang="fragmentStyle === 'sfc' ? 'vue' : 'graphql'"
            :hovers="fragmentStudioHovers"
          />
          <div
            v-if="active === 'UserHeader'"
            class="fields"
            role="group"
            aria-label="UserHeader fields"
          >
            <button
              v-for="field in ['avatarUrl', 'bio', 'login']"
              :key="field"
              type="button"
              :aria-pressed="header.includes(field)"
              @click="toggle(field)"
            >
              <span aria-hidden="true">{{ header.includes(field) ? '✓' : '+' }}</span> {{ field }}
            </button>
          </div>
          <p v-else-if="active === 'RepoList'" class="explain">
            {{
              paging
                ? 'Pagination uses a fixed page size of ' + size + '. Only the list fetches more.'
                : 'The route passes first = ' +
                  size +
                  ' to RepoList. Change the page size in the preview.'
            }}
          </p>
          <p v-else class="explain" role="status">
            {{
              change?.name === repo
                ? change.detail
                : 'Star a repository to update its count immediately.'
            }}
          </p>
          <div class="wire">
            <b
              ><i class="beacon" />{{
                showPage ? '1 page request · 0 parent refetches' : '1 route request'
              }}</b
            >
            <button
              v-if="!showPage"
              type="button"
              :aria-pressed="expanded"
              @click="expanded = !expanded"
            >
              {{ expanded ? 'Show spreads' : 'View fields' }} ↗
            </button>
          </div>
          <div class="request" :key="showPage ? 'page' : String(expanded)" tabindex="0">
            <SourceCode
              v-if="showPage"
              :source="JSON.stringify({ id: '42', first: size, after: 'c' + (limit - size) })"
              lang="json"
            />
            <SourceCode :source="showPage ? pagination : expanded ? selection : route" />
          </div>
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
        <template v-else>The route selects login. Can UserHeader read it?</template>
      </p>
      <button type="button" class="action" :disabled="checking" @click="checkLogin">
        {{
          diagnostic ? 'Add login to fragment' : testing ? 'Reset check' : 'Try reading user.login'
        }}
        →
      </button>
    </div>
  </div>
</template>

<style scoped>
.studio {
  --ink: var(--accent);
}
.RepoList {
  --ink: var(--sky);
}
.StarButton {
  --ink: var(--accent-strong);
}
.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1.04fr) minmax(0, 1fr);
  gap: clamp(1rem, 2.3vw, 2.3rem);
}
.preview,
.inspector {
  container-type: inline-size;
  display: grid;
  min-height: 33.75rem;
  gap: 0.95rem;
  grid-template-rows: 2rem 10rem minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
}
.inspector {
  grid-template-rows: 2rem minmax(0, 1fr);
}
.style-toggle {
  margin-left: auto;
  display: inline-flex;
  gap: 0.25rem;
  padding: 0.18rem;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--bg-raised);
}
.style-toggle button {
  padding: 0.28rem 0.62rem;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--text-faint);
  font: 600 0.72rem/1 var(--mono);
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}
.style-toggle button[aria-pressed='true'] {
  background: var(--accent-soft);
  color: var(--text-strong);
}
.title,
.fields,
.wire,
.wire b,
.challenge,
.challenge strong {
  display: flex;
  align-items: center;
  gap: 0.68rem;
}
.title {
  font-weight: 750;
  font-size: 1.04rem;
  letter-spacing: -0.02em;
  color: var(--text-strong);
}
.title svg {
  color: var(--accent);
}
.inspector .title svg {
  color: var(--ink);
}
.title small {
  margin-left: auto;
  color: var(--text-soft);
  font: 550 0.79rem var(--sans);
  letter-spacing: normal;
}
.preview :deep(.spotlight) {
  position: relative;
  box-shadow: 0 0 22px color-mix(in srgb, var(--ink) 19%, transparent);
}
.preview :deep(.spotlight)::after {
  content: '';
  position: absolute;
  pointer-events: none;
  inset: 0;
  border-radius: inherit;
  padding: 1.5px;
  background: var(--prism);
  mask:
    linear-gradient(#000 0 0) content-box,
    linear-gradient(#000 0 0);
  mask-composite: exclude;
}
.preview :deep(.error)::after {
  background: var(--danger);
}
.editor,
.challenge {
  --pad: clamp(0.8rem, 1.55vw, 1.55rem);
  border: 1px solid transparent;
  border-radius: 12px;
  background:
    radial-gradient(ellipse at 82% 110%, #a887ff0e, transparent 52%),
    linear-gradient(135deg, color-mix(in srgb, var(--ink) 5%, var(--code-bg)), var(--code-bg) 55%)
      padding-box,
    var(--edge) border-box;
  box-shadow: var(--glint);
  min-width: 0;
}
.editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: 3.2rem minmax(8.55rem, auto) 3.7rem 3.5rem minmax(0, 1fr);
}
.tabs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-bottom: 1px solid var(--border);
}
.editor button {
  background: none;
  color: var(--text-soft);
  border: none;
  font: 650 0.85rem var(--sans);
}
.tabs button {
  border-radius: 9px 9px 0 0;
  font-family: var(--mono);
  padding: 0;
}
.tabs button[aria-pressed='true'] {
  color: var(--ink);
  background:
    var(--prism) bottom / 100% 2px no-repeat,
    var(--lit);
  box-shadow: var(--glint);
}
.tabs button:hover,
.wire button:hover {
  color: var(--text-strong);
}
.snippet,
.request {
  padding: 0.9rem var(--pad) 0.2rem;
  overflow: auto;
  scrollbar-width: thin;
}
.snippet {
  align-content: center;
}
.request {
  padding-top: 0;
  padding-bottom: 1rem;
}
.request .source + .source {
  margin-top: 0.5rem;
}
.fields,
.explain {
  padding: 0 var(--pad) 0.8rem;
}
.fields button {
  border: 1px solid var(--border-strong);
  font: 0.81rem var(--mono);
  border-radius: 7px;
  padding: 0.55rem 0.8rem;
}
.fields button:is([aria-pressed='true'], :hover) {
  color: var(--ink);
  background: var(--lit);
  border-color: color-mix(in srgb, var(--ink) 46%, transparent);
  box-shadow: var(--glint);
}
p {
  margin: 0;
  color: var(--text-soft);
  line-height: 1.5;
  font-size: 0.9rem;
}
.explain {
  align-content: center;
  font-size: 0.85rem;
  overflow: auto;
}
.wire {
  border-top: 1px solid var(--border);
  justify-content: space-between;
  padding: 0 var(--pad);
  color: var(--accent);
  font-size: 0.85rem;
}
.wire button {
  font-size: 0.79rem;
  padding: 0;
}
.challenge {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) 13rem;
  gap: 1.5rem;
  padding: 0 var(--pad);
  margin-top: 1.2rem;
  height: 5.6rem;
  --ink: var(--metal);
}
.challenge strong {
  font-size: 0.96rem;
  color: var(--text-strong);
}
.challenge b {
  font: 800 0.92rem var(--sans);
  color: #291309;
  border-radius: 5px;
  background: linear-gradient(130deg, #fff5c2, #ffb13e 68%, #ff8222);
  box-shadow:
    inset 0 1px #fffc,
    0 0 14px #ff821326;
  padding: 0.7rem 0.25rem 0.14rem 0.6rem;
}
.challenge p {
  max-height: 100%;
  overflow: auto;
}
.error {
  --ink: var(--danger);
}
.valid {
  --ink: var(--sky);
}
:is(.valid, .error) p {
  color: var(--ink);
}
.action {
  font-size: 0.85rem;
  padding-inline: 0.3rem;
}
@container (max-width: 25rem) {
  .title {
    font-size: 0.9rem;
    gap: 0.4rem;
  }
  .title small {
    font-size: 0.68rem;
  }
  .tabs button,
  .wire {
    font-size: 0.73rem;
  }
  .fields {
    gap: 0.35rem;
  }
  .fields button {
    font-size: 0.74rem;
    padding: 0.5rem 0.55rem;
  }
  .editor .source {
    font-size: 0.73rem;
  }
  .explain {
    font-size: 0.78rem;
  }
}
@media (max-width: 58rem) {
  .workspace {
    grid-template-columns: minmax(0, 1fr);
  }
  .preview {
    height: 30rem;
    grid-template-rows: 2rem 8.5rem minmax(0, 1fr);
  }
  .inspector {
    height: 31rem;
  }
  .challenge {
    grid-template-columns: minmax(0, 1fr);
    height: 11.5rem;
    grid-template-rows: 2rem minmax(0, 1fr) 2.8rem;
    gap: 0.35rem;
    padding: 0.9rem;
  }
}
@media (max-width: 35rem) {
  .studio {
    padding: 0.8rem;
  }
  .preview,
  .inspector {
    gap: 0.68rem;
  }
  .preview {
    height: 27rem;
    grid-template-rows: 2rem 7.8rem minmax(0, 1fr);
  }
  .inspector {
    height: 29.5rem;
  }
  .editor {
    grid-template-rows: 2.65rem 7rem 3.3rem 3rem minmax(0, 1fr);
  }
  .challenge {
    margin-top: 0.9rem;
  }
  .challenge p {
    font-size: 0.83rem;
  }
}
@container (max-width: 19rem) {
  .preview .title small {
    display: none;
  }
  .tabs button,
  .fields button {
    font-size: 0.67rem;
  }
  .fields button {
    padding: 0.45rem;
  }
}
</style>
