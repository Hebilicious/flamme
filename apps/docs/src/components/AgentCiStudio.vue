<script setup vapor lang="ts">
import { computed, ref, useId } from 'vue';
import BespokeSelect from './BespokeSelect.vue';
import SourceCode from './SourceCode.vue';

const commands = ['check --json', 'explain Info', 'refs SpriteInfo'] as const;
const command = ref<(typeof commands)[number]>(commands[0]);
const panel = useId();

const scenarios = [
  {
    value: 'unowned',
    label: 'Unowned fragment',
    meta: 'FLM1075',
    file: 'src/fragments/SpriteInfo.gql',
    line: 1,
    column: 1,
    message:
      'Fragment "SpriteInfo" in "src/fragments/SpriteInfo.gql" has no owning Vue component. Place it in a single-component subfolder or beside a matching "SpriteInfo.vue" file.',
    fix: 'Move the fragment next to Sprite.vue so Flamme can identify its owner.',
    before: 'src/fragments/SpriteInfo.gql',
    after: 'src/components/Sprite/SpriteInfo.gql',
  },
  {
    value: 'import',
    label: 'Cross-component import',
    meta: 'FLM1076',
    file: 'src/DexRow.vue',
    line: 1,
    column: 1,
    message: null,
    fix: 'The documents pass validation, but Vite rejects the import. Render Sprite.vue and pass it the key from ...SpriteInfo.',
    before: "import SpriteInfo from './Sprite/SpriteInfo.gql'",
    after: "import Sprite from './Sprite/Sprite.vue'",
  },
  {
    value: 'field',
    label: 'Unknown field typo',
    meta: 'FLM1007',
    file: 'src/components/Sprite/SpriteInfo.gql',
    line: 2,
    column: 3,
    message:
      'src/components/Sprite/SpriteInfo.gql:2:3 Cannot query field "naem" on type "Species". Did you mean "name"?',
    fix: 'Replace the misspelled field with the name from the Species type.',
    before: 'naem',
    after: 'name',
  },
  {
    value: 'clean',
    label: 'Clean project',
    message: null,
  },
] as const;

const selected = ref<string | number>(scenarios[0].value);
const scenario = computed(
  () => scenarios.find((item) => item.value === selected.value) ?? scenarios[0],
);
const checking = computed(() => command.value === 'check --json');
const diagnostic = computed(() => {
  const item = scenario.value;
  if (!checking.value || !item.message) return null;
  return {
    code: item.meta,
    severity: 'error',
    message: item.message,
    file: item.file,
    line: item.line,
    column: item.column,
    hint: null,
  };
});

const explanation = `rootType    Query
hash        64b398f179754d2d4693ea469ee57b9922f67c5736b2de6eae142076016ee281
source      src/pages/[[id]]/+page.gql
types       Info$result, Info$input, Info$unmasked, Info$artifact
variables   id: Int! = <default>
loading     global
policy      CacheOrNetwork
partial     false
lists       (none)
pagination  (none)
keys        species  Species  id
            species.evolution_chain[]  Species  id`;

const references = `definition  src/components/Sprite/SpriteInfo.gql:1:1
spreads     5
  Route__id___5k7ygg        .flamme/composed/Route__id___5k7ygg.composed.gql:9:5  query
  DexRow                    src/components/DexRow/DexRow.gql:7:3  fragment
  SpeciesPreview            src/components/SpeciesPreview/SpeciesPreview.gql:5:3  fragment
  SpeciesStats              src/documents/SpeciesStats.gql:7:5  query
  Info                      src/pages/[[id]]/+page.gql:29:5  query`;

function navigate(event: KeyboardEvent, index: number) {
  const keys = new Map([
    ['ArrowRight', (index + 1) % commands.length],
    ['ArrowLeft', (index + commands.length - 1) % commands.length],
    ['Home', 0],
    ['End', commands.length - 1],
  ]);
  const next = keys.get(event.key);
  if (next === undefined || !(event.currentTarget instanceof HTMLButtonElement)) return;
  event.preventDefault();
  event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
  command.value = commands[next] ?? commands[0];
}
</script>

<template>
  <div class="instrument studio">
    <div class="commands" role="tablist" aria-label="Flamme CLI commands">
      <button
        v-for="(name, index) in commands"
        :id="panel + '-' + index"
        :key="name"
        type="button"
        role="tab"
        :aria-controls="panel"
        :aria-label="'flamme ' + name"
        :aria-selected="command === name"
        :tabindex="command === name ? 0 : -1"
        @keydown="navigate($event, index)"
        @click="command = name"
      >
        <span>flamme </span>{{ name }}
      </button>
    </div>

    <div
      :id="panel"
      class="panes"
      role="tabpanel"
      :aria-labelledby="panel + '-' + commands.indexOf(command)"
    >
      <div class="guide">
        <template v-if="checking">
          <span class="eyebrow">Example project</span>
          <BespokeSelect
            v-model="selected"
            :options="scenarios"
            label="Diagnostic scenario"
            class="scenario"
          />
          <template v-if="scenario.value !== 'clean'">
            <div class="location">
              {{ scenario.file }}:{{ scenario.line }}:{{ scenario.column }}
            </div>
            <h3>{{ scenario.value === 'import' ? 'Vite import fix' : 'Suggested fix' }}</h3>
            <p>{{ scenario.fix }}</p>
            <div class="patch">
              <del>{{ scenario.before }}</del>
              <ins>{{ scenario.after }}</ins>
            </div>
            <div class="links">
              <button type="button" @click="selected = 'clean'">Apply example fix</button>
              <a :href="'/errors/' + scenario.meta">{{ scenario.meta }} ↗</a>
            </div>
          </template>
          <template v-else>
            <h3>Ready for type checking</h3>
            <p>
              The empty array means there are no diagnostics. Run TypeScript against the Vue and
              GraphQL files next.
            </p>
            <div class="next">tsc --runExternalCode --noEmit</div>
          </template>
        </template>
        <template v-else-if="command === 'explain Info'">
          <span class="eyebrow">Pokédex query</span>
          <h3>What identifies a species?</h3>
          <p>
            The keys in the report show how the cache identifies each record. The page and its
            evolution chain both use the species ID.
          </p>
          <SourceCode
            class="sample"
            lang="graphql"
            :source="`species(id: $id) {
  id
  evolution_chain {
    id
    ...SpeciesPreview
  }
}`"
          />
        </template>
        <template v-else>
          <span class="eyebrow">Pokédex fragment</span>
          <h3>Who uses SpriteInfo?</h3>
          <p>
            Before renaming the fragment, find every spread. Each result points to the caller’s
            file, line and column.
          </p>
          <SourceCode
            class="sample"
            lang="graphql"
            :source="`fragment SpriteInfo on Species @loading {
  name
  sprites {
    front
  }
}`"
          />
        </template>
      </div>
      <div class="terminal">
        <div class="readout">
          <span>{{ checking ? 'stdout · JSON' : 'stdout · excerpt' }}</span>
          <span class="exit" :class="{ failed: diagnostic }" role="status"
            >exit {{ diagnostic ? 1 : 0 }}</span
          >
        </div>
        <SourceCode
          v-if="checking"
          class="output"
          lang="json"
          :source="JSON.stringify(diagnostic ? [diagnostic] : [], null, 2)"
        />
        <SourceCode
          v-else
          class="output"
          lang="text"
          :source="command === 'explain Info' ? explanation : references"
        />
        <template v-if="checking && scenario.value === 'import'">
          <div class="readout vite">
            <span>Vite · import resolution</span>
            <span class="exit failed">{{ scenario.meta }}</span>
          </div>
          <p class="output">
            Fragment "SpriteInfo" is owned by "src/Sprite/Sprite.vue" and cannot be imported from
            "src/DexRow.vue".
          </p>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.commands {
  display: flex;
  gap: clamp(0.5rem, 3vw, 3rem);
  border-bottom: 1px solid var(--border);
  margin-bottom: 1.5rem;
}
.commands button {
  background: none;
  border: 0;
  border-bottom: 2px solid transparent;
  color: var(--text-faint);
  padding: 0.45rem 0.15rem 1rem;
  font: 600 clamp(0.8rem, 1.2vw, 0.95rem)/1.5 var(--mono);
}
.commands button:hover {
  color: var(--text-strong);
}
.commands button[aria-selected='true'] {
  color: var(--accent);
  border-color: currentColor;
}
.panes {
  display: grid;
  grid-template-columns: minmax(19rem, 0.78fr) minmax(0, 1.4fr);
  gap: clamp(1.25rem, 3vw, 3rem);
  align-items: start;
}
.guide {
  min-width: 0;
  overflow-wrap: anywhere;
}
.scenario {
  width: 100%;
  margin-top: 0.85rem;
}
.scenario :deep(.trigger) {
  min-height: 2.65rem;
}
.scenario :deep(.option-copy) {
  flex-wrap: wrap;
}
.location,
.next,
.patch,
.readout,
.links a {
  font: 500 0.8rem/1.55 var(--mono);
}
.location {
  margin-top: 0.75rem;
  color: var(--text-faint);
}
h3 {
  font-size: 1.2rem;
  letter-spacing: -0.03em;
  margin: 1.2rem 0 0.35rem;
}
p {
  color: var(--text-soft);
  margin: 0;
  font-size: 0.93rem;
  line-height: 1.6;
}
.patch,
.sample,
.next {
  margin-top: 1rem;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  overflow: hidden;
}
.sample,
.next {
  padding: 1rem;
  background: var(--code-bg);
}
del,
ins {
  display: flex;
  gap: 0.75rem;
  padding: 0.55rem 0.8rem;
  text-decoration: none;
  background: var(--danger-soft);
  color: var(--danger);
}
del::before {
  content: '−';
}
ins::before {
  content: '+';
}
ins {
  color: var(--ok);
  background: var(--ok-soft);
}
.links,
.readout {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
}
.links {
  margin-top: 1rem;
}
.links button {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 700;
  font-size: 0.85rem;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  padding: 0.5rem 0.95rem;
}
.links button:hover {
  border-color: currentColor;
}
.links a {
  color: var(--metal);
  text-underline-offset: 0.2em;
}
.terminal {
  min-width: 0;
  align-self: stretch;
  border: 1px solid var(--border);
  background: var(--code-bg);
  border-radius: var(--radius-sm);
}
.readout {
  color: var(--text-faint);
  padding: 0.8rem 1.1rem;
  border-bottom: 1px solid var(--border);
}
.vite {
  border-top: 1px solid var(--border);
}
.exit {
  color: var(--ok);
  background: var(--ok-soft);
  padding: 0.15rem 0.65rem;
  border-radius: 2rem;
}
.failed {
  color: var(--danger);
  background: var(--danger-soft);
}
.output {
  margin: 0;
  padding: clamp(0.9rem, 2vw, 1.5rem);
  font: 0.84rem/1.65 var(--mono);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
@media (max-width: 54rem) {
  .commands {
    justify-content: space-between;
  }
  .commands span {
    display: none;
  }
  .panes {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 34rem) {
  .commands button {
    font-size: 0.74rem;
    padding-inline: 0;
    text-wrap: balance;
  }
  .patch {
    font-size: 0.75rem;
  }
  del,
  ins {
    padding-inline: 0.6rem;
    gap: 0.5rem;
  }
  .output {
    font-size: 0.75rem;
  }
  .scenario :deep(.value) {
    flex-wrap: wrap;
    text-align: left;
  }
}
</style>
