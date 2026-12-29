<script setup vapor lang="ts">
/**
 * Mounts the document-level Twoslash and FLM error floating popover controller and owns its
 * styles. Popovers attach directly to `document.body` so they escape overflow clipping, so the
 * style block is unscoped.
 */
import { onBeforeUnmount, onMounted } from 'vue';
import { mountTwoslashPopover } from '../twoslash.js';

let cleanup: (() => void) | undefined;
onMounted(() => {
  cleanup = mountTwoslashPopover();
});
onBeforeUnmount(() => {
  cleanup?.();
  cleanup = undefined;
});
</script>

<template>
  <span hidden />
</template>

<style>
.flm-floating-card {
  --flm-tone: var(--danger);
  position: fixed;
  z-index: 95;
  width: min(30rem, calc(100vw - 24px));
  padding: 0.95rem 1.1rem 0.85rem;
  border: 1px solid color-mix(in srgb, var(--flm-tone) 38%, var(--border-strong));
  border-top: 3px solid var(--flm-tone);
  border-radius: var(--radius);
  background: var(--bg-raised);
  box-shadow:
    0 18px 44px rgba(0, 0, 0, 0.42),
    0 0 0 1px color-mix(in srgb, var(--border) 60%, transparent);
  font-family: var(--sans);
  line-height: 1.5;
  pointer-events: auto;
}
html[data-theme='light'] .flm-floating-card {
  box-shadow:
    0 16px 38px rgba(15, 23, 42, 0.16),
    0 0 0 1px color-mix(in srgb, var(--border) 80%, transparent);
}
.flm-floating-card[data-channel='warning'] {
  --flm-tone: var(--warning);
}
.flm-floating-card[data-channel='class'],
.flm-floating-card[data-channel='logs'] {
  --flm-tone: var(--sky);
}
.flm-floating-card[data-channel='throws'] {
  --flm-tone: var(--violet);
}
.flm-card-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem 0.6rem;
  margin-bottom: 0.55rem;
}
.flm-card-code {
  padding: 0.16rem 0.48rem;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  background: var(--code-bg);
  color: var(--accent-strong);
  font: 700 0.8rem/1.3 var(--mono);
  letter-spacing: 0.02em;
}
.flm-card-channel {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.15rem 0.52rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--flm-tone) 15%, transparent);
  color: var(--flm-tone);
  font: 700 0.68rem/1.35 var(--mono);
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.flm-card-channel::before {
  content: '';
  width: 0.38rem;
  height: 0.38rem;
  border-radius: 50%;
  background: currentColor;
}
.flm-card-group {
  margin-left: auto;
  color: var(--text-faint);
  font: 600 0.72rem/1.3 var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.08em;
}
.flm-card-title {
  margin: 0 0 0.42rem;
  color: var(--text-strong);
  font-size: 0.98rem;
  font-weight: 700;
  line-height: 1.35;
  letter-spacing: -0.02em;
}
.flm-card-summary {
  margin: 0;
  color: var(--text-soft);
  font-size: 0.85rem;
  line-height: 1.55;
}
.flm-card-footer {
  margin: 0.7rem 0 0;
  padding-top: 0.55rem;
  border-top: 1px solid var(--border);
  color: var(--accent);
  font: 600 0.74rem/1.3 var(--mono);
  letter-spacing: 0.02em;
}

.twoslash-floating-popup {
  position: fixed;
  z-index: 90;
  max-width: min(36rem, calc(100vw - 20px));
  padding: 0.55rem 0.78rem;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--bg-raised);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.34);
  font-family: var(--sans);
  line-height: 1.45;
  pointer-events: auto;
}
html[data-theme='light'] .twoslash-floating-popup {
  box-shadow: 0 10px 26px rgba(15, 23, 42, 0.14);
}
.twoslash-popup-type {
  display: block;
  font-family: var(--mono);
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--text-strong);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: transparent;
  padding: 0;
  border: none;
}
.twoslash-popup-docs {
  margin: 0.42rem 0 0;
  padding-top: 0.42rem;
  border-top: 1px solid var(--border);
  font-size: 0.78rem;
  color: var(--text-soft);
}
</style>
