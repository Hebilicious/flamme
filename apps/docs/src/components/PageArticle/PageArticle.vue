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
import { computed, ref, onMounted, onBeforeUnmount, useSlots } from 'vue';
import ArticleBody, { type ArticleBody$key } from './ArticleBody.gql';
import { applyPm, currentPm } from '../../pm-switch.js';
import { applyStyle, currentStyle } from '../../style-switch.js';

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
onMounted(() => {
  if (body.value?.querySelector('.style-switch')) applyStyle(currentStyle());
  if (body.value?.querySelector('.pm-switch')) applyPm(currentPm());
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
              class="outline-link"
              :aria-current="current === heading.id ? 'location' : undefined"
              :href="`#${heading.id}`"
              @click="expanded = false"
              >{{ heading.text }}</a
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
  position: relative;
  list-style: none;
  padding: 0.25rem 0;
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.45;
}
.outline ul::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 1px;
  background: linear-gradient(
    180deg,
    transparent,
    var(--border-strong) 10%,
    var(--border-strong) 90%,
    transparent
  );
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
.outline-link::before {
  content: '';
  position: absolute;
  left: -1px;
  top: 0.26rem;
  bottom: 0.26rem;
  width: 2.5px;
  border-radius: 999px;
  background: linear-gradient(180deg, var(--accent-strong), var(--accent-bright), var(--sky));
  box-shadow: 0 0 12px color-mix(in srgb, var(--accent-bright) 55%, transparent);
  opacity: 0;
  transform: scaleY(0.4);
  transition:
    opacity 180ms ease,
    transform 180ms ease;
}
.outline .nested .outline-link {
  padding-left: 1.85rem;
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
.outline-link[aria-current]::before {
  opacity: 1;
  transform: scaleY(1);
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
  .columns:not(.benchmark-article) .outline-toggle[aria-expanded='false'] + ul {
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
  .columns.benchmark-article .outline-toggle[aria-expanded='false'] + ul {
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
