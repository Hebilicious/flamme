<script setup vapor lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type { InfoSpecies } from '../species-types.js';
import type { LightPreset, loadStudio, ViewCommand } from '../three-studio.js';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';

type Model = InfoSpecies['media']['models3d'][number];
const props = defineProps<{
  readonly models: readonly Model[];
  readonly active: boolean;
  readonly reduced: boolean;
}>();
const emit = defineEmits<{ rendered: [value: boolean]; slow: [] }>();
const host = shallowRef<HTMLElement | null>(null);
const fullscreen = shallowRef<HTMLDialogElement | null>(null);
const stage = shallowRef<Awaited<ReturnType<typeof loadStudio>> | null>(null);
const retry = ref(0);
const form = ref(props.models[0]?.url ?? '');
const failed = ref('');
const clip = ref(0);
const playing = ref(false);
const held = ref(false);
const controls = ref(false);
const lighting = ref<LightPreset>('Daylight');
const wireframe = ref(false);
const speed = ref(1);
const commands = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '-', 'Home'] as const;
const labels: Record<ViewCommand, string> = {
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowDown: 'Down',
  ArrowUp: 'Up',
  '+': 'Zoom +',
  '-': 'Zoom −',
  Home: 'Reset',
};
const groups = computed(() => {
  const forms = new Map<string, Model[]>();
  for (const model of props.models) {
    const key = ['mega', 'megaShiny', 'x', 'y'].includes(model.form)
      ? 'Mega'
      : ['alolan', 'galar', 'hisuian'].includes(model.form)
        ? 'Regional'
        : model.form === 'gmax'
          ? 'Gigantamax'
          : ['regular', 'shiny'].includes(model.form)
            ? 'Standard'
            : 'Other';
    const members = forms.get(key) ?? [];
    members.push(model);
    forms.set(key, members);
  }
  return [...forms];
});
function keydown(event: KeyboardEvent) {
  const command = commands.find((key) => key === event.key);
  if (command) {
    event.stopPropagation();
    event.preventDefault();
    stage.value?.view(command);
  }
}
function zoom(event: WheelEvent) {
  if (!event.shiftKey) return;
  event.preventDefault();
  stage.value?.view(event.deltaY < 0 ? '+' : '-');
}
function settings() {
  stage.value?.lighting(lighting.value, wireframe.value);
  stage.value?.speed(speed.value);
}
function suspend() {
  stage.value?.suspend(props.active, props.reduced);
}
watch([lighting, speed, wireframe], settings);
watch([() => props.active, () => props.reduced], suspend);
let canvas: HTMLCanvasElement | undefined;
function enlarge() {
  const dialog = fullscreen.value;
  if (!dialog || !canvas) return;
  controls.value = false;
  dialog.prepend(canvas);
  dialog.showModal();
  stage.value?.expand(true);
  canvas.focus();
}
function restore() {
  if (canvas) host.value?.append(canvas);
  stage.value?.expand(false);
  canvas?.focus();
}
watch(
  [host, form, retry],
  async ([target, url], _, onCleanup) => {
    emit('rendered', false);
    failed.value = '';
    stage.value = null;
    if (!target) return;
    if (!url || typeof WebGL2RenderingContext === 'undefined') {
      failed.value = url ? 'WebGL 2 unavailable' : 'No model available';
      return;
    }
    const controller = new AbortController();
    const surface = document.createElement('canvas');
    canvas = surface;
    surface.tabIndex = 0;
    surface.setAttribute('aria-label', 'Rotate with arrows, zoom with + or −, Home to reset');
    target.append(surface);
    function lost() {
      failed.value = 'Graphics context lost';
      emit('rendered', false);
      stage.value = null;
      fullscreen.value?.close?.();
      controller.abort();
    }
    surface.addEventListener('webglcontextlost', lost);
    surface.addEventListener('keydown', keydown);
    surface.addEventListener('wheel', zoom, { passive: false });
    onCleanup(() => {
      surface.removeEventListener('webglcontextlost', lost);
      surface.removeEventListener('keydown', keydown);
      surface.removeEventListener('wheel', zoom);
      controller.abort();
      surface.remove();
    });
    try {
      const { loadStudio } = await import('../three-studio.js');
      const studio = await loadStudio(surface, url, controller.signal, {
        slow: () => emit('slow'),
        action(index, running, frozen) {
          clip.value = index;
          playing.value = running;
          held.value = frozen;
        },
      });
      if (controller.signal.aborted) return;
      stage.value = studio;
      clip.value = studio.selected;
      settings();
      suspend();
      studio.select(clip.value, !props.reduced);
      emit('rendered', true);
    } catch {
      if (!controller.signal.aborted) {
        failed.value = '3D unavailable · check connection or graphics';
        stage.value = null;
        controller.abort();
      }
    }
  },
  { flush: 'post', immediate: true },
);
onBeforeUnmount(() => {
  fullscreen.value?.close?.();
  emit('rendered', false);
});
</script>

<template>
  <div class="studio" :class="{ ready: stage }" ref="host" @touchstart.stop @touchend.stop></div>
  <div v-if="failed" class="media-message" role="alert">
    {{ failed }}<button type="button" @click="retry++">Retry</button>
  </div>
  <div v-else-if="!stage" class="media-message" role="status">Loading model…</div>
  <div v-else class="base-note">Base species stats</div>
  <div class="media-keys" @keydown.stop>
    <select v-model="form" aria-label="Form">
      <optgroup v-for="[group, modelsInGroup] in groups" :key="group" :label="group">
        <option v-for="model in modelsInGroup" :key="model.url" :value="model.url">
          {{ model.label }}
        </option>
      </optgroup>
    </select>
    <select
      v-if="stage?.clips.length"
      aria-label="Animation clip"
      :value="clip"
      @change="stage?.select(Number(($event.target as HTMLSelectElement).value), !reduced)"
    >
      <option v-for="(item, i) in stage.clips" :key="i" :value="i">{{ item.label }}</option>
    </select>
    <span v-else-if="stage" class="legend">Pose only</span>
    <button v-if="stage?.clips.length" type="button" @click="stage.toggle()">
      {{ held ? 'Replay' : playing ? 'Pause' : 'Play' }}
    </button>
    <button
      type="button"
      class="icon-key"
      :disabled="!stage"
      aria-label="Studio controls"
      title="Controls"
      @click="controls = true"
    >
      <InstrumentIcon name="hardware" :size="20" />
    </button>
  </div>
  <InstrumentSheet v-if="controls" title="Studio controls" @close="controls = false">
    <div class="tuning">
      <label
        >Lighting<select v-model="lighting">
          <option>Daylight</option>
          <option>Lab</option>
          <option>Hologram</option>
        </select></label
      >
      <label>Wireframe<input type="checkbox" v-model="wireframe" /></label>
      <label
        >Playback<select v-model.number="speed">
          <option v-for="rate in [0.5, 1, 1.5]" :key="rate" :value="rate">{{ rate }}×</option>
        </select></label
      >
      <div class="views">
        <button
          class="key"
          type="button"
          v-for="command in commands"
          :key="command"
          @click="stage?.view(command)"
        >
          {{ labels[command] }}
        </button>
      </div>
      <p>
        Arrow keys rotate. Use + and − or Shift + wheel to zoom. Home resets the view. Forms only
        affect the model.
      </p>
      <button type="button" class="key primary" @click="enlarge">Full stage</button>
    </div>
  </InstrumentSheet>
  <dialog
    ref="fullscreen"
    aria-label="Full stage"
    @close="restore"
    @keydown.stop
    @touchstart.stop
    @touchend.stop
  >
    <button type="button" class="key" @click="fullscreen?.close()">Close</button>
  </dialog>
</template>

<style scoped>
.studio {
  position: absolute;
  inset: var(--stage-rail) 0;
  opacity: 0;
  pointer-events: none;
}
.studio.ready {
  opacity: 1;
  pointer-events: auto;
}
.studio :deep(canvas),
dialog :deep(canvas) {
  width: 100%;
  height: 100%;
  display: block;
  cursor: grab;
  outline-offset: -4px;
}
.studio::after {
  content: '';
  position: absolute;
  left: 28%;
  bottom: 8%;
  width: 44%;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--type-color), transparent);
  pointer-events: none;
}
.base-note {
  position: absolute;
  left: 10px;
  top: calc(var(--stage-rail) + 8px);
  font: 500 0.6875rem var(--digits);
  color: var(--rail-muted);
  pointer-events: none;
}
.media-keys select {
  max-width: 32%;
}
.tuning {
  display: grid;
  gap: 12px;
}
label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 44px;
}
.views {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
dialog {
  width: 96vw;
  height: 90dvh;
  max-width: none;
  max-height: none;
  border: 1px solid var(--rule);
  background: var(--rail);
  padding: 0;
}
dialog::backdrop {
  background: var(--scrim);
}
dialog button {
  position: absolute;
  top: 10px;
  right: 10px;
}
</style>
