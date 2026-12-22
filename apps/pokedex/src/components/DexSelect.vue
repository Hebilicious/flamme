<script setup vapor lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue';
import ItemIcon from './ItemIcon.vue';
import InstrumentIcon, { type InstrumentIconName } from './InstrumentIcon.vue';

export interface DexSelectOption {
  readonly value: string | number;
  readonly label: string;
  readonly meta?: string;
  readonly swatch?: string;
  readonly swatchType?: string | undefined;
  readonly icon?: InstrumentIconName;
  readonly itemIcon?: number;
}

const props = defineProps<{
  readonly options: readonly DexSelectOption[];
  readonly modelValue: string | number | null;
  readonly ariaLabel: string;
  readonly placeholder?: string;
  readonly searchable?: boolean;
  readonly disabled?: boolean;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: string | number] }>();
const trigger = shallowRef<HTMLButtonElement | null>(null);
const popup = shallowRef<HTMLElement | null>(null);
const search = shallowRef<HTMLInputElement | null>(null);
const listId = `dex-select-${useId()}`;
const open = ref(false);
const query = ref('');
const active = ref(0);
const selected = computed(() => props.options.find((option) => option.value === props.modelValue));
const choices = computed(() => {
  const term = query.value.trim().toLowerCase();
  return term
    ? props.options.filter((option) => option.label.toLowerCase().includes(term))
    : props.options;
});
const activeId = computed(() =>
  open.value && choices.value[active.value] ? `${listId}-${active.value}` : undefined,
);

function place(): void {
  const box = trigger.value?.getBoundingClientRect();
  const menu = popup.value;
  if (!box || !menu) return;
  const below = window.innerHeight - box.bottom;
  const above = below < 280 && box.top > below;
  const width = Math.min(Math.max(box.width, 208), window.innerWidth - 16);
  const left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8));
  menu.style.width = `${width}px`;
  menu.style.left = `${left}px`;
  menu.style.top = above ? 'auto' : `${box.bottom + 5}px`;
  menu.style.bottom = above ? `${window.innerHeight - box.top + 5}px` : 'auto';
  menu.style.maxHeight = `${Math.min(320, (above ? box.top : below) - 13)}px`;
  menu.style.transformOrigin = `${box.left + box.width / 2 - left}px ${above ? 'bottom' : 'top'}`;
}

function reveal(index: number): void {
  active.value = index;
  void nextTick(() => {
    if (activeId.value)
      document.getElementById(activeId.value)?.scrollIntoView?.({ block: 'nearest' });
  });
}

function show(): void {
  if (props.disabled || open.value) return;
  query.value = '';
  open.value = true;
  place();
  popup.value?.showPopover?.();
  reveal(
    Math.max(
      0,
      choices.value.findIndex((item) => item.value === props.modelValue),
    ),
  );
  void nextTick(() => {
    if (open.value) search.value?.focus({ preventScroll: true });
  });
}

function close(refocus = false): void {
  if (!open.value) return;
  open.value = false;
  popup.value?.hidePopover?.();
  if (refocus) trigger.value?.focus({ preventScroll: true });
}

function choose(option: DexSelectOption): void {
  close(true);
  emit('update:modelValue', option.value);
}

function onKey(event: KeyboardEvent): void {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
  const count = choices.value.length;
  switch (event.key) {
    case 'ArrowDown':
    case 'ArrowUp':
      if (!open.value) show();
      else if (count) reveal((active.value + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
      break;
    case 'Home':
    case 'End':
      show();
      reveal(event.key === 'Home' ? 0 : Math.max(0, choices.value.length - 1));
      break;
    case 'Enter':
    case ' ': {
      if (event.key === ' ' && event.target === search.value) return;
      const option = choices.value[active.value];
      if (!open.value) show();
      else if (option) choose(option);
      break;
    }
    case 'Escape':
      if (!open.value) return;
      close(true);
      break;
    case 'Tab':
      close(event.target === search.value);
      return;
    default:
      return;
  }
  event.preventDefault();
  event.stopPropagation();
}

function dismiss(event: Event): void {
  const target = event.target;
  if (target instanceof Node && !trigger.value?.contains(target) && !popup.value?.contains(target))
    close();
}

watch(query, () => reveal(0), { flush: 'sync' });
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) close();
  },
);
watch(open, (visible, _, onCleanup) => {
  if (!visible) return;
  document.addEventListener('pointerdown', dismiss, true);
  document.addEventListener('focusin', dismiss);
  window.addEventListener('resize', place);
  document.addEventListener('scroll', place, true);
  onCleanup(() => {
    document.removeEventListener('pointerdown', dismiss, true);
    document.removeEventListener('focusin', dismiss);
    window.removeEventListener('resize', place);
    document.removeEventListener('scroll', place, true);
  });
});
onMounted(() => {
  if (popup.value) popup.value.popover = 'manual';
});
onBeforeUnmount(() => close());
</script>

<template>
  <div class="dex-select" @keydown="onKey">
    <button
      ref="trigger"
      type="button"
      class="key trigger"
      :disabled="disabled"
      :role="searchable ? undefined : 'combobox'"
      :aria-label="ariaLabel"
      :title="selected?.label"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="listId"
      :aria-activedescendant="searchable ? undefined : activeId"
      @click="open ? close() : show()"
    >
      <i
        v-if="selected?.swatch"
        :data-type="selected.swatchType ?? selected.value"
        :style="{ background: selected.swatch }"
      ></i>
      <ItemIcon v-if="selected?.itemIcon !== undefined" :icon="selected.itemIcon" />
      <InstrumentIcon v-if="selected?.icon" :name="selected.icon" :size="18" />
      <span>{{ selected?.label ?? placeholder ?? 'Choose' }}</span>
      <InstrumentIcon class="chevron" name="chevron-down" :size="16" />
    </button>
    <div ref="popup" class="popup" :class="{ open }" :inert="!open">
      <label v-if="searchable" class="field">
        <InstrumentIcon name="search" :size="18" />
        <input
          ref="search"
          v-model="query"
          role="combobox"
          :aria-label="ariaLabel"
          :aria-controls="listId"
          :aria-expanded="open"
          :aria-activedescendant="activeId"
          aria-autocomplete="list"
          autocomplete="off"
          type="search"
        />
      </label>
      <div :id="listId" class="options" role="listbox" :aria-label="ariaLabel">
        <button
          v-for="(option, index) in choices"
          :id="`${listId}-${index}`"
          :key="option.value"
          type="button"
          role="option"
          tabindex="-1"
          :aria-selected="modelValue === option.value"
          :class="{ active: index === active }"
          @pointermove="active = index"
          @mousedown.prevent
          @click="choose(option)"
        >
          <i
            v-if="option.swatch"
            :data-type="option.swatchType ?? option.value"
            :style="{ background: option.swatch }"
          ></i>
          <ItemIcon v-if="option.itemIcon !== undefined" :icon="option.itemIcon" />
          <InstrumentIcon v-if="option.icon" :name="option.icon" :size="18" />
          <span>{{ option.label }}</span>
          <small v-if="option.meta">{{ option.meta }}</small>
          <InstrumentIcon class="mark" name="check" :size="18" />
        </button>
      </div>
      <span v-if="!choices.length" role="status">No matches</span>
    </div>
  </div>
</template>

<style scoped>
.dex-select {
  --item-size: 32px;
  min-width: 0;
}
.trigger {
  width: 100%;
  padding-inline: 0.625rem;
  justify-content: start;
}
.trigger > svg {
  flex: none;
}
.trigger span {
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.chevron {
  margin-inline-start: auto;
  transition: transform 150ms var(--snap);
}
.trigger[aria-expanded='true'] .chevron {
  transform: rotate(180deg);
}
.trigger[aria-expanded='true'] {
  border-color: var(--accent-ink, var(--focus));
}
.trigger:disabled {
  opacity: 0.5;
}
.popup {
  display: none;
  flex-direction: column;
  position: fixed;
  inset: auto;
  z-index: 15;
  margin: 0;
  padding: 0.3125rem;
  border-radius: 12px;
  border: 1px solid var(--rule);
  background: var(--panel);
  color: var(--ink);
  box-shadow: var(--float), var(--seam);
  overflow: hidden;
  overscroll-behavior: contain;
  opacity: 0;
  visibility: hidden;
  transform: scale(0.97);
  transition:
    opacity 125ms var(--snap),
    transform 125ms var(--snap),
    visibility 125ms,
    display 125ms allow-discrete,
    overlay 125ms allow-discrete;
}
.popup.open {
  display: flex;
  visibility: visible;
  opacity: 1;
  transform: none;
  transition-duration: 175ms;
}
@starting-style {
  .popup.open {
    opacity: 0;
    transform: scale(0.97);
  }
}
.options {
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.options button {
  width: 100%;
  display: flex;
  gap: 0.5rem;
  align-items: center;
  min-height: var(--hit);
  padding: 0.375rem 0.5rem;
  border-radius: var(--radius);
  text-align: start;
  font: 600 0.875rem/1.4 var(--body);
  overflow-wrap: anywhere;
}
.options [aria-selected='false'] .mark {
  visibility: hidden;
}
.options span:not(.item-icon) {
  flex: 1;
}
.options small,
.popup > span {
  font: 500 0.75rem/1.4 var(--digits);
  color: var(--muted);
}
.popup > span {
  padding: 0.75rem;
}
.options .active {
  background: color-mix(in srgb, var(--type-color, var(--focus)) 12%, var(--panel));
  box-shadow: inset 0 0 0 1px var(--accent-ink, var(--focus));
}
i {
  flex: none;
  width: 1rem;
  height: 1rem;
  border: 1px solid var(--chip-ink);
  border-radius: 50%;
}
.field {
  margin: 0.375rem 0.375rem 0.5rem;
}
</style>
