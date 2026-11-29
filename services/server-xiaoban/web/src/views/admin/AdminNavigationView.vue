<script setup lang="ts">
import { RouterLink } from 'vue-router'
import Icon, { type IconName } from '@/components/Icon.vue'

interface AdminDestination {
  name: string
  description: string
  url: string
  icon: IconName
  external?: boolean
}

const destinations: AdminDestination[] = [
  { name: '小伴发布', description: '客户端版本、安装包与公告', url: '/admin/apps', icon: 'package' },
  { name: '小伴壁纸', description: '壁纸采集、审核与上架', url: 'https://wallpaper.xiangban.xyz/admin/login', icon: 'image', external: true },
  { name: '统一账号中心', description: '用户、接入应用与验证码', url: 'https://account.xiangban.xyz/admin/', icon: 'shield', external: true },
  { name: '超级小伴社区', description: '内容审核、帖子与发现页', url: 'https://chat.xiangban.xyz/admin', icon: 'book', external: true },
  { name: '小伴 AI 网关', description: '模型档位、额度与兑换码', url: 'https://ai.xiangban.xyz/admin/', icon: 'sparkles', external: true },
  { name: '小伴市场', description: '专家、技能与连接器上架', url: 'https://market.xiangban.xyz/admin', icon: 'grid', external: true },
]
</script>

<template>
  <div class="xb-page is-narrow">
    <header class="directory-heading">
      <h1 id="admin-navigation-title" class="xb-page-title">后台导航</h1>
      <p>各后台使用各自的管理员账号。其他站点将在新标签页打开。</p>
    </header>

    <nav aria-labelledby="admin-navigation-title">
      <ul class="directory">
        <li v-for="destination in destinations" :key="destination.url" :class="{ 'directory-local': !destination.external }">
          <component
            :is="destination.external ? 'a' : RouterLink"
            v-bind="destination.external
              ? { href: destination.url, target: '_blank', rel: 'noopener noreferrer' }
              : { to: destination.url }"
            class="directory-link"
          >
            <span class="directory-icon">
              <Icon :name="destination.icon" :size="20" aria-hidden="true" />
            </span>
            <span class="directory-copy">
              <strong>{{ destination.name }}</strong>
              <span>{{ destination.description }}</span>
            </span>
            <Icon :name="destination.external ? 'external' : 'chevron-right'" :size="16" aria-hidden="true" />
          </component>
        </li>
      </ul>
    </nav>
  </div>
</template>

<style scoped>
.directory-heading p {
  margin: 7px 0 0;
  color: var(--ui-text-secondary);
}

.directory {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.directory-local {
  grid-column: 1 / -1;
  margin-bottom: 10px;
}

.directory-link {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  min-height: 74px;
  padding: 10px 14px;
  border-radius: 14px;
  color: var(--ui-text-secondary);
  text-decoration: none;
}

.directory-link:hover {
  background: var(--ui-surface-hover);
}

.directory-local .directory-link {
  background: var(--ui-soft);
  color: var(--ui-ink);
}

.directory-local .directory-link:hover {
  background: var(--ui-tint);
}

.directory-icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 11px;
  background: var(--ui-control);
}

.directory-local .directory-icon {
  background: var(--ui-surface);
}

.directory-copy {
  display: grid;
  gap: 2px;
  color: var(--ui-text-secondary);
}

.directory-copy strong {
  color: var(--ui-text-primary);
  font-size: 14px;
  font-weight: 650;
}

@media (max-width: 640px) {
  .directory { grid-template-columns: minmax(0, 1fr); }
}
</style>
