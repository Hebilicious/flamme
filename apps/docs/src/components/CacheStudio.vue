<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
const storageKey = 'flamme.docs.card-simulator';
const online = ref(true);
const reject = ref(false);
const draft = ref('Solar flare');
const base = ref('First light');
const pending = ref<string[]>([]);
const sent = ref(0);
const settled = ref<'idle' | 'confirmed' | 'rejected'>('idle');
const durable = ref(true);
const visible = computed(() => pending.value.at(-1) ?? base.value);
const head = computed(() => (online.value ? pending.value[0] : undefined));
const samples = ['First light', 'Solar flare', 'Blue hour', 'Night sky'];
function edit() {
  const value = draft.value.trim();
  if (!value || value === visible.value) return;
  pending.value.push(value);
  draft.value = samples[(samples.indexOf(value) + 1) % samples.length] ?? 'First light';
}
onMounted(() => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (
      stored &&
      typeof stored === 'object' &&
      'base' in stored &&
      typeof stored.base === 'string' &&
      'pending' in stored &&
      Array.isArray(stored.pending) &&
      stored.pending.every((s: unknown) => typeof s === 'string') &&
      'online' in stored &&
      typeof stored.online === 'boolean' &&
      'sent' in stored &&
      typeof stored.sent === 'number'
    ) {
      base.value = stored.base;
      pending.value = stored.pending;
      online.value = stored.online;
      sent.value = stored.sent;
      if (draft.value === visible.value) draft.value = 'Blue hour';
    }
  } catch {
    durable.value = false;
  }

  watch(
    [base, pending, online, sent],
    () => {
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            base: base.value,
            pending: pending.value,
            online: online.value,
            sent: sent.value,
          }),
        );
      } catch {
        durable.value = false;
      }
    },
    { deep: true },
  );
  watch(
    head,
    (value, _, onCleanup) => {
      if (!value) return;
      const timer = window.setTimeout(() => {
        pending.value.shift();
        sent.value++;
        if (!reject.value) base.value = value;
        if (draft.value === visible.value) draft.value = value;
        settled.value = reject.value ? 'rejected' : 'confirmed';
      }, 1050);
      onCleanup(() => window.clearTimeout(timer));
    },
    { immediate: true },
  );
});
</script>

<template>
  <div class="studio instrument">
    <div class="controls">
      <button
        type="button"
        class="toggle"
        role="switch"
        :aria-checked="online"
        aria-label="Online"
        @click="online = !online"
      >
        <i />{{ online ? 'Online' : 'Offline' }}
      </button>
      <button
        type="button"
        class="toggle error"
        role="switch"
        :aria-checked="reject"
        @click="reject = !reject"
      >
        <i /> Simulate server error
      </button>
      <form @submit.prevent="edit">
        <input
          v-model="draft"
          maxlength="28"
          aria-label="New card title"
          placeholder="New card title"
        />
        <button
          class="action primary"
          :disabled="!draft.trim() || draft.trim() === visible"
          type="submit"
        >
          Edit card
        </button>
      </form>
    </div>
    <div class="flow">
      <div class="stack" :class="{ pending: pending.length }">
        <svg viewBox="0 0 350 275" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="sheet" x1="0" y1="0" x2="1" y2="1">
              <stop stop-color="var(--bg-raised)" />
              <stop offset=".56" stop-color="var(--accent-soft)" />
              <stop offset="1" stop-color="var(--bg-raised)" />
            </linearGradient>
            <pattern
              id="grid"
              width="14"
              height="14"
              patternUnits="userSpaceOnUse"
              patternTransform="skewX(-24)"
            >
              <path d="M14 0H0V14" stroke="var(--border-strong)" stroke-width=".7" />
            </pattern>
          </defs>
          <g stroke="var(--border-strong)" stroke-dasharray="3 5">
            <path d="M23 74V187M327 74V187M175 135V248M175 15V128" />
          </g>
          <g
            v-for="(label, i) in ['Confirmed', 'Card:1', 'Optimistic']"
            :key="label"
            :class="{ layer: i === 2 }"
            :transform="'translate(0 ' + (112 - i * 54) + ')'"
          >
            <path d="M23 75v8l152 60 152-60v-8" stroke="currentColor" fill="var(--code-bg)" />
            <path d="M23 75 175 15 327 75 175 135Z" fill="url(#sheet)" stroke="currentColor" />
            <path d="M23 75 175 15 327 75 175 135Z" fill="url(#grid)" />
            <text
              x="175"
              y="117"
              fill="currentColor"
              text-anchor="middle"
              font-size="13"
              font-weight="700"
            >
              {{ label }}
            </text>
          </g>
          <path
            class="uplink"
            d="M175 94V43m-7 7 7-7 7 7"
            stroke="currentColor"
            stroke-width="1.7"
          />
        </svg>
        <div class="record"><small>Confirmed title</small> <b>{{ base }}</b></div>
      </div>
      <svg
        viewBox="0 0 140 220"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
        class="branch"
      >
        <path
          d="M0 110H46C91 110 64 52 111 52H140M46 110C91 110 64 168 111 168H140"
          stroke="var(--border-strong)"
          stroke-width="1.5"
        />
        <g :key="visible" stroke="var(--ok)" stroke-width="3">
          <path class="update" pathLength="100" d="M0 110H46C91 110 64 52 111 52H140" />
          <path class="update" pathLength="100" d="M0 110H46C91 110 64 168 111 168H140" />
        </g>
        <circle cx="48" cy="110" r="4" fill="var(--ok)" />
      </svg>
      <div class="subscribers">
        <div v-for="name in ['CardTitle.vue', 'BoardRow.vue']" :key="name">
          <small>{{ name }}</small><b :key="visible">{{ visible }}</b>
        </div>
      </div>
      <div class="queue">
        <small>{{ durable ? 'Local storage' : 'In memory only' }}</small>
        <dl>
          <div>
            <dt>Queued</dt>
            <dd>{{ pending.length }}</dd>
          </div>
          <div>
            <dt>Sent</dt>
            <dd>{{ sent }}</dd>
          </div>
        </dl>
        <ol v-if="pending.length">
          <li v-for="(value, i) in pending" :key="i">{{ value }}</li>
        </ol>
        <p v-else>No pending writes</p>
      </div>
    </div>
    <div
      class="message"
      role="status"
      :class="{ rejected: !pending.length && settled === 'rejected' }"
    >
      <i class="beacon" :class="{ pulse: !!head }" />
      <span v-if="head">Sending “{{ head }}”. Both fragments already show the latest edit.</span>
      <span v-else-if="pending.length"
        >Offline. {{ pending.length }} queued.
        {{
          durable
            ? 'Reload to see the edit survive, or reconnect to send it.'
            : 'Storage is unavailable. Reconnect before reloading.'
        }}</span
      >
      <span v-else-if="settled === 'rejected'"
        >Server rejected the edit. Both fragments rolled back to “{{ base }}”.</span
      >
      <span v-else-if="settled === 'confirmed'"
        >Server confirmed “{{ base }}”. The queue is empty.</span
      >
      <span v-else
        >Both fragments subscribe to Card:1. Edit the title to update them together.</span
      >
      <small>Simulation</small>
    </div>
  </div>
</template>

<style scoped>
.controls,
.toggle,
form,
.message {
  display: flex;
  align-items: center;
  gap: 0.85rem;
  flex-wrap: wrap;
}
.controls {
  gap: 1.7rem;
  padding-bottom: 1.5rem;
  border-bottom: 1px solid var(--border);
}
.toggle {
  border: 0;
  padding: 0.5rem 0;
  background: none;
  font-weight: 650;
  font-size: 0.91rem;
  --ink: var(--ok);
}
.error {
  --ink: var(--danger);
}
.toggle i {
  display: block;
  width: 2.45rem;
  height: 1.33rem;
  border-radius: 2rem;
  border: 1px solid currentColor;
  position: relative;
  color: var(--text-faint);
}
.toggle i::after {
  content: '';
  position: absolute;
  left: 3px;
  top: 50%;
  transform: translateY(-50%);
  width: 0.86rem;
  height: 0.86rem;
  background: currentColor;
  border-radius: 50%;
  transition: transform 0.24s;
}
.toggle[aria-checked='true'] i {
  color: var(--ink);
  background: color-mix(in srgb, var(--ink) 16%, transparent);
}
.toggle[aria-checked='true'] i::after {
  transform: translate(1.06rem, -50%);
}
form {
  margin-left: auto;
  flex-wrap: nowrap;
}
input {
  background: var(--code-bg);
  border: 1px solid var(--border-strong);
  padding: 0.66rem 0.94rem;
  border-radius: var(--radius-sm);
  width: 14rem;
  min-width: 0;
  line-height: 1.35;
}
.action {
  font-size: 0.88rem;
  padding: 0.72rem 1.2rem;
  white-space: nowrap;
}
.action:disabled {
  opacity: 0.6;
  cursor: default;
}
.flow {
  display: grid;
  grid-template-columns: 31% 12% 27% 30%;
  align-items: center;
  padding: 1.7rem 0 2.2rem;
}
.stack {
  text-align: center;
  color: var(--metal);
}
.stack svg {
  width: 100%;
  max-width: 23rem;
}
.layer,
.uplink {
  color: var(--ok);
  opacity: 0.27;
  transition: opacity 0.5s;
}
.pending .layer,
.pending .uplink {
  opacity: 1;
  filter: drop-shadow(0 0 6px var(--ok-soft));
}
.pending .uplink {
  animation: lift 1.4s ease-out infinite;
}
@keyframes lift {
  from {
    transform: translateY(16px);
    opacity: 0;
  }
}
.record,
.subscribers div {
  display: grid;
  gap: 0.3rem;
}
small {
  font: 0.77rem/1.5 var(--mono);
  color: var(--text-faint);
}
b {
  font-size: 1.18rem;
  color: var(--text-strong);
  overflow-wrap: anywhere;
  line-height: 1.3;
}
.branch {
  width: 100%;
  height: 15rem;
}
.update {
  stroke-dasharray: 12 100;
  animation: notify 0.8s both;
}
@keyframes notify {
  from {
    stroke-dashoffset: 12;
  }
  to {
    stroke-dashoffset: -100;
  }
}
.subscribers {
  display: grid;
  gap: 1.4rem;
}
.subscribers div,
.queue {
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 1.15rem 1.4rem;
}
.subscribers div {
  border-left: 2px solid var(--ok);
}
.subscribers b {
  animation: appear 0.55s ease-out;
}
@keyframes appear {
  from {
    color: var(--ok);
    transform: translateY(3px);
  }
}
.queue {
  margin-left: clamp(1rem, 3.2vw, 3rem);
}
dl {
  display: flex;
  gap: 2rem;
  margin: 0.85rem 0;
}
dt,
p,
ol {
  font-size: 0.83rem;
  color: var(--text-soft);
  margin: 0;
}
ol {
  max-height: 5rem;
  overflow: auto;
  padding-left: 1.3rem;
  overflow-wrap: anywhere;
}
dd {
  font-size: 1.8rem;
  line-height: 1.4;
  margin: 0;
  color: var(--accent);
}
.message {
  padding: 1.1rem 1.3rem;
  border: 1px solid var(--border);
  background: var(--code-bg);
  font-size: 0.91rem;
  overflow-wrap: anywhere;
}
.message span {
  flex: 1;
}
.message i {
  color: var(--ok);
}
.rejected i {
  color: var(--danger);
}
@media (max-width: 62rem) {
  .flow {
    grid-template-columns: 41% 16% 43%;
    gap: 1rem 0;
  }
  .queue {
    grid-column: 1/-1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin: 0;
    flex-wrap: wrap;
  }
  dl {
    margin: 0;
  }
  .controls {
    gap: 1rem;
  }
  form {
    margin: 0;
  }
}
@media (max-width: 40rem) {
  .controls {
    gap: 0.45rem 1.1rem;
  }
  .toggle {
    font-size: 0.8rem;
    gap: 0.55rem;
  }
  form {
    width: 100%;
    gap: 0.5rem;
  }
  input {
    flex: 1;
  }
  .flow {
    grid-template-columns: 1fr;
    padding: 1rem 0;
  }
  .stack svg {
    width: 75%;
  }
  .branch {
    height: 3rem;
    width: 6rem;
    transform: rotate(90deg);
    margin: 0.75rem auto;
  }
  .subscribers {
    grid-template-columns: 1fr 1fr;
    gap: 0.55rem;
  }
  .subscribers div,
  .queue {
    padding: 0.85rem 0.65rem;
  }
  small {
    font-size: 0.71rem;
  }
  b {
    font-size: 0.98rem;
  }
  .message small {
    width: 100%;
    margin-left: 1.4rem;
  }
  .action {
    padding: 0.7rem 0.85rem;
  }
}
</style>
