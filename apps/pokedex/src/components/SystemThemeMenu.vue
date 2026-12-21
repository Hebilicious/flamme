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
      <label v-for="finish in hardwareFinishes" :key="finish.id" :data-finish="finish.id">
        <span class="sample" aria-hidden="true"><i></i><b>#0025</b></span>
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
    <label class="effects"
      ><input type="checkbox" :checked="effects" @change="toggleEffects" />Motion effects</label
    >
    <p>Your device’s reduced motion setting always takes priority.</p>
  </InstrumentSheet>
</template>

<style scoped>
.finishes {
  display: grid;
  gap: 0.75rem;
}
.finishes label,
.effects {
  display: flex;
  align-items: center;
  gap: 1rem;
  font-weight: 600;
  cursor: pointer;
}
.finishes label {
  border: 1px solid var(--rule);
  border-radius: var(--radius);
  padding: 0.625rem 0.75rem;
}
.finishes label:has(:checked) {
  outline: 2px solid var(--key);
  outline-offset: 1px;
}
.sample {
  width: 4.75rem;
  flex: none;
  background: var(--sample-deck);
  color: var(--sample-ink);
  border-radius: 4px;
  overflow: hidden;
  border: 1px solid var(--chip-ink);
}
.sample i {
  display: flex;
  align-items: center;
  background: var(--sample-case);
  height: 1.125rem;
  padding-left: 0.25rem;
}
.sample i::before {
  content: '';
  width: 0.75rem;
  height: 0.75rem;
  background: radial-gradient(circle at 32% 24%, var(--lens-glint), var(--lens-core) 58%, #061336);
  border: 1px solid white;
  border-radius: 50%;
}
.sample b {
  display: block;
  font: 600 0.8125rem/1.5rem var(--digits);
  text-align: center;
}
[data-finish='crimson'] {
  --sample-case: #b31434;
  --sample-deck: #eeefe9;
  --sample-ink: #15202a;
}
[data-finish='obsidian'] {
  --sample-case: #242a38;
  --sample-deck: #0b1119;
  --sample-ink: #f4f7fc;
}
[data-finish='olive'] {
  --sample-case: #384527;
  --sample-deck: #cfd59e;
  --sample-ink: #172312;
}
[data-finish='olive'] b {
  font:
    400 1rem/1.5rem 'VT323',
    monospace;
}
input {
  width: 1.125rem;
  height: 1.125rem;
  margin: 0;
}
.finishes input {
  margin-left: auto;
}
.effects {
  margin-top: 1rem;
  min-height: var(--hit);
}
p {
  color: var(--muted);
  margin: 0;
  font-size: 0.8125rem;
}
</style>
