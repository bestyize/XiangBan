import { webLink } from '../components/community/contract.ts'

export function topicExperienceLink(href: string | null, forumOrigin: string) {
  const link = webLink(href)
  if (!link) return
  const url = new URL(link, forumOrigin)
  if (url.search || url.hash) return

  if (url.origin === forumOrigin || url.origin === 'https://chat.xiangban.xyz') {
    const id = Number(/^\/packs\/([1-9]\d*)\/?$/.exec(url.pathname)?.[1])
    if (Number.isSafeInteger(id)) return { kind: 'pack', id } as const
  }
  if (url.origin === 'https://res.xiangban.xyz') {
    const slug = /^\/builtin-games\/([a-z0-9-]+)\/index\.html$/.exec(url.pathname)?.[1]
    if (slug) return { kind: 'builtin', slug } as const
  }
}
