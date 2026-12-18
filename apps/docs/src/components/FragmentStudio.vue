<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import SourceCode from './SourceCode.vue';

const template = `<UserHeader :user="data.viewer" />
<RepoList :user="data.viewer" />`;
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
    body: header.value.join(' '),
  },
  {
    name: 'RepoList',
    choices: ['stars', 'url'],
    fields: repo.value,
    body: 'repositories { ' + repo.value.join(' ') + ' }',
  },
]);
function toggle(fields: string[], field: string) {
  const i = fields.indexOf(field);
  if (i === -1) fields.push(field);
  else fields.splice(i, 1);
}
const operation = computed(
  () => `query RoutePage {
  viewer { login ...UserHeader ...RepoList }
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
        <div class="root">
          <b class="filename">RoutePage.vue</b>
          <SourceCode source="const { data } = usePageQuery&lt;RoutePage$result&gt;()" />
          <SourceCode :source="template" />
        </div>
        <div v-for="part in components" :key="part.name" class="part" :class="part.name">
          <b class="filename">{{ part.name }}.vue</b>
          <SourceCode :source="'fragment ' + part.name + ' on User {\n  ' + part.body + '\n}'" />
          <div class="fields">
            <button
              v-for="field in part.choices"
              :key="field"
              type="button"
              :aria-pressed="part.fields.includes(field)"
              @click="toggle(part.fields, field)"
            >
              {{ part.fields.includes(field) ? '✓' : '+' }} {{ field }}
            </button>
          </div>
        </div>
      </div>
      <svg
        class="merge"
        aria-hidden="true"
        viewBox="0 0 140 500"
        preserveAspectRatio="none"
        fill="none"
      >
        <g
          v-for="(path, i) in [
            'M0 65 C70 65 38 250 80 250 H140',
            'M0 220 C40 220 54 250 80 250 H140',
            'M0 414 C70 414 36 250 80 250 H140',
          ]"
          :key="path"
          :stroke="['var(--metal)', 'var(--sky)', 'var(--ok)'][i]"
        >
          <path :d="path" stroke-width="8" opacity=".06" />
          <path :d="path" opacity=".56" />
          <path :key="operation" :d="path" pathLength="100" class="packet" stroke-width="2.7" />
        </g>
        <path d="M60 250 80 228 100 250 80 272Z" fill="var(--code-bg)" stroke="var(--metal)" />
        <path d="M70 250 80 239 90 250 80 261Z" fill="var(--accent)" />
      </svg>
      <div class="output">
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
              ? 'The route gets two fragment keys. Each child reads its own fields with useFragment.'
              : 'One document carries both fragments. Selecting login in a child makes it readable there too.'
          }}
        </p>
      </div>
    </div>
    <div class="challenge">
      <div>
        <b class="filename">UserHeader.vue</b>
        <div class="read">
          user.<span :class="{ squiggle: diagnostic }">{{ testing ? 'login' : 'name' }}</span>
        </div>
      </div>
      <div aria-live="polite">
        <div v-if="diagnostic" class="diagnostic">
          <b>{{ diagnostic }}</b>
          <p>The route selected login. Add it to UserHeader to read it here.</p>
        </div>
        <p v-else-if="checking">Checking the read with TypeScript…</p>
        <p v-else-if="unavailable && testing">
          TypeScript could not load. Try again to check this read.
        </p>
        <p v-else-if="testing" class="success">
          The fragment now selects login. This read is valid.
        </p>
        <p v-else>Try reading the parent’s login from the child.</p>
      </div>
      <button
        type="button"
        class="action"
        :disabled="checking"
        @click="diagnostic ? toggle(header, 'login') : (testing = !testing)"
      >
        {{
          diagnostic
            ? 'Add login to fragment'
            : testing
              ? 'Read name'
              : header.includes('login')
                ? 'Check login with TypeScript'
                : 'Try reading unmasked field'
        }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.assembly {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 12% minmax(0, 1fr);
  align-items: stretch;
}
.source-tree {
  padding-left: 1.6rem;
  position: relative;
}
.source-tree::before {
  content: '';
  position: absolute;
  left: 0.48rem;
  top: 8%;
  bottom: 18%;
  border-left: 1px dashed var(--border-strong);
}
.part,
.root {
  --ink: var(--metal);
  position: relative;
  background: var(--code-bg);
  padding: 1.1rem 1.3rem;
  box-shadow: inset 2px 0 var(--ink);
}
.part::before,
.root::before {
  content: '';
  position: absolute;
  top: 50%;
  width: 1.15rem;
  right: 100%;
  border-top: 1px solid var(--ink);
}
.part {
  margin-top: 1rem;
}
.UserHeader {
  --ink: var(--sky);
}
.RepoList {
  --ink: var(--ok);
}
.filename {
  display: block;
  color: var(--ink, var(--metal));
  font: 600 0.81rem var(--mono);
  margin-bottom: 0.7rem;
}
.fields {
  display: flex;
  gap: 0.5rem;
  margin-top: 0.7rem;
  flex-wrap: wrap;
}
.fields button {
  font: 0.78rem var(--mono);
  color: var(--text-soft);
  padding: 0.43rem 0.67rem;
  border: 1px dashed var(--border-strong);
  border-radius: 5px;
  background: transparent;
}
.fields button[aria-pressed='true'],
.fields button:hover {
  color: var(--ink);
  border: 1px solid color-mix(in srgb, var(--ink) 45%, transparent);
  background: color-mix(in srgb, var(--ink) 9%, transparent);
}
.merge {
  width: 100%;
  height: 100%;
  min-height: 0;
}
.packet {
  stroke-dasharray: 10 90;
  animation: transfer 2.2s linear infinite;
  filter: drop-shadow(0 0 5px var(--metal));
}
@keyframes transfer {
  from {
    stroke-dashoffset: 100;
  }
  to {
    stroke-dashoffset: 0;
  }
}
.output {
  background: var(--code-bg);
  padding: 1.35rem;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  border-left: 1px solid var(--border-strong);
}
.compiled {
  margin: 1.6rem 0;
  animation: flash 0.6s ease-out;
}
@keyframes flash {
  from {
    background: var(--wash);
  }
}
p {
  margin: 0;
  color: var(--text-soft);
  font-size: 0.91rem;
  line-height: 1.6;
}
.output p {
  border-top: 1px solid var(--border);
  padding-top: 1.2rem;
}
.challenge {
  display: flex;
  align-items: center;
  gap: 2rem;
  justify-content: space-between;
  border-top: 1px solid var(--border);
  margin-top: 1.65rem;
  padding-top: 1.6rem;
}
.challenge .action {
  font-size: 0.84rem;
  flex-shrink: 0;
}
.read {
  font: 1rem var(--mono);
  color: var(--text-strong);
}
.squiggle {
  text-decoration: wavy underline var(--danger);
  text-underline-offset: 0.2em;
}
.diagnostic {
  color: var(--danger);
  font-size: 0.86rem;
  animation: shake 0.32s ease-out;
}
@keyframes shake {
  25% {
    transform: translateX(4px);
  }
  65% {
    transform: translateX(-3px);
  }
}
.success {
  color: var(--ok);
}
@media (max-width: 62rem) {
  .assembly {
    grid-template-columns: 1fr;
  }
  .merge {
    height: 4rem;
    width: 6rem;
    transform: rotate(90deg);
    margin: 1rem auto;
  }
  .source-tree {
    padding-left: 1.1rem;
  }
  .source-tree::before {
    left: 0;
  }
  .output {
    border: 0;
    border-top: 1px solid var(--border-strong);
  }
  .challenge {
    flex-wrap: wrap;
    gap: 1rem;
  }
  .part,
  .root,
  .output {
    padding: 1rem;
  }
  .fields button {
    font-size: 0.74rem;
    padding: 0.55rem 0.5rem;
  }
}
</style>
