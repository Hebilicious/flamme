<script setup vapor lang="ts">
import { computed } from 'vue';

const props = defineProps<{ readonly version: string }>();
const titles: Readonly<Record<string, string>> = {
  'Legends Za': 'Legends: Z-A',
  'Legends Arceus': 'Legends: Arceus',
  'Lets Go Eevee': "Let's Go Eevee",
  'Lets Go Pikachu': "Let's Go Pikachu",
  Firered: 'FireRed',
  Leafgreen: 'LeafGreen',
  Heartgold: 'HeartGold',
  Soulsilver: 'SoulSilver',
};
const colors: Readonly<Record<string, string>> = {
  Red: '#e84839',
  Blue: '#4384de',
  Yellow: '#f3c328',
  Gold: '#d49c21',
  Silver: '#9faeba',
  Crystal: '#58bee2',
  Ruby: '#d43d52',
  Sapphire: '#4368dc',
  Emerald: '#23ad77',
  FireRed: '#ef5c32',
  LeafGreen: '#71b83e',
  Diamond: '#8aa9e9',
  Pearl: '#e999bb',
  Platinum: '#96969e',
  HeartGold: '#e6ac23',
  SoulSilver: '#9caacb',
  Black: '#383847',
  White: '#f6f5ee',
  'Black 2': '#4c5268',
  'White 2': '#e9e8ef',
  X: '#2985dc',
  Y: '#d53b55',
  'Omega Ruby': '#dc4233',
  'Alpha Sapphire': '#3081e1',
  Sun: '#f38c32',
  Moon: '#7264c7',
  'Ultra Sun': '#f5aa2a',
  'Ultra Moon': '#684cbd',
  "Let's Go Pikachu": '#f6c633',
  "Let's Go Eevee": '#be8555',
  Sword: '#18b9e0',
  Shield: '#df337b',
  'Brilliant Diamond': '#6abce4',
  'Shining Pearl': '#e68fc1',
  'Legends: Arceus': '#499d99',
  Scarlet: '#ed4436',
  Violet: '#9854d6',
  'Legends: Z-A': '#41b884',
};
const games = computed(() => props.version.split(' / ').map((name) => titles[name] ?? name));
</script>

<template>
  <span class="editions">
    <span
      v-for="game in games"
      :key="game"
      class="edition"
      :style="{ '--edition': colors[game] }"
      >{{ game }}</span
    >
  </span>
</template>

<style scoped>
.editions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.edition {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: 5px;
  background: var(--inset);
  color: var(--ink);
  box-shadow: inset 0 0 0 1px var(--divider);
  font: 600 0.8125rem/1.25 var(--body);
}
.edition::before {
  content: '';
  flex: none;
  width: 8px;
  height: 8px;
  background: var(--edition, var(--key));
  border-radius: 50%;
  outline: 1px solid color-mix(in srgb, currentColor 35%, transparent);
}
</style>
