<script setup lang="ts">
import CommunityPostFeed from '@/components/community/CommunityPostFeed.vue'
import CommunitySectionHead from '@/components/community/CommunitySectionHead.vue'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useHead } from '@/lib/head'
import { galleryTab } from '@/lib/microGallery'
import '@/components/community/community.css'

const route = useRoute()
const gallery = computed(() => route.query.tab === galleryTab.key)
useHead(() => ({ title: gallery.value ? galleryTab.label : '发现' }))
</script>

<template>
  <div class="community-page home-page">
    <CommunitySectionHead section="home" />
    <CommunityPostFeed />
  </div>
</template>
