<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { contactChannels, contactQrUrl, getContact, type ContactChannel } from '@/api/contact'
import AppIcon from '@/components/AppIcon.vue'
import RequestState from '@/components/community/RequestState.vue'
import { useCommunityResource } from '@/components/community/resource'
import { useHead } from '@/lib/head'
import { useToast } from '@/stores/toast'

const { data: contact, loading, error, load } = useCommunityResource(getContact)
const toast = useToast()
const failedImages = ref(new Set<ContactChannel>())
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', timeZone: 'UTC' })
const channelIcons = { 'wechat-official': 'message', 'qq-group': 'me', 'wechat-group': 'users' } as const

function reload() {
  failedImages.value.clear()
  void load()
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.show('已复制')
  } catch {
    toast.show('复制失败，请选中文字后复制', 'error')
  }
}

useHead(() => ({ title: '联系我们' }))
onMounted(reload)
</script>

<template>
  <section class="contact-page" aria-labelledby="contact-heading">
    <header class="contact-heading">
      <h1 id="contact-heading">联系我们</h1>
      <p class="desktop-lead">关注官方公众号获取版本更新，或加入社区交流群与创作者讨论反馈。</p>
      <p class="mobile-tip"><AppIcon name="info" :size="16" />可长按二维码保存到相册，再用微信或 QQ 的扫一扫识别。</p>
    </header>
    <RequestState :loading="loading" :error="error" @retry="reload" />
    <div v-if="contact" class="contact-grid">
      <section v-for="channel in contactChannels" :key="channel.key" class="panel contact-card" :aria-labelledby="channel.key">
        <header class="channel-heading">
          <span class="channel-icon"><AppIcon :name="channelIcons[channel.key]" :size="18" /></span>
          <div class="channel-meta">
            <h2 :id="channel.key">{{ channel.title }}</h2>
            <p v-if="contact[channel.name]" class="channel-name">{{ contact[channel.name] }}</p>
            <p v-if="channel.key === 'qq-group' && contact.qqGroupNumber" class="group-number">群号 <b>{{ contact.qqGroupNumber }}</b></p>
          </div>
        </header>

        <figure v-if="contact[channel.qr] && !failedImages.has(channel.key)" class="channel-qr">
          <div class="qr-frame">
            <img :src="contactQrUrl(channel.key)" :alt="`${channel.title}二维码`" width="168" height="168" @error="failedImages.add(channel.key)">
          </div>
          <figcaption>
            {{ channel.hint }}
            <time v-if="channel.key === 'wechat-group' && contact.wechatGroupExpiresOn" :datetime="contact.wechatGroupExpiresOn">{{ dateFormat.format(new Date(contact.wechatGroupExpiresOn)) }}前有效</time>
          </figcaption>
        </figure>
        <div v-else class="channel-status">
          <template v-if="contact[channel.qr]">
            <span class="status-icon status-warning"><AppIcon name="warning" :size="20" /></span>
            <strong>二维码暂时无法加载</strong>
            <button class="btn" type="button" @click="reload">重新加载</button>
          </template>
          <template v-else-if="channel.key === 'wechat-group' && contact.wechatGroupExpiresOn">
            <span class="status-icon"><AppIcon name="info" :size="20" /></span>
            <strong>群二维码已过期，等待更新</strong>
            <p>有效期截至 <time :datetime="contact.wechatGroupExpiresOn">{{ dateFormat.format(new Date(contact.wechatGroupExpiresOn)) }}</time></p>
          </template>
          <template v-else>
            <span class="status-icon"><AppIcon name="qr" :size="20" /></span>
            <strong>二维码暂未提供</strong>
          </template>
        </div>

        <div class="channel-actions">
          <button v-if="channel.key === 'wechat-official' && contact.wechatOfficialName" type="button" class="btn" @click="copy(contact.wechatOfficialName)"><AppIcon name="copy" :size="14" />复制名称</button>
          <template v-if="channel.key === 'qq-group'">
            <button v-if="contact.qqGroupNumber" type="button" class="btn" @click="copy(contact.qqGroupNumber)"><AppIcon name="copy" :size="14" />复制群号</button>
            <a v-if="contact.qqGroupInviteUrl" class="btn" :href="contact.qqGroupInviteUrl" target="_blank" rel="noopener noreferrer"><AppIcon name="external" :size="14" />打开加群链接</a>
          </template>
          <a v-if="contact[channel.qr] && !failedImages.has(channel.key)" class="btn" :href="contactQrUrl(channel.key)" download :aria-label="`保存${channel.title}二维码`"><AppIcon name="download" :size="14" />保存二维码</a>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.contact-page {
  max-width: 860px;
  margin-inline: auto;
  padding: 32px 0;
}

.contact-heading { margin-bottom: 20px; }
.contact-heading h1 { margin: 0; font-size: 28px; line-height: 1.25; }
.desktop-lead { margin: 6px 0 0; color: var(--ink-2); font-size: 14px; }
.mobile-tip { display: none; }
.contact-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }

.contact-card {
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: clamp(14px, 1.6vw, 20px);
  border-radius: 16px;
  box-shadow: none;
}

.channel-heading { display: flex; align-items: flex-start; gap: 10px; margin-bottom: 14px; min-height: 68px; }
.channel-icon, .status-icon {
  display: grid; place-items: center; flex: none; width: 38px; height: 38px;
  border-radius: 11px; background: var(--surface-2); color: var(--ink);
}
.channel-meta { min-width: 0; }
.channel-heading h2 { margin: 0; font-size: 16px; line-height: 1.4; }
.channel-name { margin: 4px 0 0; font-weight: 600; font-size: 14px; }
.group-number { margin: 3px 0 0; color: var(--ink-2); font-size: 13px; }
.channel-name, .group-number { overflow-wrap: anywhere; }
.group-number b { font-variant-numeric: tabular-nums; }

.channel-qr, .channel-status {
  flex: 1;
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 10px;
  margin: 0;
  padding: 16px 10px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--paper);
  color: var(--ink-2);
  font-size: 13px;
  text-align: center;
}

.channel-qr { grid-template-rows: auto 36px; }
.qr-frame {
  display: grid; place-items: center; width: min(100%, 168px); aspect-ratio: 1;
  padding: 12px; border-radius: 12px; background: #fff;
}
.qr-frame img { display: block; width: 100%; height: auto; aspect-ratio: 1; object-fit: contain; }
.channel-qr time { display: block; }
.channel-status { min-height: 144px; }
.channel-status strong { color: var(--ink); font-size: 14px; }
.channel-status p { margin: 0; }
.status-warning { color: var(--danger); }
.channel-status .btn { min-height: 44px; }
.channel-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.channel-actions:empty { margin: 0; }
.channel-actions .btn {
  gap: 6px; min-height: 40px; padding-inline: 10px; border-color: transparent;
  border-radius: 10px; background: var(--surface-2); color: var(--ink);
}
.channel-actions .btn:hover { border-color: var(--line-strong); }

@media (width < 960px) {
  .contact-page { max-width: 460px; padding: 12px 0 0; }
  .contact-heading { margin-bottom: 12px; }
  .contact-heading :is(h1, .desktop-lead) { display: none; }
  .mobile-tip {
    display: flex; align-items: flex-start; gap: 8px; margin: 0; padding: 10px 12px;
    border: 1px solid var(--line); border-radius: 10px; background: var(--surface);
    color: var(--ink-2); font-size: 13px;
  }
  .mobile-tip :deep(svg) { flex: none; margin-top: 2px; }
  .contact-grid { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .channel-heading { min-height: 0; }
  .channel-actions .btn { min-height: 44px; flex: 1 1 auto; }
}
</style>
