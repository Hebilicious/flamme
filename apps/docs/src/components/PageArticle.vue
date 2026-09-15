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
import { isPending, useFragment } from '@flamme/vue';
import { computed } from 'vue';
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
      <nav v-if="props.outline && article.outline.length > 2" class="outline" aria-label="On this page">
        <p class="outline-title">On this page</p>
        <ul>
          <li
            v-for="heading in article.outline"
            :key="heading.id"
            :class="{ nested: heading.depth === 3 }"
          >
            <a :href="`#${heading.id}`">{{ heading.text }}</a>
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
</style>
