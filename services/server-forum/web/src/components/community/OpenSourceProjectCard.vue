<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { OpenSourceProjectSummary } from '@/lib/openSource'
import { projectPath } from '@/lib/openSourcePaths'
import AppIcon from '@/components/AppIcon.vue'
import OpenSourceCover from './OpenSourceCover.vue'
import { curatedProjectAbout } from '@/lib/githubProjectAbout'
import ProjectIcon from './ProjectIcon.vue'
import cardMedia from '@/lib/openSourceCardMedia.json'
const props = defineProps<{ project: OpenSourceProjectSummary; coverPreview?: boolean; listRow?: boolean }>()
// Published screenshot covers also include repository home pages. Only show
// the product screenshots and photos reviewed in public/open-source-media.
const media: Partial<Record<string, string>> = cardMedia
const brokenCover = ref(false)
const project = computed(() => {
  const source = props.project
  const summary = curatedProjectAbout(source.full_name, source.summary)
  return { ...source, summary }
})
const stars = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const cover = computed(() => media[project.value.full_name.toLowerCase()])
const hasCover = computed(() => props.coverPreview || (!!cover.value && !brokenCover.value))
watch(() => [props.project.full_name, props.project.icon_url, cover.value], () => {
  brokenCover.value = false
})
</script>
<template>
  <article class="os-project-card os-project-card--curated" :class="{ 'os-project-card--media': hasCover, 'os-project-card--row': listRow }">
    <RouterLink v-if="hasCover" :to="projectPath(project.full_name)" class="os-card-cover" tabindex="-1" aria-hidden="true">
      <OpenSourceCover v-if="coverPreview" :project="project" preview />
      <img v-else :src="cover" alt="" loading="lazy" @error="brokenCover = true">
    </RouterLink>
    <div class="os-card-copy">
      <div class="os-card-identity">
        <ProjectIcon :name="project.name" :src="project.icon_url" :fit="project.icon_fit" />
        <div class="os-card-name">
          <h3><RouterLink :to="projectPath(project.full_name)">{{ project.name }}</RouterLink></h3>
          <span class="os-card-repository" :title="project.full_name">{{ project.full_name }}</span>
        </div>
      </div>
      <p v-if="project.summary" class="os-card-summary">{{ project.summary }}</p>
      <div class="os-card-foot">
        <div class="os-tags"><span v-for="tag in project.tags.slice(0, 2)" :key="tag">{{ tag }}</span></div>
        <span v-if="listRow && project.stars != null" class="os-card-stars" :aria-label="`${project.stars} GitHub 星标`">
          <AppIcon name="star" :size="12" />{{ stars.format(project.stars).toLowerCase() }}
        </span>
      </div>
    </div>
  </article>
</template>
<style scoped>
.os-project-card--curated {
  align-self: start;
  border-radius: 12px;
  transition: border-color .15s;
}
.os-project-card--curated:hover,
.os-project-card--curated:focus-within {
  border-color: color-mix(in srgb, var(--brand) 45%, var(--line));
}
.os-card-cover img { object-fit: contain; }
.os-card-identity { display: flex; align-items: center; gap: 10px; min-width: 0; }
.os-card-name { min-width: 0; flex: 1; }
.os-card-name h3 { margin: 0; font-size: 14px; line-height: 22px; font-weight: 400; }
.os-card-name h3 a {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.os-card-repository {
  display: block;
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink-3);
  font: 11px/1.4 ui-monospace, monospace;
}
.os-card-summary {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  min-height: 3.2em;
  margin: 12px 0 0;
  color: var(--ink-2);
  font-size: 13px;
  line-height: 1.6;
}
.os-tags { margin-top: 14px; gap: 6px; }
.os-tags > span { padding: 3px 8px; }
article.os-project-card--row {
  display: flex;
  flex-direction: row-reverse;
  align-items: stretch;
  gap: 16px;
  padding: 14px 16px;
  border: 1px solid var(--line);
}
.os-project-card--row .os-card-copy { gap: 7px; padding: 0; }
.os-project-card--row .os-card-identity :deep(.project-icon) { width: 34px; height: 34px; flex-basis: 34px; border-radius: 9px; }
.os-project-card--row .os-card-name { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; }
.os-project-card--row .os-card-name h3 { font-size: 15px; font-weight: 650; line-height: 1.3; }
.os-project-card--row .os-card-name h3 a { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.os-project-card--row .os-card-repository { margin: 0; }
.os-project-card--row .os-card-summary { min-height: 0; margin: 0; }
.os-project-card--row .os-card-cover { flex: 0 0 168px; align-self: center; width: 168px; border: 1px solid var(--line); border-radius: 12px; aspect-ratio: 3/2; }
.os-project-card--row .os-card-cover img { object-fit: cover; }
.os-project-card--row .os-card-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: auto; }
.os-project-card--row .os-tags { min-width: 0; margin-top: 0; }
.os-project-card--row .os-tags > span { padding: 2px 8px; font-size: 11px; }
.os-card-stars { display: inline-flex; align-items: center; gap: 3px; margin-inline-start: auto; color: var(--ink-3); font-size: 11px; white-space: nowrap; }
.os-card-stars svg { fill: currentColor; stroke-width: 0; }
@media (width < 860px) {
  article.os-project-card--row { gap: 10px; padding: 11px 12px; border-radius: 12px; }
  .os-project-card--row .os-card-copy { gap: 6px; }
  .os-project-card--row .os-card-identity { gap: 8px; }
  .os-project-card--row .os-card-identity :deep(.project-icon) { width: 28px; height: 28px; flex-basis: 28px; border-radius: 8px; }
  .os-project-card--row .os-card-name { flex-direction: column; align-items: stretch; gap: 1px; }
  .os-project-card--row .os-card-name h3 { font-size: 14px; }
  .os-project-card--row .os-card-repository { font-size: 10.5px; }
  .os-project-card--row .os-card-summary { font-size: 12px; line-height: 1.45; }
  .os-project-card--row .os-card-cover { flex-basis: 28.5%; width: 28.5%; border-radius: 8px; }
  .os-project-card--row .os-tags { gap: 4px; }
  .os-project-card--row .os-tags > span { padding: 0 6px; font-size: 10px; }
}
@media (prefers-reduced-motion: reduce) {
  .os-project-card--curated { transition: none; }
}
</style>
