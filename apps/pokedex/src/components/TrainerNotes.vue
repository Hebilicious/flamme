<script setup vapor lang="ts">
import { computed, ref, watch } from 'vue';
import { useMutation, useSyncStatus } from '@flamme-graphql/vue';
import SetNote from '../documents/SetNote.gql';
import { usePartyStore } from '../party-store.js';
import InstrumentSheet from './InstrumentSheet.vue';

const props = defineProps<{ readonly id: number; readonly note: string }>();
const store = usePartyStore();
const mutation = useMutation(SetNote);
const sync = useSyncStatus();
const text = ref('');
const confirming = ref(false);
const durable = ref(true);
const state = ref<'Draft on device' | 'Saving…' | 'Synced' | 'Save failed' | 'Queued'>('Synced');
let revision = 0;
const queued = computed(() =>
  sync.queue.value.findLast(
    (entry) => entry.artifact.name === SetNote.name && entry.variables['id'] === props.id,
  ),
);
watch(
  () => props.id,
  (id) => {
    revision++;
    text.value = store.notesById.value[id] ?? props.note;
    state.value = text.value === props.note ? 'Synced' : 'Draft on device';
    confirming.value = false;
  },
  { immediate: true },
);
const status = computed(() => {
  if (!durable.value) return 'Session only';
  const entry = queued.value;
  if (entry?.variables['note'] === text.value) return entry.parked ? 'Save failed' : 'Queued';
  return state.value;
});
watch(queued, (now, before) => {
  if (!now && before?.variables['id'] === props.id && before.variables['note'] === text.value)
    state.value = 'Synced';
});

function edit(value: string) {
  revision++;
  text.value = value.slice(0, 1000);
  durable.value = store.saveNote(props.id, text.value);
  state.value = 'Draft on device';
}
async function save() {
  const captured = revision;
  const id = props.id;
  const note = text.value;
  state.value = 'Saving…';
  try {
    const retrying = queued.value?.parked && queued.value.variables['note'] === note;
    if (retrying) {
      await sync.retry();
    } else {
      await mutation.mutate({ variables: { id, note } });
    }
    if (captured !== revision) return;
    if (queued.value?.parked || (!retrying && mutation.errors.value && !queued.value))
      state.value = 'Save failed';
    else state.value = queued.value ? 'Queued' : 'Synced';
  } catch {
    if (captured === revision) state.value = 'Save failed';
  }
}
function clear() {
  confirming.value = false;
  edit('');
  void save();
}
</script>

<template>
  <section class="chapter notes">
    <header class="chapter-head">
      <h2>Trainer field notes</h2>
      <span class="digits" role="status">{{ status }}</span>
    </header>
    <textarea
      :key="props.id"
      :value="text"
      rows="6"
      maxlength="1000"
      aria-label="Trainer field notes"
      placeholder="Record a strategy or field observation…"
      @touchstart.stop
      @touchend.stop
      @input="edit(($event.target as HTMLTextAreaElement).value)"
    ></textarea>
    <div class="actions">
      <span class="digits">{{ text.length }} / 1000</span>
      <button
        class="key"
        type="button"
        :disabled="!text || mutation.fetching.value"
        @click="confirming = true"
      >
        Clear
      </button>
      <button type="button" class="key primary" :disabled="mutation.fetching.value" @click="save">
        {{ status === 'Save failed' ? 'Retry' : 'Save' }}
      </button>
    </div>
    <small
      >Drafts stay on this device. Save sends your text to a shared demo server where others may see
      it. Server storage is temporary.</small
    >
    <InstrumentSheet v-if="confirming" title="Clear this note?" @close="confirming = false">
      Erase this species’ draft and send an empty note to the shared server.
      <template #actions
        ><button type="button" class="key" @click="confirming = false">Cancel</button
        ><button type="button" class="key primary" @click="clear">Clear note</button></template
      >
    </InstrumentSheet>
  </section>
</template>

<style scoped>
.notes textarea {
  display: block;
  width: 100%;
  font: 400 16px/1.55 var(--body);
  background: var(--deck);
  resize: vertical;
  padding: 12px;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-block: 8px;
}
.actions span {
  margin-right: auto;
}
[role='status'] {
  background: var(--inset);
  border-radius: 4px;
  padding: 5px 9px;
}
</style>
