<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import SourceCode from './SourceCode.vue';

const header = ref(['name', 'avatarUrl']);
const repo = ref(['name', 'stars']);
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
  if (!active) return;
  checking.value = true;
  unavailable.value = false;
  function fail() {
    checking.value = false;
    unavailable.value = true;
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
const components = computed(() => [
  {
    name: 'UserHeader',
    choices: ['avatarUrl', 'bio', 'login'],
    fields: header.value,
    target: 'User',
  },
  {
    name: 'RepoList',
    choices: ['stars', 'url'],
    fields: repo.value,
    target: 'User.repositories',
  },
]);
function toggle(fields: string[], field: string) {
  const i = fields.indexOf(field);
  if (i === -1) fields.push(field);
  else fields.splice(i, 1);
}
const operation = computed(
  () => `query RoutePage {
  viewer {
    login
    ...UserHeader
    ...RepoList
  }
}

fragment UserHeader on User {
  ${header.value.join(' ')}
}
fragment RepoList on User {
  repositories { ${repo.value.join(' ')} }
}`,
);
const types = computed(
  () => `type RoutePage$result = {
  viewer: { login: string }
    & UserHeader$key & RepoList$key
}

${headerType.value}
type RepoList$data = {
  repositories: {
    ${repo.value.map((field) => field + (field === 'stars' ? ': number' : ': string')).join('\n    ')}
  }[]
}`,
);
const showTypes = ref(false);
</script>

<template>
  <div class="studio instrument">
    <div class="assembly">
      <div class="source-tree">
        <div class="sheet root">
          <div class="file">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              aria-hidden="true"
            >
              <path d="M12 2 21 7v10l-9 5-9-5V7Zm0 0L3 17h18L12 2Z" />
              <circle
                v-for="[x, y] in [
                  [12, 2],
                  [3, 17],
                  [21, 17],
                ]"
                :key="x"
                :cx="x"
                :cy="y"
                r="2"
                fill="currentColor"
              />
            </svg>
            RoutePage.vue <small>Parent query</small>
          </div>
          <SourceCode source="viewer { login ...UserHeader ...RepoList }" />
        </div>
        <div v-for="part in components" :key="part.name" class="sheet" :class="part.name">
          <div class="file">
            <svg viewBox="0 0 24 21" fill="currentColor" aria-hidden="true">
              <path d="M0 0h5l7 12L19 0h5L12 21Z" />
              <path d="M5 0h4l3 5 3-5h4l-7 12Z" opacity=".5" />
            </svg>
            {{ part.name }}.vue
            <small>{{ part.target }}</small>
          </div>
          <div class="fields" role="group" :aria-label="part.name + ' fields'">
            <span title="Required field">
              <svg
                width="11"
                height="13"
                viewBox="0 0 12 15"
                stroke="currentColor"
                fill="none"
                stroke-width="1.5"
                aria-hidden="true"
              >
                <rect x="1" y="6" width="10" height="8" rx="2" />
                <path d="M3 6V4a3 3 0 0 1 6 0v2" /></svg
              >name
            </span>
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
        </div>
      </div>
      <svg
        class="merge"
        aria-hidden="true"
        viewBox="0 0 180 420"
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
            'M0 65 C64 65 39 210 90 210 H180',
            'M0 210 H180',
            'M0 355 C64 355 39 210 90 210 H180',
          ]"
          :key="path"
          :stroke="['var(--metal)', 'var(--sky)', 'var(--ok)'][i]"
        >
          <path :d="path" stroke-width="10" opacity=".07" />
          <path :d="path" stroke-width="1.4" opacity=".6" />
          <path :key="operation" :d="path" pathLength="100" class="packet" stroke-width="3" />
        </g>
        <g stroke="url(#prism-faces)">
          <circle cx="90" cy="210" r="39" opacity=".3" />
          <circle
            class="orbit"
            cx="90"
            cy="210"
            r="33"
            stroke-dasharray="8 5 1 5"
            stroke-width="2"
          />
          <path d="M64 210 90 178 116 210 90 242Z" fill="var(--code-bg)" stroke-width="1.7" />
          <path d="M90 178 78 210 90 242 102 210Z" fill="url(#prism-faces)" opacity=".85" />
          <path d="M64 210H116M90 178V242M64 210 90 195 116 210 90 225Z" />
        </g>
      </svg>
      <div class="output sheet">
        <div class="switches">
          <button type="button" :aria-pressed="!showTypes" @click="showTypes = false">
            Operation
          </button>
          <button type="button" :aria-pressed="showTypes" @click="showTypes = true">
            Type preview
          </button>
        </div>
        <SourceCode
          class="compiled"
          :key="operation + showTypes"
          :source="showTypes ? types : operation"
        />
        <p>
          {{
            showTypes
              ? 'Each child reads its own fields through a fragment key.'
              : 'One request carries both fragments.'
          }}
        </p>
      </div>
    </div>
    <div
      class="challenge"
      :class="{
        error: diagnostic || unavailable,
        valid: testing && !diagnostic && !checking && !unavailable,
        checking,
      }"
    >
      <div class="read">
        <b>TS</b>
        <div>
          <small>UserHeader.vue</small>user.<span :class="{ squiggle: diagnostic }">{{
            testing ? 'login' : 'name'
          }}</span>
        </div>
      </div>
      <div aria-live="polite">
        <p v-if="diagnostic" class="diagnostic">{{ diagnostic }}</p>
        <p v-else-if="checking">Checking the read with TypeScript…</p>
        <p v-else-if="unavailable && testing">
          TypeScript could not load. Try again to check this read.
        </p>
        <p v-else-if="testing" class="diagnostic">
          ✓ UserHeader selects login. This read is valid.
        </p>
        <p v-else>Can UserHeader read the parent’s <code>login</code> field?</p>
      </div>
      <button
        type="button"
        class="action"
        :disabled="checking"
        @click="diagnostic ? toggle(header, 'login') : (testing = !testing)"
      >
        {{ diagnostic ? 'Add login to fragment' : testing ? 'Read name' : 'Check user.login' }}
        <span aria-hidden="true">→</span>
      </button>
    </div>
  </div>
</template>
<style scoped>
.assembly {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 15% minmax(0, 1fr);
  background: radial-gradient(
    circle 10rem at 50%,
    color-mix(in srgb, var(--sky) 9%, transparent),
    transparent
  );
}
.source-tree {
  display: grid;
  grid-template-rows: repeat(3, 1fr);
  gap: 1.05rem;
}
.sheet,
.challenge {
  --ink: var(--metal);
  border: 1px solid color-mix(in srgb, var(--ink) 33%, transparent);
  box-shadow:
    inset 0 1px #fff1,
    inset 0 -2px #0001,
    0 6px 16px #0001;
  border-radius: 13px;
  background:
    linear-gradient(115deg, color-mix(in srgb, var(--ink) 9%, transparent), transparent 65%),
    linear-gradient(155deg, #fff1, transparent 28%), var(--code-bg);
  padding: clamp(0.9rem, 1.6vw, 1.5rem);
  min-width: 0;
}
.sheet {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 1.1rem;
  position: relative;
}
.sheet::before {
  content: '';
  position: absolute;
  top: 50%;
  right: -4px;
  width: 7px;
  height: 7px;
  transform: translateY(-50%) rotate(45deg);
  background: var(--ink);
  box-shadow: 0 0 9px var(--ink);
}
.UserHeader {
  --ink: var(--sky);
}
.RepoList {
  --ink: var(--ok);
}
.file,
.fields,
.fields > *,
.challenge,
.read {
  display: flex;
  align-items: center;
}
.file {
  gap: 0.65rem;
  font-size: 1rem;
  font-weight: 750;
  color: var(--text-strong);
  line-height: 1.25;
  flex-wrap: wrap;
}
.file svg {
  width: 1.25rem;
  color: var(--ink);
}
small {
  color: var(--ink);
  margin-left: auto;
  font: 0.72rem var(--mono);
}
.fields {
  gap: 0.55rem;
  flex-wrap: wrap;
}
.fields > * {
  font: 0.8rem var(--mono);
  color: var(--text-soft);
  gap: 0.35rem;
  padding: 0.48rem 0.7rem;
  border-radius: 2rem;
  background: var(--bg-raised);
  border: 1px solid var(--border);
  transition:
    transform 0.22s,
    background-color 0.25s,
    box-shadow 0.25s;
}
.fields > span {
  color: var(--text-faint);
  background: transparent;
}
.fields button:is([aria-pressed='true'], :hover) {
  border-color: color-mix(in srgb, var(--ink) 62%, transparent);
  background-color: color-mix(in srgb, var(--ink) 12%, var(--code-bg));
  color: var(--ink);
  box-shadow:
    inset 0 1px #fff2,
    0 2px 12px color-mix(in srgb, var(--ink) 10%, transparent);
}
.fields button:hover {
  transform: translateY(-2px);
}
.fields button:active {
  transform: scale(0.95);
}
.merge {
  width: 100%;
  height: 100%;
  min-height: 0;
}
.packet {
  stroke-dasharray: 12 108;
  animation: transmit 2.3s ease-in-out infinite;
  filter: drop-shadow(0 0 4px var(--sky));
}
.orbit {
  transform-origin: center;
  animation: spin 35s linear infinite;
}
.output {
  justify-content: space-between;
  background: linear-gradient(145deg, var(--wash), transparent 30%), var(--code-bg);
}
.output::before {
  right: auto;
  left: -4px;
}
.output::after {
  content: '';
  position: absolute;
  inset: 0 10% auto;
  height: 1px;
  background: var(--beam);
}
.compiled {
  line-height: 1.51;
  animation: compile 0.46s ease-out;
}
@keyframes compile {
  from {
    translate: -3px;
    filter: brightness(1.35);
  }
}
p {
  font-size: 0.9rem;
  line-height: 1.55;
  margin: 0;
  color: var(--text-soft);
}
.output p {
  padding-top: 0.85rem;
  border-top: 1px solid var(--border);
  font-size: 0.84rem;
}
.challenge {
  --ink: var(--sky);
  position: relative;
  overflow: hidden;
  gap: 1.7rem;
  justify-content: space-between;
  margin-top: 1.4rem;
  padding-block: 1.05rem;
  transition: border-color 0.3s;
}
.challenge.valid {
  --ink: var(--ok);
}
.challenge.error {
  --ink: var(--danger);
}
.challenge::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--ink), transparent);
  transform-origin: left;
  transition: transform 0.35s;
}
.challenge.checking::after {
  animation: specular 0.7s linear infinite;
}
.read {
  gap: 1rem;
  font: 0.97rem/1.55 var(--mono);
  color: var(--text-strong);
}
.read small {
  display: block;
}
.read b {
  font: 800 1rem var(--sans);
  padding: 0.8rem 0.25rem 0.13rem 0.65rem;
  background: var(--sky);
  border-radius: 5px;
  color: var(--bg);
}
.squiggle {
  text-decoration: wavy underline var(--danger);
  text-underline-offset: 0.2em;
}
.diagnostic {
  color: var(--ink);
  animation: compile 0.36s ease-out;
}
.action {
  font-size: 0.85rem;
  flex-shrink: 0;
  min-width: 12.5rem;
}
@media (max-width: 68rem) {
  .fields {
    gap: 0.38rem;
  }
  .fields > * {
    padding: 0.45rem 0.55rem;
    font-size: 0.75rem;
  }
}
@media (max-width: 62rem) {
  .assembly {
    grid-template-columns: minmax(0, 1fr);
  }
  .source-tree {
    grid-template-rows: auto;
  }
  .sheet::before {
    display: none;
  }
  .merge {
    height: 5.5rem;
    width: 6rem;
    transform: rotate(90deg);
    margin: 0.25rem auto;
  }
  .challenge {
    flex-wrap: wrap;
    gap: 1rem;
  }
}
@media (max-width: 35rem) {
  .file {
    font-size: 0.86rem;
    gap: 0.45rem;
  }
  .file small {
    font-size: 0.66rem;
  }
  .fields {
    gap: 0.42rem;
  }
  .fields > * {
    padding: 0.55rem 0.46rem;
    font-size: 0.72rem;
  }
  .action {
    width: 100%;
    min-width: 0;
  }
}
</style>
