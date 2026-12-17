<script setup lang="ts">
/**
 * A page's article: the outline and the body the markdown pipeline rendered.
 *
 * The body is `v-html`, and that is a decision, not a shortcut. The pipeline renders the markdown to
 * HTML **at build time**, highlighting included, so the browser never loads a markdown parser and
 * never assembles a highlighter. Vue does not compile `v-html` content as a template, so a code
 * sample that prints `{{ mustache }}` or `<script setup>` stays the text the reader wants.
 *
 * The fragment makes the page's own fields the only ones this component can read: the home page and
 * the `[slug]` page both hand it their `page` object, and both spread `...ArticleBody`.
 */
import { isPending, useFragment } from '@flamme-graphql/vue';
import { computed, ref } from 'vue';
import { graphql } from '$flamme';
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

const expanded = ref(false);
const article = computed(() => {
  const value = data.value;
  if (value === null) return null;
  const title = value.title;
  const html = value.html;
  if (isPending(title) || isPending(html)) return null;
  const headings = value.headings;
  return {
    title,
    html,
    outline: headings.filter((heading) => heading.depth === 2 || heading.depth === 3),
  };
});
</script>

<template>
  <article class="article">
    <template v-if="article">
      <nav
        v-if="props.outline && article.outline.length > 2"
        class="outline"
        aria-label="On this page"
      >
        <p class="outline-title">On this page</p>
        <button
          type="button"
          class="outline-toggle"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        >
          On this page {{ expanded ? '−' : '+' }}
        </button>
        <ul>
          <li
            v-for="heading in article.outline"
            :key="heading.id"
            :class="{ nested: heading.depth === 3 }"
          >
            <a :href="`#${heading.id}`" @click="expanded = false">{{ heading.text }}</a>
          </li>
        </ul>
      </nav>
      <div class="body" data-testid="page-body" v-html="article.html" />
    </template>
    <p v-else class="loading" data-testid="page-loading">Loading…</p>
  </article>
</template>

<style scoped>
.article {
  min-width: 0;
}
.outline {
  float: right;
  width: 12rem;
  margin: 0 0 1rem 1.5rem;
  padding: 0.6rem 0.8rem;
  border-left: 2px solid var(--border);
  font-size: 0.82rem;
}
.outline-title {
  margin: 0 0 0.4rem;
  font-size: 0.7rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-faint);
}
.outline ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
.outline li.nested {
  padding-left: 0.7rem;
}
.outline a {
  color: var(--text-soft);
  text-decoration: none;
}
.outline a:hover {
  color: var(--text-strong);
}
.loading {
  color: var(--text-faint);
}
@media (max-width: 70rem) {
  .outline {
    float: none;
    width: auto;
    margin: 0 0 1.5rem;
  }
}
.outline-toggle {
  display: none;
}
.benchmark-article {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 12rem;
  gap: 1.5rem;
  align-items: start;
}
.benchmark-article .outline {
  position: sticky;
  top: calc(var(--topbar-height) + 2rem);
  max-height: calc(100dvh - var(--topbar-height) - 3rem);
  overflow-y: auto;
  margin: 0;
  grid-column: 2;
  grid-row: 1;
}
.benchmark-article .body {
  grid-column: 1;
  grid-row: 1;
  min-width: 0;
}
@media (max-width: 70rem) {
  .benchmark-article {
    display: block;
  }
  .benchmark-article .outline {
    position: static;
    max-height: none;
    margin-bottom: 1rem;
  }
  .benchmark-article .outline-title,
  .benchmark-article .outline-toggle[aria-expanded='false'] + ul {
    display: none;
  }
  .benchmark-article .outline-toggle {
    display: block;
    background: none;
    border: none;
    color: var(--text);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
}
</style>
