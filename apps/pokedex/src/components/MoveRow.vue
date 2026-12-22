<fragment lang="graphql">
fragment MoveRow on Move {
  name
  type
  damageClass
  power
}
</fragment>

<script lang="ts">
/** How one species learns the move, on the species' own list. */
export interface Learned {
  readonly level: string;
  readonly stab: boolean;
  readonly codes: readonly string[];
  readonly games: readonly string[];
}
</script>

<script setup vapor lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import { gameNames } from '../game-marks.js';
import { damageIcons } from '../move-options.js';
import GameMark from './GameMark.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import TypeEmblem from './TypeEmblem.vue';

const props = defineProps<{ readonly move: MoveRow$key; readonly learned?: Learned | undefined }>();
const { data: move } = useFragment(() => props.move, MoveRow);
</script>

<template>
  <span v-if="move" class="face">
    <span class="disc" :title="move.type ?? 'Unknown type'">
      <TypeEmblem v-if="move.type" :type="move.type" :size="24" />
      <span v-else>?</span>
    </span>
    <span class="summary">
      <strong>{{ move.name }}</strong>
      <span class="line">
        <span class="class-icon" :title="move.damageClass">
          <InstrumentIcon :name="damageIcons[move.damageClass]" :size="16" />
          <span class="visually-hidden">{{ move.damageClass }}</span>
        </span>
        <span v-if="learned">{{ learned.level }}</span>
        <span v-else>{{ move.type ?? '—' }}</span>
        <b v-if="learned?.stab" class="stab" title="Same-type attack bonus">STAB</b>
        <span class="codes" v-if="learned">
          <span v-for="(code, j) in learned.codes" :key="code" :title="learned.games[j]">
            <GameMark
              v-for="name in gameNames(learned.games[j] ?? code)"
              :key="name"
              :name="name"
              :size="16"
            />
            <span class="visually-hidden">{{ code }}</span>
          </span>
        </span>
      </span>
    </span>
    <span class="power"><small>Pow</small>{{ move.power ?? '—' }}</span>
  </span>
</template>
