<script setup vapor lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { prefersReducedMotion } from '../view-transition.js';
import InstrumentIcon from './InstrumentIcon.vue';
const props = defineProps<{ readonly latest: string; readonly legacy: string | null }>();
const classic = ref(false);
const url = computed(() => (classic.value && props.legacy ? props.legacy : props.latest));
const canvas = shallowRef<HTMLCanvasElement | null>(null);
const native = shallowRef<HTMLAudioElement | null>(null);
const fallback = ref(typeof AudioContext !== 'function');
const state = ref<'idle' | 'loading' | 'playing' | 'error'>('idle');
const elapsed = ref('0.00');
const busy = computed(() => state.value === 'loading' || state.value === 'playing');
let fetcher: AbortController | undefined;
let context: AudioContext | undefined;
let source: AudioBufferSourceNode | undefined;
let frame = 0;
function stop() {
  fetcher?.abort();
  fetcher = undefined;
  if (source) {
    source.stop();
    source.disconnect();
    source = undefined;
  }
  if (context) {
    void context.close();
    context = undefined;
  }
  if (native.value?.getAttribute('src')) {
    native.value.pause();
    native.value.removeAttribute('src');
  }
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  if (canvas.value && typeof CanvasRenderingContext2D === 'function')
    canvas.value.getContext('2d')?.clearRect(0, 0, 256, 64);
  state.value = 'idle';
  elapsed.value = '0.00';
}
function failure() {
  stop();
  state.value = 'error';
}
async function play() {
  stop();
  if (!url.value) return;
  state.value = 'loading';
  const controller = new AbortController();
  fetcher = controller;
  try {
    if (!fallback.value) {
      try {
        context = new AudioContext();
      } catch {
        fallback.value = true;
      }
    }
    if (!context) {
      const audio = native.value;
      if (!audio) throw new Error('Audio unavailable');
      audio.src = url.value;
      await audio.play();
      return;
    }
    const engine = context;
    await engine.resume();
    const response = await fetch(url.value, { signal: controller.signal });
    if (!response.ok) throw new Error('Missing cry');
    const data = await engine.decodeAudioData(await response.arrayBuffer());
    if (controller.signal.aborted) return;
    source = engine.createBufferSource();
    source.buffer = data;
    const analyser = engine.createAnalyser();
    analyser.fftSize = 1024;
    const samples = new Uint8Array(analyser.fftSize);
    source.connect(analyser).connect(engine.createGain()).connect(engine.destination);
    const target = canvas.value;
    const pen = target?.getContext('2d');
    if (pen && target)
      pen.strokeStyle = getComputedStyle(target).getPropertyValue('--contact').trim();
    const start = engine.currentTime;
    let last = -Infinity;
    function trace(now: number) {
      if (controller.signal.aborted) return;
      if (now - last >= 1000 / 30) {
        last = now;
        elapsed.value = (engine.currentTime - start).toFixed(2);
        pen?.clearRect(0, 0, 256, 64);
        if (pen && !prefersReducedMotion()) {
          analyser.getByteTimeDomainData(samples);
          pen.beginPath();
          for (let x = 0; x < 128; x++) {
            let low = 255;
            let high = 0;
            for (let i = 0; i < 8; i++) {
              const sample = samples[x * 8 + i]!;
              low = Math.min(low, sample);
              high = Math.max(high, sample);
            }
            pen.moveTo(2 * x + 0.5, low / 4);
            pen.lineTo(2 * x + 0.5, high / 4);
          }
          pen.stroke();
        }
      }
      frame = requestAnimationFrame(trace);
    }
    engine.addEventListener(
      'statechange',
      () => {
        if (engine.state !== 'running') stop();
      },
      { signal: controller.signal },
    );
    source.addEventListener('ended', stop, { signal: controller.signal });
    source.start();
    state.value = 'playing';
    frame = requestAnimationFrame(trace);
  } catch {
    if (!controller.signal.aborted) failure();
  }
}
function toggle() {
  if (busy.value) stop();
  else void play();
}
function hidden() {
  if (document.hidden) stop();
}
watch(url, stop);
watch(
  () => props.latest,
  () => {
    classic.value = false;
  },
);
onMounted(() => document.addEventListener('visibilitychange', hidden));
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', hidden);
  stop();
});
defineExpose({ play: toggle, stop });
</script>

<template>
  <div class="cry rail">
    <button
      type="button"
      :disabled="!url"
      :aria-label="busy ? 'Stop cry' : 'Play cry'"
      @click="toggle"
    >
      <InstrumentIcon name="audio" :size="18" />{{
        state === 'error' ? 'Retry' : busy ? 'Stop' : 'Play'
      }}
    </button>
    <span v-if="state === 'error'" role="alert">Cry unavailable</span>
    <span v-else-if="!url">No cry</span>
    <div v-show="url && state !== 'error'" class="trace">
      <canvas ref="canvas" width="256" height="64" aria-hidden="true"></canvas>
      <audio
        ref="native"
        v-show="fallback && busy"
        :controls="fallback"
        preload="none"
        @playing="state = 'playing'"
        @ended="stop"
        @error="failure"
      ></audio>
    </div>
    <span v-if="state !== 'error' && (!fallback || !busy)" class="time">{{ elapsed }}s</span>
    <button
      v-if="legacy"
      type="button"
      class="version"
      :aria-pressed="classic"
      aria-label="Legacy cry"
      @click="classic = !classic"
    >
      {{ classic ? 'Legacy' : 'Latest' }}
    </button>
  </div>
</template>

<style scoped>
.cry {
  min-height: 52px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding-inline: 6px;
  border-radius: 6px;
  position: relative;
  min-width: 0;
  --ring-offset: -3px;
}
.cry button {
  min-height: 44px;
  min-width: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font: 600 0.75rem var(--body);
}
.cry span {
  font: 500 0.6875rem var(--digits);
}
.time {
  min-width: 5ch;
}
.version {
  color: var(--contact);
}
.trace {
  position: relative;
  flex: 1;
  min-width: 32px;
  height: 32px;
  background: linear-gradient(transparent 49%, var(--contact) 49% 52%, transparent 52%);
}
canvas,
audio {
  width: 100%;
  height: 32px;
  position: absolute;
  inset: 0;
}
[role='alert'] {
  color: var(--offline);
  flex: 1;
  text-align: center;
}
</style>
