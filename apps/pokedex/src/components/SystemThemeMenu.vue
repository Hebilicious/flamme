<script setup vapor lang="ts">
import { ref } from 'vue';
import { hardwareFinishes, useHardwareTheme } from '../theme-store.js';
import InstrumentSheet from './InstrumentSheet.vue';

const emit = defineEmits<{ readonly close: [] }>();
const { theme, setTheme } = useHardwareTheme();
const effects = ref(document.documentElement.dataset['effects'] !== 'off');

function toggleEffects(): void {
  effects.value = !effects.value;
  const value = effects.value ? 'on' : 'off';
  document.documentElement.dataset['effects'] = value;
  try {
    localStorage.setItem('flamme.pokedex.effects', value);
  } catch {}
}
</script>

<template>
  <InstrumentSheet title="Hardware" @close="emit('close')">
    <div class="finishes" role="radiogroup" aria-label="Hardware theme">
      <label v-for="finish in hardwareFinishes" :key="finish.id">
        <span class="sample" :data-finish="finish.id" aria-hidden="true"><i></i><b>#0025</b></span>
        {{ finish.name }}
        <input
          type="radio"
          name="hardware"
          :value="finish.id"
          :checked="theme === finish.id"
          @change="setTheme(finish.id)"
        />
      </label>
    </div>
    <label class="effects">
      Motion effects
      <input type="checkbox" role="switch" :checked="effects" @change="toggleEffects" />
    </label>
    <p>Reduced motion takes priority.</p>
  </InstrumentSheet>
</template>

<style scoped>
.finishes {
  display: grid;
  gap: 0.75rem;
}
label {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  font: 600 0.9375rem/1.4 var(--body);
  cursor: pointer;
  border-radius: 10px;
  transition: transform 120ms var(--snap);
}
.finishes label {
  border: 1px solid var(--rule);
  padding: 0.625rem 0.75rem;
  background: var(--panel);
  box-shadow: var(--seam), var(--lift);
}
.finishes label:has(:checked) {
  outline: 2px solid var(--accent-ink);
  outline-offset: 1px;
  background: var(--inset);
  box-shadow: inset 0 2px 5px #0002;
}
.sample {
  width: 4.5rem;
  flex: none;
  background: var(--deck);
  color: var(--ink);
  border-radius: 6px;
  overflow: hidden;
  border: 2px solid var(--housing);
}
.sample i {
  display: flex;
  align-items: center;
  background: var(--housing);
  height: 1.125rem;
  padding-left: 0.25rem;
}
.sample i::before {
  content: '';
  width: 0.75rem;
  height: 0.75rem;
  background: radial-gradient(
    circle at 32% 24%,
    var(--lens-glint),
    var(--lens-core) 58%,
    var(--rail)
  );
  border: 1px solid white;
  border-radius: 50%;
}
.sample b {
  display: block;
  font: 600 0.8125rem/1.8 var(--digits);
  text-align: center;
}
input {
  flex: none;
  width: 1.125rem;
  height: 1.125rem;
  margin: 0;
  margin-inline-start: auto;
  cursor: pointer;
  accent-color: var(--accent-ink);
}
.effects {
  margin-top: 1rem;
  min-height: var(--hit);
  padding-inline: 0.5rem;
}
.effects input {
  appearance: none;
  width: 3rem;
  height: 1.625rem;
  border-radius: 1rem;
  border: 1px solid var(--rule);
  background: var(--rail);
  box-shadow: inset 0 2px 4px #0006;
}
.effects input::before {
  content: '';
  display: block;
  border-radius: 50%;
  width: 1.25rem;
  height: 1.25rem;
  margin: 2px;
  background: var(--rim);
  box-shadow:
    var(--seam),
    0 1px 2px #0008;
  transition: transform 150ms var(--snap);
}
.effects input:checked {
  background: color-mix(in srgb, var(--signal) 40%, var(--rail));
}
.effects input:checked::before {
  transform: translate3d(1.375rem, 0, 0);
  background: var(--signal);
}
@media (hover: hover) and (pointer: fine) {
  label:hover {
    box-shadow:
      inset 0 0 0 1px var(--accent-ink),
      var(--lift);
  }
  .finishes label:hover {
    border-color: var(--accent-ink);
    transform: translateY(-1px);
  }
}
.finishes label:active,
.effects:active {
  transform: scale(0.97);
}
p {
  color: var(--muted);
  margin: 0 0.5rem;
  font-size: 0.8125rem;
}
@media (forced-colors: active) {
  .effects input {
    appearance: auto;
  }
}
</style>
