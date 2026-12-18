<script setup lang="ts">
import { Cache } from '@flamme-graphql/runtime';
import { computed, onMounted, ref, watch } from 'vue';

interface Message {
  author: string;
  text: string;
  time: string;
}

const storageKey = 'flamme.docs.chat.v1';
const cache = new Cache({});
const selection = {
  fields: {
    author: { type: 'String', modifiers: 'String!', keyRaw: 'author', visible: true },
    text: { type: 'String', modifiers: 'String!', keyRaw: 'text', visible: true },
    time: { type: 'String', modifiers: 'String!', keyRaw: 'time', visible: true },
  },
};
let sequence = 0;
let optimistic = cache.createLayer(true);
const confirmed = ref<string[]>([]);
const pending = ref<string[]>([]);
const online = ref(true);
const reject = ref(false);
const rollback = ref('');
const durable = ref(true);
const draft = ref('');
const thread = ref<HTMLElement>();
const samples = ['Ready to ship!', 'I’ll check mobile.', 'Looks great!'];
const head = computed(() => (online.value ? pending.value[0] : undefined));
const messages = computed(() => [...confirmed.value, ...pending.value].map(read));
const latest = computed(() => messages.value.at(-1));

function read(id: string) {
  const { data } = cache.read<Message>({ parent: id, selection });
  if (!data) throw new Error('Missing message ' + id);
  return { id, ...data };
}

function append(message: Message, queued = false) {
  const id = 'Message:' + ++sequence;
  if (queued) {
    cache.write({ parent: id, selection, data: message, layer: optimistic });
    pending.value.push(id);
  } else {
    cache.write({ parent: id, selection, data: message });
    confirmed.value.push(id);
  }
}

append({ author: 'Mina', text: 'The new docs are live on staging.', time: 'Yesterday, 09:40' });
append({ author: 'You', text: 'The offline checks passed ✓', time: 'Yesterday, 09:41' });
append({ author: 'Leo', text: 'Nice! Can we ship after lunch?', time: 'Yesterday, 09:42' });

function send(text: string) {
  if (!text.trim()) return;
  rollback.value = '';
  append({ author: 'You', text: text.trim(), time: new Date().toTimeString().slice(0, 5) }, true);
}

function settle(id: string) {
  if (head.value !== id) return;
  const message = read(id);
  pending.value.shift();
  const rest = pending.value.map(read);
  cache.clearLayer(optimistic);
  if (reject.value) {
    rollback.value = message.text;
    reject.value = false;
  } else {
    cache.write({ parent: id, selection, data: message });
    confirmed.value.push(id);
  }
  optimistic = cache.createLayer(true);
  for (const item of rest)
    cache.write({ parent: item.id, selection, data: item, layer: optimistic });
}

function isHistory(value: unknown): value is Message[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item: unknown) =>
        item !== null &&
        typeof item === 'object' &&
        'author' in item &&
        item.author === 'You' &&
        'text' in item &&
        typeof item.text === 'string' &&
        'time' in item &&
        typeof item.time === 'string',
    )
  );
}

function scrollToLatest() {
  if (thread.value) thread.value.scrollTop = thread.value.scrollHeight;
}

watch([online, reject], () => {
  if (!online.value || reject.value) rollback.value = '';
});

const seedCount = confirmed.value.length;
onMounted(() => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (
      stored &&
      typeof stored === 'object' &&
      'delivered' in stored &&
      isHistory(stored.delivered) &&
      'pending' in stored &&
      isHistory(stored.pending) &&
      'online' in stored &&
      typeof stored.online === 'boolean'
    ) {
      online.value = stored.online;
      reject.value = 'reject' in stored && stored.reject === true;
      for (const message of stored.delivered) append(message);
      for (const message of stored.pending) append(message, true);
    }
  } catch {
    durable.value = false;
  }
  watch(
    [pending, confirmed, online, reject],
    () => {
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            online: online.value,
            reject: reject.value,
            delivered: confirmed.value.slice(seedCount).map(read),
            pending: pending.value.map(read),
          }),
        );
        durable.value = true;
      } catch {
        durable.value = false;
      }
    },
    { deep: true },
  );
  watch(
    head,
    (id, _, onCleanup) => {
      if (!id) return;
      const timer = window.setTimeout(() => settle(id), 1050);
      onCleanup(() => window.clearTimeout(timer));
    },
    { immediate: true },
  );
});
watch(messages, scrollToLatest, { flush: 'post' });
</script>

<template>
  <div class="studio instrument" :class="{ offline: !online }">
    <div class="controls">
      <div class="switches" role="group" aria-label="Connection">
        <button type="button" :aria-pressed="online" @click="online = true">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M2 8Q12 -1 22 8M5 12Q12 5 19 12M9 16Q12 13 15 16M12 20v-1" />
          </svg>
          Online
        </button>
        <button type="button" :aria-pressed="!online" @click="online = false">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m3 8 2-1 7 2 6-6q4-3 3 1l-6 8 2 7-2 2-4-6-4 3v3l-2 1-1-4-3-2 1-2 3 1 3-4Z" />
          </svg>
          Offline
        </button>
      </div>
      <button
        type="button"
        class="reject"
        role="switch"
        :aria-checked="reject"
        @click="reject = !reject"
      >
        <i /> Simulate server reject
      </button>
      <small>Simulation</small>
    </div>
    <div class="messenger">
      <div class="channels">
        <h3>Conversations</h3>
        <div class="channel selected">
          <div class="channel-icon"><img src="/mark.svg" alt="" width="31" height="31" /></div>
          <div>
            <b>#flamme-launch</b>
            <span>{{ latest?.author }}: {{ latest?.text }}</span>
          </div>
          <strong v-if="pending.length" class="badge" :aria-label="pending.length + ' pending'">{{
            pending.length
          }}</strong>
        </div>
        <div class="channel">
          <div class="channel-icon">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m12 2 10 6-10 6-10-6Zm-10 10 10 6 10-6M2 16l10 6 10-6" />
            </svg>
          </div>
          <div><b>#design</b><span>Mina: New icons are in.</span></div>
        </div>
        <div class="channel">
          <div class="channel-icon">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m6 7-5 5 5 5m12-10 5 5-5 5m-4-14-4 18" />
            </svg>
          </div>
          <div><b>#engineering</b><span>Leo: Merged the last fix.</span></div>
        </div>
        <div class="outbox">
          <div>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 12v8h18v-8M12 15V3m-5 5 5-5 5 5" />
            </svg>
            <b>{{ durable ? 'Durable outbox' : 'In-memory outbox' }}</b>
            <strong>{{ pending.length }}</strong>
          </div>
          <span v-if="!pending.length">All messages delivered</span>
          <span v-else-if="head">Sending in order…</span>
          <span v-else>{{ durable ? 'Saved on this device' : 'Reconnect before reloading' }}</span>
          <div class="drain"><i v-if="head" :key="head" /></div>
        </div>
      </div>
      <div class="room">
        <div class="room-title">
          <h3>#flamme-launch</h3>
          <div class="avatars" aria-label="Mina, Leo and you">
            <i class="Mina">M</i><i class="Leo">L</i><i class="You">Y</i>
          </div>
        </div>
        <div class="notice" :class="{ denied: rollback }" role="status">
          <i class="beacon" :class="{ pulse: head }" />
          <span v-if="rollback">Rejected · rolled back “{{ rollback }}”</span>
          <span v-else-if="!online"
            >Offline ·
            {{
              durable
                ? 'Messages will send when you reconnect.'
                : 'Storage unavailable. Stay on this page.'
            }}</span
          >
          <span v-else-if="reject">The server will reject the next message.</span>
          <span v-else-if="head">Sending messages · {{ pending.length }} pending</span>
          <span v-else>Online · All messages synced</span>
        </div>
        <div class="thread" ref="thread" role="log" aria-label="Launch messages" tabindex="0">
          <div
            v-for="message in messages"
            :key="message.id"
            class="message"
            :class="{ mine: message.author === 'You', queued: pending.includes(message.id) }"
          >
            <i class="avatar" :class="message.author">{{ message.author.charAt(0) }}</i>
            <div>
              <div class="byline"><b>{{ message.author }}</b> <time>{{ message.time }}</time></div>
              <div class="bubble">{{ message.text }}</div>
              <small v-if="message.author === 'You'">
                <template v-if="head === message.id">Sending…</template>
                <template v-else-if="pending.includes(message.id)"
                  >{{ online ? 'Queued' : 'Queued offline' }} ·
                  {{ durable ? 'saved on device' : 'in memory only' }}</template
                >
                <template v-else>Delivered ✓</template>
              </small>
            </div>
          </div>
        </div>
        <div class="composer">
          <div class="suggestions" role="group" aria-label="Send a quick reply">
            <button type="button" v-for="sample in samples" :key="sample" @click="send(sample)">
              {{ sample }}
            </button>
          </div>
          <form
            @submit.prevent="
              send(draft);
              draft = '';
            "
          >
            <input
              v-model="draft"
              aria-label="Message #flamme-launch"
              maxlength="240"
              placeholder="Message #flamme-launch"
            />
            <button type="submit" class="action primary" :disabled="!draft.trim()">
              Send
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 10 21 3l-6 18-4-8-8-3Zm8 3L21 3" />
              </svg>
            </button>
          </form>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.studio {
  --signal: var(--ok);
}
.offline {
  --signal: var(--warning);
}
.controls,
button,
.channel,
.room-title,
.avatars,
.notice,
.byline,
.outbox div,
.suggestions,
form {
  display: flex;
  align-items: center;
  gap: 0.65rem;
}
.controls {
  margin-bottom: 1.25rem;
  gap: 1.7rem;
}
.controls small {
  margin-left: auto;
  font: 0.75rem var(--mono);
  color: var(--text-faint);
}
button {
  background: transparent;
  border: none;
}
svg {
  width: 1.15rem;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  flex: none;
}
.switches button {
  padding: 0.57rem 1.05rem;
  font-size: 0.94rem;
  gap: 0.6rem;
}
.controls .switches button[aria-pressed='true'] {
  color: var(--signal);
  background: color-mix(in srgb, var(--signal) 12%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--signal) 40%, transparent);
}
.reject {
  color: var(--text-soft);
  font-size: 0.87rem;
  padding: 0.6rem 0;
  font-weight: 650;
}
.reject i {
  display: block;
  width: 2.3rem;
  height: 1.3rem;
  border-radius: 2rem;
  background: var(--bg-sunken);
  border: 1px solid var(--border-strong);
  padding: 0.17rem;
}
.reject i::after {
  content: '';
  display: block;
  border-radius: 50%;
  background: currentColor;
  height: 100%;
  aspect-ratio: 1;
  transition: translate 0.2s;
}
.reject[aria-checked='true'],
.denied {
  color: var(--danger);
  --signal: var(--danger);
}
.reject[aria-checked='true'] i {
  border-color: currentColor;
  background: var(--danger-soft);
}
.reject[aria-checked='true'] i::after {
  translate: 1rem;
}
.messenger {
  display: grid;
  grid-template-columns: clamp(18rem, 29%, 23rem) minmax(0, 1fr);
  background: var(--code-bg);
  border: 1px solid var(--border-strong);
  border-radius: 13px;
  overflow: hidden;
  box-shadow: var(--shadow);
}
.channels {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: linear-gradient(140deg, var(--wash), transparent 40%), var(--bg-raised);
  border-right: 1px solid var(--border);
  padding: 0 1rem 1rem;
}
h3 {
  margin: 0;
  font-size: 1.06rem;
  letter-spacing: -0.022em;
}
.channels h3,
.room-title {
  height: 4.1rem;
  align-content: center;
}
.channels h3 {
  padding-left: 0.7rem;
}
.channel {
  padding: 1rem 0.85rem;
  border-radius: 10px;
  gap: 0.8rem;
  line-height: 1.5;
  font-size: 0.91rem;
  color: var(--text-soft);
}
.selected {
  color: var(--text-strong);
  background: var(--facet);
  box-shadow: inset 0 0 0 1px var(--border-strong);
}
.channel-icon {
  width: 2.45rem;
  height: 2.45rem;
  display: grid;
  place-items: center;
  flex: none;
  color: var(--violet);
  border: 1px solid var(--border);
  background: color-mix(in srgb, currentColor 8%, var(--code-bg));
  border-radius: 0.8rem;
}
.selected .channel-icon {
  color: var(--accent);
}
.channel:nth-child(4) .channel-icon {
  color: var(--sky);
}
.channel div + div {
  min-width: 0;
}
.channel b,
.channel span,
.outbox span {
  display: block;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.channel span,
.outbox span {
  font-size: 0.8rem;
  color: var(--text-soft);
}
.badge {
  margin-left: auto;
  border-radius: 1rem;
  padding: 0.09rem 0.48rem;
  background: var(--accent);
  color: var(--accent-on);
  font-size: 0.75rem;
}
.outbox {
  margin-top: auto;
  padding: 1.05rem 1rem;
  border: 1px solid var(--border);
  background: var(--code-bg);
  border-radius: 10px;
  position: relative;
  overflow: hidden;
}
.outbox div {
  font-size: 0.9rem;
}
.outbox svg,
.outbox strong {
  color: var(--signal);
}
.outbox strong {
  margin-left: auto;
  font: 700 1.15rem var(--mono);
}
.outbox span {
  margin-top: 0.3rem;
}
.drain {
  position: absolute;
  bottom: 0;
  left: 0;
  width: 100%;
}
.drain i {
  background: var(--signal);
  width: 100%;
  height: 3px;
  transform-origin: left;
  animation: send 1.05s linear;
}
@keyframes send {
  from {
    transform: scaleX(0);
  }
}
.room-title {
  padding: 0 1.65rem;
  justify-content: space-between;
  background: var(--bg-raised);
}
.avatars {
  gap: 0;
}
.avatar,
.avatars i {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 2.15rem;
  height: 2.15rem;
  font: 800 0.84rem var(--sans);
  color: #131120;
  background: linear-gradient(145deg, #fff7da, #f2ab52 85%);
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px #fff5;
}
.avatars i {
  width: 1.8rem;
  height: 1.8rem;
  font-size: 0.68rem;
  border: 2px solid var(--bg-raised);
  margin-left: -0.45rem;
}
.avatars .Mina,
.Mina {
  background: linear-gradient(130deg, #f6dcff, #b295fc);
}
.avatars .Leo,
.Leo {
  background: linear-gradient(130deg, #c2fff3, #56b1e8);
}
.notice {
  padding: 0 1.65rem;
  height: 2.45rem;
  border-block: 1px solid color-mix(in srgb, var(--signal) 20%, transparent);
  color: var(--signal);
  background: color-mix(in srgb, var(--signal) 8%, var(--code-bg));
  font-weight: 650;
  font-size: 0.8rem;
  line-height: 1.35;
}
.notice span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.beacon {
  width: 0.42rem;
  height: 0.42rem;
  flex: none;
}
.thread {
  padding: 1.2rem 1.65rem;
  height: 21.5rem;
  overflow: auto;
  scrollbar-width: thin;
  background: radial-gradient(ellipse at 95% 80%, var(--wash), transparent 60%);
}
.message {
  display: flex;
  gap: 0.7rem;
  align-items: flex-start;
  animation: pop 0.24s ease-out;
}
@keyframes pop {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
}
.message + .message {
  margin-top: 0.9rem;
}
.mine {
  flex-direction: row-reverse;
  text-align: right;
}
.message > div {
  min-width: 0;
  max-width: 82%;
}
.byline {
  line-height: 1.4;
  font-size: 0.84rem;
}
.mine .byline {
  justify-content: flex-end;
}
time,
.message small {
  font-size: 0.72rem;
  color: var(--text-faint);
}
.bubble {
  margin: 0.3rem 0 0.12rem;
  text-align: left;
  border: 1px solid var(--border);
  background: var(--bg-sunken);
  padding: 0.6rem 0.95rem;
  font-size: 0.93rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
  border-radius: 3px 15px 15px;
}
.mine .bubble {
  background: color-mix(in srgb, var(--accent) 15%, var(--bg-raised));
  border-color: color-mix(in srgb, var(--accent) 30%, transparent);
  color: var(--text-strong);
  border-radius: 15px 3px 15px 15px;
}
.message small {
  display: block;
  color: var(--ok);
}
.queued small {
  color: var(--warning);
}
.queued .bubble {
  border-style: dashed;
  border-color: var(--warning);
}
.composer {
  padding: 0.95rem 1.5rem 1.2rem;
  border-top: 1px solid var(--border);
}
.suggestions {
  margin-bottom: 0.85rem;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.suggestions button {
  border: 1px solid var(--border-strong);
  background: var(--bg-raised);
  color: var(--text-soft);
  font-size: 0.81rem;
  font-weight: 600;
  padding: 0.35rem 0.8rem;
  border-radius: 2rem;
}
.suggestions button:hover {
  color: var(--accent);
  border-color: var(--accent);
}
input {
  width: 0;
  min-width: 0;
  flex: 1;
  padding: 0.75rem 1rem;
  border: 1px solid var(--border-strong);
  background: var(--bg);
  border-radius: 9px;
  font-size: 0.9rem;
}
.action {
  font-size: 0.88rem;
  padding: 0.8rem 1.15rem;
}
.action:disabled {
  opacity: 0.68;
  cursor: default;
}
@media (max-width: 60rem) {
  .messenger {
    grid-template-columns: minmax(0, 1fr);
  }
  .channels {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    padding: 0.7rem;
    gap: 0.6rem;
    border: 0;
  }
  .channels h3,
  .channel:not(.selected),
  .outbox span {
    display: none;
  }
  .channel {
    padding: 0.6rem;
    gap: 0.5rem;
  }
  .channel-icon {
    width: 1.85rem;
    height: 1.85rem;
    border-radius: 0.5rem;
  }
  .channel-icon img {
    width: 1.6rem;
    height: 1.6rem;
  }
  .outbox {
    margin: 0;
    padding: 0.8rem;
    align-content: center;
  }
  .room-title {
    display: none;
  }
}
@media (max-width: 42rem) {
  .studio {
    padding: 0;
    overflow: hidden;
  }
  .messenger {
    border: 0;
    border-radius: 0;
  }
  .controls {
    padding: 0.9rem 0.8rem;
    margin: 0;
    gap: 0.5rem;
    flex-wrap: wrap;
    background: var(--code-bg);
  }
  .controls small {
    order: 1;
    font-size: 0.68rem;
  }
  .controls .switches {
    order: 0;
  }
  .reject {
    order: 2;
    width: 100%;
    padding: 0.35rem 0;
    font-size: 0.79rem;
  }
  .switches button {
    font-size: 0.83rem;
    padding: 0.52rem 0.65rem;
  }
  .channel {
    font-size: 0.8rem;
  }
  .channel span {
    font-size: 0.73rem;
  }
  .outbox {
    padding: 0.45rem 0.6rem;
  }
  .outbox div {
    flex-direction: column;
    gap: 0.15rem;
  }
  .outbox b {
    font-size: 0.66rem;
  }
  .outbox strong {
    margin: auto;
    font-size: 1rem;
  }
  .outbox svg {
    display: none;
  }
  .notice {
    padding: 0 0.85rem;
    height: 2.75rem;
    font-size: 0.74rem;
  }
  .notice span {
    white-space: normal;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .thread {
    padding: 1rem 0.85rem;
    height: 20rem;
  }
  .bubble {
    font-size: 0.83rem;
    padding: 0.5rem 0.7rem;
  }
  .avatar {
    width: 1.8rem;
    height: 1.8rem;
    font-size: 0.75rem;
  }
  .message {
    gap: 0.45rem;
  }
  .message small {
    font-size: 0.66rem;
  }
  .composer {
    padding: 0.8rem;
  }
  .suggestions {
    gap: 0.25rem;
  }
  .suggestions button {
    padding: 0.42rem 0.45rem;
    font-size: 0.68rem;
  }
  .action {
    gap: 0.3rem;
    padding: 0.75rem 0.8rem;
  }
  input {
    font-size: 0.84rem;
    padding: 0.65rem 0.7rem;
  }
}
</style>
