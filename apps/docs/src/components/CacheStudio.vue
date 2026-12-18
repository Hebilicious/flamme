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
function nextTitle(value: string) {
  return samples[(samples.indexOf(value) + 1) % samples.length] ?? 'First light';
}
function edit(value = draft.value.trim()) {
  if (!value || value === visible.value) return;
  pending.value.push(value);
  settled.value = 'idle';
  if (draft.value.trim() === value) draft.value = nextTitle(value);
}
const presets = [
  'Edit online',
  'Queue two offline',
  'Reconnect & replay',
  'Reject an edit',
] as const;
type Preset = (typeof presets)[number];
function tryPreset(preset: Preset) {
  online.value = preset !== 'Queue two offline';
  if (preset === 'Reconnect & replay') return;
  reject.value = preset === 'Reject an edit';
  edit(nextTitle(visible.value));
  if (preset === 'Queue two offline') edit(nextTitle(visible.value));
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
      reject.value = pending.value.length > 0 && 'reject' in stored && stored.reject === true;
      if (draft.value === visible.value) draft.value = 'Blue hour';
    }
  } catch {
    durable.value = false;
  }

  watch(
    [base, pending, online, sent, reject],
    () => {
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            base: base.value,
            pending: pending.value,
            online: online.value,
            sent: sent.value,
            reject: reject.value,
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
        if (draft.value === visible.value) draft.value = nextTitle(visible.value);
        settled.value = reject.value ? 'rejected' : 'confirmed';
        reject.value = false;
      }, 1050);
      onCleanup(() => window.clearTimeout(timer));
    },
    { immediate: true },
  );
});
</script>

<template>
  <div class="studio instrument">
    <div class="presets" role="group" aria-label="Try a cache scenario">
      <button
        v-for="(preset, i) in presets"
        :key="preset"
        type="button"
        class="facet"
        :class="{ ready: preset === 'Reconnect & replay' && !online && pending.length }"
        :disabled="preset === 'Reconnect & replay' ? online : !!pending.length"
        @click="tryPreset(preset)"
      >
        <span>{{ i + 1 }}</span>{{ preset }}
      </button>
    </div>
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
      <form @submit.prevent="edit()">
        <label for="card-title">Card title</label>
        <input
          v-model="draft"
          id="card-title"
          maxlength="28"
          aria-label="New card title"
          placeholder="New card title"
        />
        <button
          class="action primary"
          :disabled="!draft.trim() || draft.trim() === visible"
          type="submit"
        >
          {{ online ? 'Save edit' : 'Queue edit' }}
        </button>
      </form>
    </div>
    <div class="flow" :class="{ rejecting: reject, rollback: settled === 'rejected' }">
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
              :y="i === 2 ? 80 : 117"
              fill="currentColor"
              text-anchor="middle"
              font-size="16"
              font-weight="700"
            >
              {{ label }}
            </text>
          </g>
          <path
            v-if="pending.length"
            class="uplink"
            d="M175 57V32m-7 7 7-7 7 7"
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
        <g :key="visible" stroke="var(--signal)" stroke-width="4">
          <path class="update" pathLength="100" d="M0 110H46C91 110 64 52 111 52H140" />
          <path class="update" pathLength="100" d="M0 110H46C91 110 64 168 111 168H140" />
        </g>
        <circle cx="48" cy="110" r="4" fill="var(--signal)" />
      </svg>
      <div class="subscribers">
        <div v-for="name in ['CardTitle.vue', 'BoardRow.vue']" :key="name">
          <span class="pin" aria-hidden="true" />
          <small>{{ name }}</small><b :key="visible">{{ visible }}</b>
        </div>
      </div>
      <div class="queue">
        <div class="queue-title"><strong>Write queue</strong><b>{{ pending.length }}</b></div>
        <small>{{ durable ? 'Saved on device' : 'In memory only' }} · {{ sent }} sent</small>
        <div class="queue-body">
          <TransitionGroup tag="ol" name="write">
            <li
              v-for="(value, i) in pending"
              :key="sent + i"
              :class="{ sending: head && i === 0, denied: reject && i === 0 }"
            >
              <small>#{{ sent + i + 1 }}</small>{{ value }}
            </li>
          </TransitionGroup>
          <p v-if="!pending.length">Queue empty</p>
        </div>
      </div>
    </div>
    <div
      class="message"
      role="status"
      :class="{ rejected: !pending.length && settled === 'rejected' }"
    >
      <i class="beacon" :class="{ pulse: !!head }" />
      <span v-if="head && reject"
        >Sending “{{ head }}”. The simulated server will reject this edit.</span
      >
      <span v-else-if="head"
        >Sending “{{ head }}”. Both components already show “{{ visible }}”.</span
      >
      <span v-else-if="pending.length"
        >Offline. {{ pending.length }} queued.
        {{
          durable
            ? 'Both components show the latest title. Reconnect to send the queue.'
            : 'Storage is unavailable. Reconnect before reloading.'
        }}</span
      >
      <span v-else-if="settled === 'rejected'"
        >Server rejected the edit. Both components rolled back to “{{ base }}”.</span
      >
      <span v-else-if="settled === 'confirmed'"
        >Server confirmed “{{ base }}”. The queue is empty.</span
      >
      <span v-else>Try “Edit online” to update both components from Card:1.</span>
      <small>Simulation</small>
    </div>
  </div>
</template>

<style scoped>
.presets {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.7rem;
  margin-bottom: 1.5rem;
}
.presets button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.7rem;
  padding: 0.8rem 0.45rem;
  font-size: 0.9rem;
  font-weight: 700;
  line-height: 1.3;
  color: var(--text-strong);
  background-color: var(--code-bg);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
}
.presets span {
  display: grid;
  place-items: center;
  width: 1.55rem;
  height: 1.55rem;
  flex-shrink: 0;
  border-radius: 50%;
  font: 600 0.75rem var(--mono);
  background: var(--accent-soft);
  color: var(--accent);
}
.presets button:last-child span {
  color: var(--danger);
  background: var(--danger-soft);
}
.presets .ready {
  background: var(--facet);
  border-color: var(--accent);
  box-shadow: 0 0 16px var(--wash);
}
.presets button:disabled {
  opacity: 0.55;
  cursor: default;
}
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
label {
  font-size: 0.85rem;
  color: var(--text-soft);
}
.toggle[aria-checked='false'] {
  color: var(--warning);
}
.toggle[aria-checked='true'] {
  color: var(--ok);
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
  --signal: var(--ok);
  display: grid;
  grid-template-columns: 31% 12% 27% 30%;
  align-items: center;
  padding: 1.7rem 0 2.2rem;
}
.flow.rollback {
  --signal: var(--danger);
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
  opacity: 0;
  transition:
    opacity 0.38s,
    translate 0.5s cubic-bezier(0.23, 0.82, 0.32, 1.3),
    rotate 0.38s;
  translate: 0 52px;
}
.pending .layer,
.pending .uplink {
  opacity: 1;
  translate: 0 0;
  filter: drop-shadow(0 0 6px var(--ok-soft));
}
.rejecting .pending .layer {
  color: var(--danger);
}
.rollback .layer {
  translate: -24px -44px;
  rotate: -8deg;
  color: var(--danger);
}
.pending .uplink {
  animation: lift 1.4s ease-out infinite;
}
@keyframes lift {
  from {
    transform: translateY(9px);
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
  animation: notify 0.55s ease-out both;
  filter: drop-shadow(0 0 6px var(--signal));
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
  position: relative;
  border-left: 2px solid var(--signal);
  background:
    linear-gradient(115deg, color-mix(in srgb, var(--signal) 7%, transparent), transparent),
    var(--code-bg);
}
.pin {
  position: absolute;
  top: calc(50% - 4px);
  left: -5px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--signal);
  box-shadow: 0 0 10px var(--signal);
}
.subscribers b {
  animation: appear 0.7s 0.32s ease-out;
}
@keyframes appear {
  from {
    color: var(--signal);
    text-shadow: 0 0 12px var(--signal);
    transform: translateY(3px);
  }
}
.queue {
  margin-left: clamp(1rem, 3.2vw, 3rem);
  min-width: 0;
  box-shadow: var(--shadow);
}
.queue-title,
li {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}
.queue-title {
  justify-content: space-between;
}
.queue-title b {
  color: var(--accent);
  font: 600 1.6rem var(--mono);
}
.queue-body {
  margin-top: 0.8rem;
  height: 6.8rem;
  overflow: auto;
  scrollbar-width: thin;
}
ol,
p {
  font-size: 0.85rem;
  color: var(--text-soft);
  margin: 0;
  padding: 0;
  overflow-wrap: anywhere;
}
ol {
  position: relative;
}
.queue-body p {
  padding: 1.7rem 0;
  text-align: center;
  border: 1px dashed var(--border-strong);
  border-radius: 6px;
}
li {
  position: relative;
  padding: 0.65rem 0.72rem;
  margin-bottom: 0.45rem;
  background: var(--bg-sunken);
  color: var(--text-strong);
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  overflow: hidden;
}
li small {
  color: var(--metal);
}
.sending::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  height: 2px;
  background: var(--ok);
  transform-origin: left;
  animation: send 1.05s linear both;
}
.denied {
  color: var(--danger);
  background: var(--danger-soft);
  border-color: var(--danger);
}
.denied::after {
  background: var(--danger);
}
@keyframes send {
  from {
    transform: scaleX(0);
  }
}
.write-enter-active,
.write-leave-active,
.write-move {
  transition:
    transform 0.38s,
    opacity 0.32s;
}
.write-enter-from {
  opacity: 0;
  transform: translateY(1rem);
}
.write-leave-active {
  position: absolute;
  width: 100%;
}
.write-leave-to {
  opacity: 0;
  transform: translateX(50%);
}
.denied.write-leave-to {
  transform: rotate(-8deg) translateY(-2rem);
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
  .presets {
    grid-template-columns: 1fr 1fr;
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
  .queue-body {
    width: 100%;
    margin-top: 0;
  }
  .queue-title {
    gap: 1rem;
  }
  .controls {
    gap: 1rem;
  }
  form {
    margin: 0;
  }
}
@media (max-width: 40rem) {
  .presets {
    gap: 0.5rem;
    margin-bottom: 1rem;
  }
  .presets button {
    font-size: 0.77rem;
    gap: 0.45rem;
    justify-content: flex-start;
    text-align: left;
  }
  .controls label {
    display: none;
  }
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
    container-type: inline-size;
    grid-template-columns: 1fr;
    grid-template-rows: auto 5rem auto auto;
    gap: 0;
    padding: 1rem 0;
  }
  .stack svg {
    width: 75%;
  }
  .branch {
    height: 97cqw;
    width: 5rem;
    transform: rotate(90deg);
    margin: 0 auto;
  }
  .branch path {
    vector-effect: non-scaling-stroke;
  }
  .pin {
    top: -4px;
    left: calc(50% - 4px);
  }
  .subscribers {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 0.55rem;
  }
  .subscribers div,
  .queue {
    padding: 0.85rem 0.65rem;
  }
  small {
    font-size: 0.68rem;
    overflow-wrap: anywhere;
  }
  b {
    font-size: 0.98rem;
  }
  .message small {
    width: 100%;
    margin-left: 1.4rem;
  }
  .queue {
    margin-top: 1rem;
    gap: 0.5rem;
  }
  .action {
    padding: 0.7rem 0.85rem;
  }
}
</style>
