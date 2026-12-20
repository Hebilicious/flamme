<script setup lang="ts">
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
import { computed, nextTick, ref, onMounted, onBeforeUnmount, useSlots } from 'vue';
import { graphql } from '$flamme';
import { applyStyle, currentStyle } from '../style-switch.js';
import type { ArticleBody$key } from '$flamme';

const props = withDefaults(
  defineProps<{
    readonly page: ArticleBody$key;
    /** `false` drops the outline, for a page that already orients the reader above the prose. */
    readonly outline?: boolean;
  }>(),
  { outline: true },
);

const articleBody = graphql(`
  fragment ArticleBody on DocPage {
    slug
    title
    html
    headings {
      id
      text
      depth
    }
  }
`);

const { data } = useFragment(() => props.page, articleBody);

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
    outline: headings
      .filter((heading) => heading.depth === 2 || heading.depth === 3)
      .map((heading) => ({
        id: heading.id,
        depth: heading.depth,
        label:
          value.slug === 'errors'
            ? heading.text.replace(/\s*\([^)]*FLM[^)]*\)$/u, '').trim()
            : heading.text,
      })),
  };
});
const current = ref('');
const body = ref<HTMLElement>();
function track() {
  const headings = body.value?.querySelectorAll('h2[id],h3[id]');
  if (!headings) return;
  let active = '';
  for (const heading of headings) {
    if (heading.getClientRects().length === 0) continue;
    if (heading.getBoundingClientRect().top > 112) break;
    active = heading.id;
  }
  current.value = active;
}
function onOutlineClick(event: MouseEvent, id: string): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (!expanded.value) return;
  expanded.value = false;
  void nextTick(() => {
    document.getElementById(id)?.scrollIntoView({ block: 'start' });
  });
}
onMounted(() => {
  if (body.value?.querySelector('.style-switch')) applyStyle(currentStyle());
  if (!props.outline) return;
  track();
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
        <ul>
          <li
            v-for="heading in article.outline"
            :key="heading.id"
            :class="{ nested: heading.depth === 3 }"
          >
            <a
              class="facet"
              :aria-current="current === heading.id ? 'location' : undefined"
              :href="`#${heading.id}`"
              @click="onOutlineClick($event, heading.id)"
              >{{ heading.label }}</a
            >
          </li>
        </ul>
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
.outline ul {
  list-style: none;
  padding: 0;
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.45;
}
.outline a {
  display: block;
  border-radius: 0 6px 6px 0;
  text-decoration: none;
  color: var(--text-soft);
  padding: 0.38rem 0 0.38rem 1rem;
  border-left: 1px solid var(--border);
}
.outline .nested a {
  padding-left: 1.85rem;
  font-size: 0.78rem;
  color: var(--text-faint);
}
.outline a:hover,
.outline a[aria-current] {
  color: var(--accent);
  border-color: var(--accent-bright);
}
.outline-toggle {
  display: none;
}
@media (max-width: 74rem) {
  .columns {
    display: block;
  }
  .outline {
    position: static;
    max-height: none;
    margin-bottom: 1.5rem;
    border-bottom: 1px solid var(--border);
  }
  .outline-title,
  .outline-toggle[aria-expanded='false'] + ul {
    display: none;
  }
  .outline-toggle {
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
  .outline ul {
    padding-bottom: 1rem;
  }
}
</style>
