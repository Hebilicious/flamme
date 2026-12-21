<script setup vapor lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type { InfoSpecies } from '../species-types.js';
import type { LightPreset, loadStudio, ViewCommand } from '../three-studio.js';
import DexSelect from './DexSelect.vue';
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
const rotating = ref(false);
const playback = computed(() => (held.value ? 'Replay' : playing.value ? 'Pause' : 'Play'));
const held = ref(false);
const controls = ref(false);
const lighting = ref<LightPreset>('Daylight');
const wireframe = ref(false);
const speed = ref(1);
const lights = ['Daylight', 'Lab', 'Hologram'] as const;
const rates = [0.5, 1, 1.5];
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
const forms = computed(() => {
  return props.models.map(({ form: variant, label, url }) => ({
    value: url,
    label,
    meta: ['mega', 'megaShiny', 'x', 'y'].includes(variant)
      ? 'Mega'
      : ['alolan', 'galar', 'hisuian'].includes(variant)
        ? 'Regional'
        : variant === 'gmax'
          ? 'G-Max'
          : ['regular', 'shiny'].includes(variant)
            ? 'Standard'
            : 'Other',
  }));
});
const clips = computed(
  () =>
    stage.value?.clips.map(({ label }, value) => {
      const separator = label.indexOf('_');
      if (separator < 0) return { label, value };
      const action = label.slice(separator + 1).replaceAll('_', ' ');
      return { label: action.charAt(0).toUpperCase() + action.slice(1), value };
    }) ?? [],
);
function keydown(event: KeyboardEvent) {
  const command = commands.find((key) => key === event.key);
  if (command) {
    event.stopPropagation();
    event.preventDefault();
    if (command === 'Home') reset();
    else stage.value?.view(command);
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
function reset() {
  rotating.value = false;
  stage.value?.view('Home');
}
function cycleLight() {
  lighting.value = lights[(lights.indexOf(lighting.value) + 1) % lights.length]!;
}
function suspend() {
  if (props.reduced) rotating.value = false;
  stage.value?.suspend(props.active, props.reduced);
}
watch([lighting, speed, wireframe], settings);
watch(rotating, (enabled) => stage.value?.rotate(enabled));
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
    rotating.value = false;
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
      if (studio.clips.length) studio.select(clip.value, !props.reduced);
      else rotating.value = !props.reduced;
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
  <div v-else-if="stage" class="base-note">Base species stats</div>
  <button
    v-if="stage"
    type="button"
    class="well-action icon-key"
    aria-label="Studio controls"
    title="Studio controls"
    @click="controls = true"
  >
    <InstrumentIcon name="filter" :size="18" />
  </button>
  <div v-if="!stage && !failed" class="media-keys">
    <span role="status" class="media-status">Loading model…</span>
  </div>
  <div v-else class="media-keys studio-keys" @keydown.stop>
    <DexSelect
      v-if="forms.length > 1"
      aria-label="Form"
      :options="forms"
      :model-value="form"
      @update:model-value="form = String($event)"
    />
    <DexSelect
      v-if="clips.length"
      aria-label="Animation clip"
      :options="clips"
      :model-value="clip"
      @update:model-value="stage?.select(Number($event), !reduced)"
    />
    <span v-else-if="stage" class="media-status">Static mesh</span>
    <span v-else class="media-status">Unavailable</span>
    <button
      v-if="clips.length"
      type="button"
      :aria-label="playback"
      :title="playback"
      @click="stage?.toggle()"
    >
      <InstrumentIcon :name="held ? 'reset' : playing ? 'pause' : 'play'" :size="16" />
    </button>
    <button
      type="button"
      :disabled="!stage"
      :aria-pressed="rotating"
      aria-label="Turntable"
      title="Turntable"
      @click="rotating = !rotating"
    >
      <InstrumentIcon name="turntable" :size="18" />
    </button>
    <button
      type="button"
      :disabled="!stage"
      :aria-label="'Light · ' + lighting"
      :title="'Light · ' + lighting"
      @click="cycleLight"
    >
      <InstrumentIcon
        :name="lighting === 'Daylight' ? 'sun' : lighting === 'Lab' ? 'reticle' : 'shiny'"
        :size="18"
      />
      <span class="light-label">{{ lighting }}</span>
    </button>
    <button
      type="button"
      :disabled="!stage"
      aria-label="Reset view"
      title="Reset view"
      @click="reset"
    >
      <InstrumentIcon name="reset" :size="17" />
    </button>
  </div>
  <InstrumentSheet v-if="controls" title="Studio controls" @close="controls = false">
    <div class="tuning">
      <h3>Lighting</h3>
      <div class="segments" role="group" aria-label="Lighting">
        <button
          v-for="light in lights"
          :key="light"
          type="button"
          :aria-pressed="lighting === light"
          @click="lighting = light"
        >
          {{ light }}
        </button>
      </div>
      <label>Wireframe<input type="checkbox" v-model="wireframe" /></label>
      <h3>Playback</h3>
      <div class="segments" role="group" aria-label="Playback">
        <button
          v-for="rate in rates"
          :key="rate"
          type="button"
          :aria-pressed="speed === rate"
          @click="speed = rate"
        >
          {{ rate }}×
        </button>
      </div>
      <div class="views">
        <button
          class="key"
          type="button"
          v-for="command in commands"
          :key="command"
          @click="command === 'Home' ? reset() : stage?.view(command)"
        >
          {{ labels[command] }}
        </button>
      </div>
      <small>Arrows · Rotate　+/− · Zoom　Home · Reset</small>
      <button type="button" class="key primary" @click="enlarge">Full stage</button>
    </div>
  </InstrumentSheet>
  <dialog
    class="fullscreen"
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
.fullscreen :deep(canvas) {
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
.studio-keys :deep(.dex-select) {
  flex: 1;
  max-width: 12rem;
}
.studio-keys .media-status {
  margin-right: auto;
}
.light-label {
  min-width: 5em;
}
@container stage (max-width: 32rem) {
  .light-label {
    display: none;
  }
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
.fullscreen {
  width: 96vw;
  height: 90dvh;
  max-width: none;
  max-height: none;
  border: 1px solid var(--rule);
  background: var(--rail);
  padding: 0;
}
.fullscreen::backdrop {
  background: var(--scrim);
}
.fullscreen button {
  position: absolute;
  top: 10px;
  right: 10px;
}
</style>
