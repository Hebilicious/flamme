<script setup vapor lang="ts">
import { Cache } from '@flamme-graphql/runtime';
import { computed, onMounted, ref, watch } from 'vue';

const channels = [
  { id: 'flamme-launch', replies: ['Ready to ship!', 'I’ll check mobile.', 'Looks great!'] },
  { id: 'design', replies: ['Love the glow!', 'Try more contrast.', 'On it!'] },
  { id: 'engineering', replies: ['Tests passed!', 'I’ll review it.', 'Ship it!'] },
] as const;
type Channel = (typeof channels)[number]['id'];

interface Message {
  channel: Channel;
  author: string;
  text: string;
  time: string;
}

const storageKey = 'flamme.docs.chat.v1';
const cache = new Cache({});
const selection = {
  fields: {
    channel: { type: 'String', modifiers: 'String!', keyRaw: 'channel', visible: true },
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
const active = ref<Channel>('flamme-launch');
const delay = ref(300);
const rejected = ref<Partial<Record<Channel, string>>>({});
const rollback = computed(() => rejected.value[active.value]);
const durable = ref(true);
const drafts = ref({ 'flamme-launch': '', design: '', engineering: '' });
const threadView = ref<HTMLElement>();
const head = computed(() => (online.value ? pending.value[0] : undefined));
const rooms = computed(() => {
  const messages = [...confirmed.value, ...pending.value].map(read);
  const queued = new Set(pending.value);
  return channels.map(({ id, replies }) => {
    const thread = messages.filter((item) => item.channel === id);
    return {
      id,
      replies,
      thread,
      latest: thread.at(-1),
      pending: thread.filter((item) => queued.has(item.id)).length,
    };
  });
});
const room = computed(
  () => rooms.value.find((item) => item.id === active.value) ?? rooms.value[0]!,
);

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

append({
  channel: 'flamme-launch',
  author: 'Mina',
  text: 'The new docs are live on staging.',
  time: 'Yesterday, 09:40',
});
append({
  channel: 'flamme-launch',
  author: 'You',
  text: 'The offline checks passed ✓',
  time: 'Yesterday, 09:41',
});
append({
  channel: 'flamme-launch',
  author: 'Leo',
  text: 'Nice! Can we ship after lunch?',
  time: 'Yesterday, 09:42',
});
append({
  channel: 'design',
  author: 'Leo',
  text: 'How does the new header look on mobile?',
  time: 'Today, 10:12',
});
append({
  channel: 'design',
  author: 'You',
  text: 'It fits. Can we brighten the sun?',
  time: 'Today, 10:14',
});
append({
  channel: 'design',
  author: 'Mina',
  text: 'New icons are in. I added a halo, too.',
  time: 'Today, 10:18',
});
append({
  channel: 'engineering',
  author: 'Mina',
  text: 'Is the offline fix ready to test?',
  time: 'Today, 11:03',
});
append({
  channel: 'engineering',
  author: 'You',
  text: 'I’ll try a reload in airplane mode.',
  time: 'Today, 11:05',
});
append({
  channel: 'engineering',
  author: 'Leo',
  text: 'Merged the last fix. Staging is ready.',
  time: 'Today, 11:08',
});

function send(text: string) {
  if (!text.trim()) return;
  delete rejected.value[active.value];
  append(
    {
      channel: active.value,
      author: 'You',
      text: text.trim(),
      time: new Date().toTimeString().slice(0, 5),
    },
    true,
  );
}

function settle(id: string) {
  if (head.value !== id) return;
  const message = read(id);
  pending.value.shift();
  const rest = pending.value.map(read);
  cache.clearLayer(optimistic);
  if (reject.value) {
    rejected.value[message.channel] = message.text;
    reject.value = false;
  } else {
    cache.write({ parent: id, selection, data: message });
    confirmed.value.push(id);
  }
  optimistic = cache.createLayer(true);
  for (const item of rest)
    cache.write({ parent: item.id, selection, data: item, layer: optimistic });
}

function isChannel(value: unknown): value is Channel {
  return channels.some((channel) => channel.id === value);
}

function isHistory(value: unknown): value is (Omit<Message, 'channel'> & { channel?: Channel })[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item: unknown) =>
        item !== null &&
        typeof item === 'object' &&
        (!('channel' in item) || isChannel(item.channel)) &&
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
  if (threadView.value) threadView.value.scrollTop = threadView.value.scrollHeight;
}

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
      if ('active' in stored && isChannel(stored.active)) active.value = stored.active;
      if ('rejected' in stored && stored.rejected && typeof stored.rejected === 'object') {
        for (const { id } of channels) {
          const text: unknown = Reflect.get(stored.rejected, id);
          if (typeof text === 'string') rejected.value[id] = text;
        }
      }
      for (const message of stored.delivered) append({ channel: 'flamme-launch', ...message });
      for (const message of stored.pending) append({ channel: 'flamme-launch', ...message }, true);
    }
  } catch {
    durable.value = false;
  }
  watch(
    [pending, confirmed, online, reject, active, rejected],
    () => {
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            online: online.value,
            active: active.value,
            rejected: rejected.value,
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
    [head, delay],
    ([id, ms], _, onCleanup) => {
      if (!id) return;
      const timer = window.setTimeout(() => settle(id), ms);
      onCleanup(() => window.clearTimeout(timer));
    },
    { immediate: true },
  );
});
watch(room, scrollToLatest, { flush: 'post' });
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
      <label class="delay">
        Send delay
        <input
          v-model.number="delay"
          type="range"
          min="100"
          max="1500"
          step="50"
          aria-label="Send delay"
          :aria-valuetext="delay + ' ms'"
        />
        <output>{{ delay }} ms</output>
      </label>
      <small>Simulated network</small>
    </div>
    <div class="messenger">
      <div class="channels">
        <h3>Conversations</h3>
        <button
          v-for="item in rooms"
          :key="item.id"
          class="channel"
          type="button"
          :class="{ selected: item.id === active }"
          :aria-pressed="item.id === active"
          @click="active = item.id"
        >
          <div class="channel-icon">
            <img v-if="item.id === 'flamme-launch'" src="/mark.svg" alt="" width="31" height="31" />
            <svg v-else viewBox="0 0 24 24" aria-hidden="true">
              <path
                v-if="item.id === 'design'"
                d="m12 2 10 6-10 6-10-6Zm-10 10 10 6 10-6M2 16l10 6 10-6"
              />
              <path v-else d="m6 7-5 5 5 5m12-10 5 5-5 5m-4-14-4 18" />
            </svg>
          </div>
          <div>
            <b>#{{ item.id }}</b>
            <span>{{ item.latest?.author }}: {{ item.latest?.text }}</span>
          </div>
          <strong v-if="item.pending" class="badge" :aria-label="item.pending + ' pending'">{{
            item.pending
          }}</strong>
        </button>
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
          <div class="drain">
            <i v-if="head" :key="head + delay" :style="{ animationDuration: delay + 'ms' }" />
          </div>
        </div>
      </div>
      <div class="room">
        <div class="room-title">
          <h3>#{{ active }}</h3>
          <div class="avatars" aria-label="Mina, Leo and you">
            <i class="Mina" /><i class="Leo" /><i class="You" />
          </div>
        </div>
        <div class="notice" :class="{ denied: rollback && online && !reject }" role="status">
          <i class="beacon" :class="{ pulse: head }" />
          <span v-if="rollback && online && !reject">Rejected · rolled back “{{ rollback }}”</span>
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
        <div
          class="thread"
          ref="threadView"
          role="log"
          :aria-label="active + ' messages'"
          tabindex="0"
        >
          <div
            v-for="message in room.thread"
            :key="message.id"
            class="message"
            :class="{ mine: message.author === 'You', queued: pending.includes(message.id) }"
          >
            <i class="avatar" :class="message.author" aria-hidden="true" />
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
            <button
              type="button"
              v-for="sample in room.replies"
              :key="sample"
              @click="send(sample)"
            >
              {{ sample }}
            </button>
          </div>
          <form
            @submit.prevent="
              send(drafts[active]);
              drafts[active] = '';
            "
          >
            <input
              v-model="drafts[active]"
              :aria-label="'Message #' + active"
              maxlength="240"
              :placeholder="'Message #' + active"
            />
            <button type="submit" class="action primary" :disabled="!drafts[active].trim()">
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
  --signal: var(--accent);
}
.offline {
  --signal: var(--violet);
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
  gap: 1.5rem;
  flex-wrap: wrap;
}
.delay {
  display: flex;
  align-items: center;
  gap: 0.8rem;
  font-size: 0.87rem;
  font-weight: 650;
  color: var(--text-soft);
}
.delay input {
  width: clamp(7rem, 13vw, 13rem);
  cursor: pointer;
  appearance: none;
  height: 1.5rem;
  margin: 0;
  background: var(--prism) center / 100% 0.32rem no-repeat;
}
.delay input::-webkit-slider-thumb {
  appearance: none;
  height: 1.05rem;
  width: 1.05rem;
  background: radial-gradient(circle at 35% 25%, #fff5c2, #ff9a1f 55%, #c2410c);
  border-radius: 50%;
  border: 1px solid #ffca82;
  box-shadow:
    0 0 0 2px var(--code-bg),
    0 0 10px #ff991e77;
}
.delay input::-moz-range-thumb {
  background: var(--fire);
  border-color: var(--metal);
}
.delay output {
  width: 7ch;
  text-align: right;
  color: var(--accent);
  font: 0.82rem var(--mono);
}
.channel {
  min-width: 0;
  text-align: left;
}
.channel:not(.selected):hover {
  background: var(--wash);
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
  background:
    var(--prism) bottom / 100% 2px no-repeat,
    var(--lit);
  box-shadow: var(--glint);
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
  background: var(--alloy);
  box-shadow:
    0 1px 3px #0005,
    inset 0 1px #fff8;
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
  background: var(--danger);
  translate: 1rem;
}
.messenger {
  display: grid;
  grid-template-columns: clamp(18rem, 29%, 23rem) minmax(0, 1fr);
  background:
    linear-gradient(var(--code-bg) 0 0) padding-box,
    var(--edge) border-box;
  border: 1px solid transparent;
  border-radius: 13px;
  overflow: hidden;
  box-shadow: var(--shadow);
}
.channels {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--glass);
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
  color: var(--accent-strong);
  background: var(--lit);
  box-shadow:
    var(--glint),
    inset 0 0 0 1px var(--border-strong);
  position: relative;
}
.selected::before {
  position: absolute;
  content: '';
  inset: 16% auto 16% 0;
  width: 3px;
  background: linear-gradient(#ff841f, #ffe599 42%, #8eeefa 68%, #c693ff);
  border-radius: 2rem;
  box-shadow: 0 0 10px #ff9a1f55;
}
.channel-icon {
  width: 2.45rem;
  height: 2.45rem;
  display: grid;
  place-items: center;
  flex: none;
  color: var(--violet);
  border: 1px solid var(--border);
  background:
    radial-gradient(
      circle at top left,
      color-mix(in srgb, currentColor 18%, transparent),
      transparent 75%
    ),
    var(--code-bg);
  box-shadow: var(--glint);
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
  background: var(--fire);
  width: 100%;
  height: 3px;
  transform-origin: left;
  animation: send linear;
}
@keyframes send {
  from {
    transform: scaleX(0);
  }
}
.room-title {
  padding: 0 1.65rem;
  justify-content: space-between;
  background: var(--glass);
}
.avatars {
  gap: 0;
}
.avatar,
.avatars i {
  position: relative;
  flex: none;
  width: 2.35rem;
  height: 2.35rem;
  border-radius: 50%;
  background: url('./mina.svg') center / cover;
  box-shadow: 0 0 12px #ff770d2b;
}
.avatars i {
  width: 1.95rem;
  height: 1.95rem;
  border: 2px solid var(--bg-raised);
  margin-left: -0.45rem;
}
.avatars .Leo,
.Leo {
  background:
    radial-gradient(
      circle at 41% 35%,
      #fbffff,
      #94e1fd 13%,
      #8e73e9 29%,
      #291440 43%,
      transparent 44%
    ),
    radial-gradient(circle, #5c4682, #0c0918 64%, #ad99ff 69%, #83edff 74%);
  box-shadow: 0 0 14px #ad93f63a;
}
.Leo::after {
  content: '';
  position: absolute;
  inset: 38% 3%;
  transform: rotate(-30deg);
  border-radius: 50%;
  border: 1.5px solid #c0fbff;
  border-top-color: transparent;
  box-shadow: 0 2px #9776ff;
}
.avatars .You,
.You {
  background:
    radial-gradient(circle at 47% 54%, #120c0e 33%, #391506 36%, #ffd578 39%, transparent 42%),
    conic-gradient(from 45deg, #fff9dd, #f48b0e, #c93c04 36%, #78220b 62%, #ffb537 90%, #fff9dd);
  box-shadow:
    inset 0 0 0 1px #ffde99,
    inset 0 0 6px 3px #100914,
    0 0 15px #ff850331;
}
.You::after {
  content: '';
  position: absolute;
  inset: 16% 19% 54% 51%;
  background: white;
  clip-path: polygon(50% 0, 60% 39%, 100% 50%, 60% 60%, 50% 100%, 39% 60%, 0 50%, 39% 39%);
}
.notice {
  padding: 0 1.65rem;
  height: 2.45rem;
  border-block: 1px solid color-mix(in srgb, var(--signal) 20%, transparent);
  color: var(--signal);
  background: linear-gradient(
    105deg,
    color-mix(in srgb, var(--signal) 11%, transparent),
    transparent 70%
  );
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
  scrollbar-gutter: stable;
  background:
    radial-gradient(ellipse at 105% 50%, #ff811414, transparent 58%),
    radial-gradient(ellipse at 0% 95%, #9a74ff0d, transparent 50%),
    radial-gradient(color-mix(in srgb, var(--metal) 15%, transparent) 0.65px, transparent 0.95px) 0
      0 / 19px 19px;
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
.mine > div {
  width: 82%;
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
  background: var(--glass);
  box-shadow: var(--glint);
  padding: 0.6rem 0.95rem;
  font-size: 0.93rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
  border-radius: 3px 15px 15px;
}
.mine .bubble {
  width: fit-content;
  margin-left: auto;
  background: var(--lit), var(--bg-raised);
  border-color: var(--border-strong);
  color: var(--text-strong);
  border-radius: 15px 3px 15px 15px;
}
.message small {
  display: block;
  color: var(--accent);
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
  gap: 0.5rem;
  white-space: nowrap;
}
.suggestions button {
  border: 1px solid var(--border-strong);
  background: var(--glass);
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
form input {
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
    grid-template-columns: repeat(3, minmax(0, 1fr));
    padding: 0.7rem;
    gap: 0.4rem;
    border: 0;
  }
  .channels h3,
  .room-title {
    display: none;
  }
  .channel {
    padding: 0.55rem;
    gap: 0.45rem;
    font-size: 0.82rem;
    position: relative;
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
  .badge {
    position: absolute;
    right: 0;
    top: -0.4rem;
  }
  .outbox {
    grid-column: 1 / -1;
    margin: 0;
    display: flex;
    align-items: center;
    gap: 0.7rem;
    padding: 0.45rem 0.8rem;
  }
  .outbox span {
    margin: 0 0 0 auto;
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
    font-size: 0.65rem;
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
  .delay {
    order: 3;
    width: 100%;
    font-size: 0.79rem;
    gap: 0.6rem;
  }
  .delay input {
    flex: 1;
    min-width: 0;
  }
  .channels {
    padding: 0.65rem 0.55rem;
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 0.83fr) minmax(0, 1.17fr);
    gap: 0.25rem;
  }
  .channel {
    font-size: clamp(0.59rem, 2.97vw, 0.815rem);
    padding: 0.55rem 0.3rem;
    justify-content: center;
    text-align: center;
    border-radius: 6px;
  }
  .channel-icon,
  .outbox svg {
    display: none;
  }
  .channel span {
    font-size: 0.68rem;
  }
  .badge {
    font-size: 0.6rem;
    padding: 0 0.36rem;
  }
  .outbox {
    padding: 0.45rem 0.6rem;
    gap: 0.25rem;
  }
  .outbox div,
  .outbox span {
    font-size: 0.7rem;
  }
  .outbox strong {
    font-size: 0.8rem;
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
    white-space: normal;
  }
  .suggestions button {
    padding: 0.35rem;
    font-size: 0.68rem;
    line-height: 1.2;
    min-height: 2.6rem;
    justify-content: center;
    flex: 1;
    border-radius: 9px;
  }
  .action {
    gap: 0.3rem;
    padding: 0.75rem 0.8rem;
  }
  form input {
    font-size: 0.84rem;
    padding: 0.65rem 0.7rem;
  }
}
@media (max-width: 22rem) {
  .suggestions button {
    padding-inline: 0.22rem;
  }
}
</style>
