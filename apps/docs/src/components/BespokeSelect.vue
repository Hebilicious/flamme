<script setup vapor lang="ts">
/**
 * Accessible, bespoke dropdown control replacing native `<select>` elements across
 * interactive docs studios. Supports full keyboard navigation (ArrowUp/Down, Home/End,
 * Enter/Space, Escape) and click-outside dismissal.
 */
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue';

export interface BespokeSelectOption<T extends string | number = string | number> {
  readonly value: T;
  readonly label: string;
  readonly meta?: string;
}

const props = defineProps<{
  readonly modelValue: string | number;
  readonly options: readonly BespokeSelectOption[];
  readonly label: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: string | number];
}>();

const open = ref(false);
const activeIndex = ref(0);
const root = ref<HTMLElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
const listId = `bespoke-select-${useId()}`;

const selected = computed(
  () => props.options.find((opt) => opt.value === props.modelValue) ?? props.options[0],
);

function openMenu(): void {
  const idx = props.options.findIndex((opt) => opt.value === props.modelValue);
  activeIndex.value = idx >= 0 ? idx : 0;
  open.value = true;
}

function closeMenu(refocus = false): void {
  open.value = false;
  if (refocus) {
    trigger.value?.focus();
  }
}

function toggleMenu(): void {
  if (open.value) {
    closeMenu();
  } else {
    openMenu();
  }
}

function choose(option: BespokeSelectOption): void {
  emit('update:modelValue', option.value);
  closeMenu(true);
}

function onTriggerKeyDown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!open.value) {
      openMenu();
      return;
    }
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    activeIndex.value = (activeIndex.value + delta + props.options.length) % props.options.length;
    return;
  }
  if (event.key === 'Home' && open.value) {
    event.preventDefault();
    activeIndex.value = 0;
    return;
  }
  if (event.key === 'End' && open.value) {
    event.preventDefault();
    activeIndex.value = Math.max(0, props.options.length - 1);
    return;
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (!open.value) {
      openMenu();
    } else {
      const target = props.options[activeIndex.value];
      if (target !== undefined) choose(target);
    }
    return;
  }
  if (event.key === 'Escape' && open.value) {
    event.preventDefault();
    closeMenu(true);
    return;
  }
  if (event.key === 'Tab' && open.value) {
    closeMenu();
  }
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!open.value) return;
  if (event.target instanceof Node && root.value?.contains(event.target)) {
    return;
  }
  closeMenu();
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown);
});
</script>

<template>
  <div ref="root" class="bespoke-select" :class="{ open }">
    <button
      ref="trigger"
      type="button"
      class="trigger"
      :aria-label="label"
      :aria-expanded="open"
      :aria-controls="open ? listId : undefined"
      :aria-activedescendant="open ? `${listId}-opt-${activeIndex}` : undefined"
      aria-haspopup="listbox"
      @click="toggleMenu"
      @keydown="onTriggerKeyDown"
    >
      <span class="value">
        <span class="label">{{ selected?.label }}</span>
        <span v-if="selected?.meta" class="meta">{{ selected.meta }}</span>
      </span>
      <svg
        class="chevron"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M4 6l4 4 4-4" />
      </svg>
    </button>

    <div v-if="open" :id="listId" class="menu" role="listbox" :aria-label="label">
      <button
        v-for="(option, index) in options"
        :id="`${listId}-opt-${index}`"
        :key="String(option.value)"
        type="button"
        tabindex="-1"
        class="option"
        role="option"
        :aria-selected="option.value === modelValue"
        :class="{ selected: option.value === modelValue, active: index === activeIndex }"
        @mouseenter="activeIndex = index"
        @click="choose(option)"
      >
        <span class="option-copy">
          <span class="option-label">{{ option.label }}</span>
          <span v-if="option.meta" class="option-meta">{{ option.meta }}</span>
        </span>
        <svg
          v-if="option.value === modelValue"
          class="check"
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.bespoke-select {
  position: relative;
  display: inline-block;
  min-width: 10.5rem;
}
.trigger {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.7rem;
  width: 100%;
  padding: 0.48rem 0.78rem;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: var(--bg-raised);
  color: var(--text-strong);
  font: 500 0.84rem/1.2 var(--sans);
  box-shadow: inset 0 1px rgba(255, 255, 255, 0.05);
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease,
    box-shadow 0.14s ease;
}
.trigger:hover,
.bespoke-select.open .trigger {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 8%, var(--bg-raised));
}
.trigger:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.value {
  display: inline-flex;
  align-items: baseline;
  gap: 0.45rem;
  min-width: 0;
}
.label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.meta {
  font: 500 0.76rem/1 var(--mono);
  color: var(--text-faint);
}
.chevron {
  flex: none;
  color: var(--text-faint);
  transition:
    transform 0.16s ease,
    color 0.14s ease;
}
.bespoke-select.open .chevron {
  transform: rotate(180deg);
  color: var(--accent);
}
.menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 45;
  min-width: max(100%, 12.5rem);
  padding: 0.32rem;
  border: 1px solid var(--border-strong);
  border-radius: 12px;
  background: var(--bg-raised);
  box-shadow:
    0 18px 40px rgba(0, 0, 0, 0.42),
    inset 0 1px rgba(255, 255, 255, 0.06);
  display: grid;
  gap: 0.15rem;
}
html[data-theme='light'] .menu {
  box-shadow:
    0 14px 32px rgba(15, 23, 42, 0.14),
    inset 0 1px white;
}
.option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.85rem;
  width: 100%;
  padding: 0.5rem 0.65rem;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--text-soft);
  text-align: left;
  font: 500 0.84rem/1.25 var(--sans);
  transition:
    background-color 0.1s ease,
    color 0.1s ease;
}
.option.active,
.option:hover {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  color: var(--text-strong);
}
.option.selected {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  border-color: color-mix(in srgb, var(--accent) 32%, transparent);
  color: var(--text-strong);
}
.option-copy {
  display: inline-flex;
  align-items: baseline;
  gap: 0.5rem;
}
.option-meta {
  font: 500 0.74rem/1 var(--mono);
  color: var(--text-faint);
}
.check {
  flex: none;
  color: var(--accent);
}
</style>
