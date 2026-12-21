<script setup vapor lang="ts">
import { onBeforeUnmount, onMounted, shallowRef } from 'vue';
import InstrumentIcon from './InstrumentIcon.vue';

const props = defineProps<{ readonly title: string; readonly modeless?: boolean }>();
const emit = defineEmits<{ readonly close: [] }>();
const sheet = shallowRef<HTMLDialogElement | null>(null);

function onKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.isComposing) return;
  event.preventDefault();
  emit('close');
}

onMounted(() => {
  const element = sheet.value;
  if (!element) return;
  if (!props.modeless && typeof element.showModal === 'function') element.showModal();
  else element.open = true;
  element.querySelector<HTMLElement>('[autofocus]')?.focus();
});

onBeforeUnmount(() => sheet.value?.close?.());
</script>

<template>
  <dialog
    ref="sheet"
    class="sheet"
    :aria-label="props.title"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
    @keydown.stop="onKey"
  >
    <div class="sheet-body">
      <header class="sheet-head">
        <slot name="heading"><h2>{{ props.title }}</h2></slot>
        <button
          type="button"
          class="icon-key"
          aria-label="Close"
          title="Close"
          @click="emit('close')"
        >
          <InstrumentIcon name="close" :size="20" />
        </button>
      </header>
      <div class="sheet-content"><slot /></div>
      <footer v-if="$slots.actions" class="sheet-actions"><slot name="actions" /></footer>
    </div>
  </dialog>
</template>

<style scoped>
.sheet {
  position: fixed;
  inset: 0;
  width: min(32rem, calc(100% - 2rem));
  max-width: 100%;
  max-height: none;
  border: 1px solid var(--rail);
  padding: 0;
  background: linear-gradient(130deg, var(--wash), transparent 42%), var(--panel);
  color: var(--ink);
  box-shadow:
    0 0 0 1px var(--rule),
    0 0 0 3px var(--rail),
    0 -1px 0 3px var(--signal),
    var(--float);
  border-radius: 0.75rem;
  --ring: var(--accent-ink);
  --ring-gap: var(--panel);
}
.sheet[open] {
  animation: open 180ms var(--snap);
}
.sheet::backdrop {
  background: var(--scrim);
}
.sheet:has(input[type='search'])::backdrop,
.party-sheet::backdrop {
  background:
    radial-gradient(ellipse 75% 80% at 0% 0%, var(--glow), transparent 92%),
    radial-gradient(
      ellipse 70% 65% at 95% 100%,
      color-mix(in srgb, var(--secondary) 14%, transparent),
      transparent
    ),
    var(--rail);
}
.sheet-body {
  display: flex;
  flex-direction: column;
  max-height: min(37.5rem, 80dvh);
}
.sheet-head,
.sheet-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.375rem 0.75rem 0.375rem 1rem;
  flex: none;
  border-bottom: 1px solid var(--divider);
}
.sheet-head {
  --ring: var(--signal);
  --ring-gap: var(--rail);
  background: linear-gradient(#ffffff0f, transparent), var(--rail);
  color: var(--on-rail);
  box-shadow: inset 0 -2px var(--glow);
}
.sheet-head h2 {
  margin: 0;
  font: 700 1.25rem/1.5rem var(--display);
  letter-spacing: -0.02em;
}
.sheet-actions {
  border: 0;
  border-top: 1px solid var(--divider);
  margin-block-start: auto;
  padding: 0.75rem 1rem;
}
.sheet-content {
  padding: 1rem;
  overflow-y: auto;
  scrollbar-width: thin;
  overscroll-behavior: contain;
}
@keyframes open {
  from {
    opacity: 0;
    transform: translateY(var(--distance, 8px)) scale(0.99);
  }
}
@media (max-width: 48rem) {
  .sheet {
    margin: auto 0 0;
    width: 100%;
    border-radius: 1rem 1rem 0 0;
    --distance: 24px;
  }
  .sheet[open] {
    animation-duration: 220ms;
  }
  .sheet-body {
    max-height: 88dvh;
    padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  }
}
</style>
