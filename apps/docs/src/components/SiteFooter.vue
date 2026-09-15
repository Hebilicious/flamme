<script setup lang="ts">
/**
 * The footer: the site's name, its description and the repository link, from its own fragment.
 *
 * The sync badge beside it is the local-first story on every page: it reads the store's status
 * (`useSyncStatus` from `@flamme/vue`), so a queued write or a lost connection is visible without the
 * reader opening a developer tool.
 */
import { isPending, useFragment } from '@flamme/vue';
import { computed } from 'vue';
import { graphql } from '$flamme';
import type { SiteFooter$key } from '$flamme';

import SyncBadge from './SyncBadge.vue';

const props = defineProps<{
  readonly site: SiteFooter$key;
}>();

const siteFooter = graphql(`
	fragment SiteFooter on Site {
		name
		description
		repo
	}
`);

const { data } = useFragment(() => props.site, siteFooter);

const footer = computed(() => {
  const value = data.value;
  if (value === null) return null;
  const name = value.name;
  const repo = value.repo;
  const description = value.description;
  if (isPending(name) || isPending(repo) || isPending(description)) return null;
  return { name, repo, description };
});
</script>

<template>
  <footer class="footer">
    <p class="footer-line">
      <span>{{ footer?.name }}</span>
      <span class="footer-soft">{{ footer?.description }}</span>
    </p>
    <p class="footer-line">
      <a :href="footer?.repo" rel="noreferrer">Repository</a>
      <SyncBadge />
    </p>
  </footer>
</template>

<style scoped>
.footer {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem 1.5rem;
  justify-content: space-between;
  padding: 1.5rem 1.5rem 2rem;
  border-top: 1px solid var(--border);
  color: var(--text-soft);
  font-size: 0.85rem;
  view-transition-name: footer;
}
.footer-line {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  align-items: center;
  margin: 0;
}
.footer-soft {
  color: var(--text-faint);
}
</style>
