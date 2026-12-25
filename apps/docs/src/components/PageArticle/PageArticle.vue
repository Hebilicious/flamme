<script setup vapor lang="ts">
/**
 * A page's article: the outline and the body the markdown pipeline rendered.
 *
 * The body is `v-html`, and that is a decision, not a shortcut. The pipeline renders the markdown to
 * HTML **at build time**, highlighting included, so the browser never loads a markdown parser and
 * never assembles a highlighter. Vue does not compile `v-html` content as a template, so a code
 * sample that prints `{{ mustache }}` or `<script setup>` stays the text the reader wants.
 *
 * The page route passes the masked object from its ArticleBody spread.
 */
import { isPending, useFragment } from '@flamme-graphql/vue';
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useSlots,
  watch,
} from 'vue';
import ArticleBody, { type ArticleBody$key } from './ArticleBody.gql';
import { applyPm, currentPm } from '../../pm-switch.js';
import { applyStyle, currentStyle } from '../../style-switch.js';
import {
  buildTocRailGeometry,
  EMPTY_TOC_RAIL,
  type TocItemBox,
  type TocRailGeometry,
} from '../../toc-rail.js';

const props = withDefaults(
  defineProps<{
    readonly page: ArticleBody$key;
    /** `false` drops the outline, for a page that already orients the reader above the prose. */
    readonly outline?: boolean;
  }>(),
  { outline: true },
);

const { data } = useFragment(() => props.page, ArticleBody);

const slots = useSlots();
const expanded = ref(false);
const article = computed(() => {
  const value = data.value;
  if (value === null) return null;
  const title = value.title;
  const html = value.html;
  if (isPending(title) || isPending(html)) return null;
  const headings = value.headings;
  const titleEnd = slots['afterTitle'] ? html.indexOf('</h1>') : -1;
  const start = titleEnd === -1 ? 0 : titleEnd + '</h1>'.length;
  return {
    titleHtml: html.slice(0, start),
    html: html.slice(start),
    outline: headings.filter((heading) => heading.depth === 2 || heading.depth === 3),
  };
});
const current = ref('');
const body = ref<HTMLElement>();
const outlineList = ref<HTMLUListElement>();
const rail = shallowRef<TocRailGeometry>(EMPTY_TOC_RAIL);

const activeClipStyle = computed(() => {
  const height = rail.value.height;
  const span = current.value ? rail.value.spans[current.value] : undefined;
  if (height <= 0 || span === undefined) {
    return { opacity: '0', clipPath: `inset(0px 0px ${height}px 0px)` };
  }
  const top = Math.max(0, span.top);
  const bottom = Math.max(0, height - span.bottom);
  return {
    opacity: '1',
    clipPath: `inset(${top}px 0px ${bottom}px 0px)`,
  };
});

function measureRail(): void {
  const list = outlineList.value;
  if (!list) {
    rail.value = EMPTY_TOC_RAIL;
    return;
  }
  const listRect = list.getBoundingClientRect();
  if (listRect.height <= 0) {
    rail.value = EMPTY_TOC_RAIL;
    return;
  }
  const links = list.querySelectorAll<HTMLAnchorElement>('.outline-link[data-heading-id]');
  const boxes: TocItemBox[] = [];
  for (const link of links) {
    const id = link.dataset['headingId'];
    if (id === undefined) continue;
    const rect = link.getBoundingClientRect();
    boxes.push({
      id,
      depth: link.closest('li')?.classList.contains('nested') ? 3 : 2,
      top: rect.top - listRect.top,
      bottom: rect.bottom - listRect.top,
    });
  }
  rail.value = buildTocRailGeometry(boxes, listRect.height);
}

function track() {
  const headings = body.value?.querySelectorAll('h2[id],h3[id]');
  if (!headings) return;
  let active = '';
  for (const heading of headings) {
    if (heading.getBoundingClientRect().top > 112) break;
    active = heading.id;
  }
  current.value = active;
}

watch(outlineList, (list, _prev, onCleanup) => {
  if (!list) {
    rail.value = EMPTY_TOC_RAIL;
    return;
  }
  measureRail();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => measureRail());
  observer.observe(list);
  onCleanup(() => observer.disconnect());
});

watch(
  () => article.value?.outline,
  () => {
    void nextTick(() => {
      if (body.value?.querySelector('.style-switch')) applyStyle(currentStyle());
      if (body.value?.querySelector('.pm-switch')) applyPm(currentPm());
      if (!props.outline) return;
      track();
      measureRail();
    });
  },
  { flush: 'post' },
);

watch(expanded, (isOpen) => {
  if (isOpen) {
    void nextTick(() => measureRail());
  }
});

onMounted(() => {
  if (body.value?.querySelector('.style-switch')) applyStyle(currentStyle());
  if (body.value?.querySelector('.pm-switch')) applyPm(currentPm());
  if (!props.outline) return;
  track();
  measureRail();
  window.addEventListener('scroll', track, { passive: true });
});
onBeforeUnmount(() => window.removeEventListener('scroll', track));
</script>

<template>
  <article class="article" :class="{ columns: outline }">
    <template v-if="article">
      <nav
        v-if="props.outline && article.outline.length > 0"
        class="outline"
        aria-label="On this page"
      >
        <p class="outline-title eyebrow">On this page</p>
        <button
          type="button"
          class="outline-toggle"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        >
          On this page <span aria-hidden="true">{{ expanded ? '−' : '+' }}</span>
        </button>
        <div class="outline-list">
          <svg
            v-if="rail.path"
            class="outline-rail outline-rail-base"
            aria-hidden="true"
            :width="rail.width"
            :height="rail.height"
            :viewBox="`0 0 ${rail.width} ${rail.height}`"
          >
            <path class="outline-rail-track" :d="rail.path" />
          </svg>
          <svg
            v-if="rail.path"
            class="outline-rail outline-rail-glow"
            aria-hidden="true"
            :width="rail.width"
            :height="rail.height"
            :viewBox="`0 0 ${rail.width} ${rail.height}`"
            :style="activeClipStyle"
          >
            <path class="outline-rail-active" :d="rail.path" />
          </svg>
          <ul ref="outlineList">
            <li
              v-for="heading in article.outline"
              :key="heading.id"
              :class="{ nested: heading.depth === 3 }"
            >
              <a
                class="outline-link"
                :data-heading-id="heading.id"
                :aria-current="current === heading.id ? 'location' : undefined"
                :href="`#${heading.id}`"
                @click="expanded = false"
                >{{ heading.text }}</a
              >
            </li>
          </ul>
        </div>
      </nav>
      <div class="prose">
        <slot />
        <div v-if="article.titleHtml" class="body" v-html="article.titleHtml" />
        <slot name="afterTitle" />
        <div ref="body" class="body" data-testid="page-body" v-html="article.html" />
      </div>
    </template>
    <p v-else class="loading" data-testid="page-loading">Loading…</p>
  </article>
</template>

<style scoped>
.article,
.prose {
  min-width: 0;
}
.columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--outline-width);
  gap: var(--gutter);
  align-items: start;
}
.outline {
  position: sticky;
  top: calc(var(--topbar-height) + 2rem);
  grid-column: 2;
  grid-row: 1;
  max-height: calc(100dvh - var(--topbar-height) - 4rem);
  overflow-y: auto;
  scrollbar-width: thin;
  overflow-wrap: anywhere;
}
.outline-title {
  margin: 0 0 1rem;
  font-size: 0.68rem;
}
.outline-list {
  position: relative;
}
.outline-rail {
  position: absolute;
  left: 0;
  top: 0;
  pointer-events: none;
}
.outline-rail-base {
  mask-image: linear-gradient(180deg, transparent, #000 8%, #000 92%, transparent);
}
.outline-rail-track {
  fill: none;
  stroke: var(--border-strong);
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.outline-rail-glow {
  transition:
    clip-path 180ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 180ms ease;
}
.outline-rail-active {
  fill: none;
  stroke: var(--accent-strong);
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  filter: drop-shadow(0 0 6px color-mix(in srgb, var(--accent-bright) 58%, transparent));
}
.outline ul {
  position: relative;
  list-style: none;
  padding: 0.25rem 0;
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.45;
}
.outline-link {
  position: relative;
  display: block;
  border-radius: 0 8px 8px 0;
  text-decoration: none;
  color: var(--text-soft);
  padding: 0.4rem 0.55rem 0.4rem 1.05rem;
  transition:
    color 150ms ease,
    background-color 150ms ease;
}
.outline .nested .outline-link {
  margin-left: 0.75rem;
  padding-left: 1.05rem;
  font-size: 0.78rem;
  color: var(--text-faint);
}
.outline-link:hover {
  color: var(--text-strong);
  background: linear-gradient(90deg, var(--wash), transparent 85%);
}
.outline-link[aria-current] {
  color: var(--accent-strong);
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--accent) 13%, transparent),
    transparent 90%
  );
  font-weight: 600;
}
.outline-toggle {
  display: none;
}
@media (max-width: 74rem) {
  .columns:not(.benchmark-article) {
    display: block;
  }
  .columns:not(.benchmark-article) .outline {
    position: static;
    max-height: none;
    margin-bottom: 1.5rem;
    border-bottom: 1px solid var(--border);
  }
  .columns:not(.benchmark-article) .outline-title,
  .columns:not(.benchmark-article) .outline-toggle[aria-expanded='false'] + .outline-list {
    display: none;
  }
  .columns:not(.benchmark-article) .outline-toggle {
    display: flex;
    justify-content: space-between;
    width: 100%;
    border: none;
    background: none;
    padding: 0.65rem 0;
    text-align: left;
    color: var(--metal);
    font-size: 0.88rem;
    font-weight: 650;
  }
  .columns:not(.benchmark-article) .outline ul {
    padding-bottom: 1rem;
  }
}
@media (max-width: 62rem) {
  .columns.benchmark-article {
    display: block;
  }
  .columns.benchmark-article .outline {
    position: static;
    max-height: none;
    margin-bottom: 1.5rem;
    border-bottom: 1px solid var(--border);
  }
  .columns.benchmark-article .outline-title,
  .columns.benchmark-article .outline-toggle[aria-expanded='false'] + .outline-list {
    display: none;
  }
  .columns.benchmark-article .outline-toggle {
    display: flex;
    justify-content: space-between;
    width: 100%;
    border: none;
    background: none;
    padding: 0.65rem 0;
    text-align: left;
    color: var(--metal);
    font-size: 0.88rem;
    font-weight: 650;
  }
  .columns.benchmark-article .outline ul {
    padding-bottom: 1rem;
  }
}
</style>
