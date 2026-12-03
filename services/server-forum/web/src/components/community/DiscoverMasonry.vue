<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
const grid = ref<HTMLElement>()
let observer: ResizeObserver | undefined, mutation: MutationObserver | undefined, frame = 0
function schedule() {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    const el = grid.value
    if (!el) return
    const width = el.clientWidth
    const columns = width >= 1050 ? 4 : width >= 700 ? 3 : 2
    const gap = window.innerWidth < 860 ? 8 : 16
    const cardWidth = (width - gap * (columns - 1)) / columns
    const heights = Array<number>(columns).fill(0)
    for (const child of Array.from(el.children) as HTMLElement[]) {
      child.style.width = `${cardWidth}px`
      const column = heights.indexOf(Math.min(...heights))
      child.style.left = `${column * (cardWidth + gap)}px`
      child.style.top = `${heights[column]}px`
      heights[column] += child.offsetHeight + gap
    }
    el.style.height = `${Math.max(0, ...heights) - (el.children.length ? gap : 0)}px`
  })
}
function observe() { if (!grid.value) return; for (const child of grid.value.children) observer?.observe(child); schedule() }
onMounted(() => {
  if (!grid.value) return
  observer = new ResizeObserver(schedule); observer.observe(grid.value)
  mutation = new MutationObserver(observe); mutation.observe(grid.value, { childList: true }); observe()
})
onBeforeUnmount(() => { observer?.disconnect(); mutation?.disconnect(); cancelAnimationFrame(frame) })
</script>
<template><div ref="grid" class="discover-masonry"><slot /></div></template>
<style scoped>
.discover-masonry { position:relative; min-width:0 }
.discover-masonry :slotted(*) { position:absolute; top:0; left:0 }
</style>
