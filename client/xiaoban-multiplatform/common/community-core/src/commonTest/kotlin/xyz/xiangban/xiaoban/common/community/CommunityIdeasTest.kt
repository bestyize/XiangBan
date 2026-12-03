package xyz.xiangban.xiaoban.common.community

import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class CommunityIdeasTest {
    @Test
    fun featuredCatalogIsPublicAndUsesItsDeclaredOrder() = runTest {
        val server = FakeServer()
        server.on("/ideas-catalog.json", body = """
            {"items":[
              {"id":"gallery","kind":"gallery","title":"展厅","description":"预览","cover":"/gallery.webp","author":"A","date":"2026-11-15","href":"/ideas?tab=gallery"},
              {"id":"game","kind":"work","title":"游戏","description":"简介","cover":"/game.webp","images":["/game-detail.webp"],"author":"B","date":"2026-11-16","href":"/ideas/works/game","pack_slug":"test-game","site":"https://example.com"}
            ]}
        """.trimIndent())
        val api = ForumApi(server.client, CommunityConfig()) { error("公开精选目录无需读取令牌") }

        val featured = api.featuredIdeas()

        assertEquals("/ideas-catalog.json", server.requests.single().url.encodedPath)
        assertNull(server.requests.single().headers["Authorization"])
        assertEquals(listOf("gallery", "game"), featured.map { it.id })
        assertEquals("test-game", featured.last().packSlug)
        assertEquals(listOf("/game-detail.webp"), featured.last().images)
        assertTrue(featured.first().images.isEmpty())
        assertEquals("/ideas?tab=gallery", featured.first().href)
    }

    @Test
    fun ideaRuntimeUsesResourceOriginAndContentAddressedArchive() = runTest {
        val sha256 = "c".repeat(64)
        val server = FakeServer()
        server.on("/idea-players/v1/packages/oil-paint.json", body = """
            {"kind":"game","version":"1.1.3","sha256":"$sha256","size":3408,"url":"https://res.xiangban.xyz/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.zip"}
        """.trimIndent())
        val config = CommunityConfig()
        val api = ForumApi(server.client, config) { error("公开作品包无需读取令牌") }

        assertFailsWith<IllegalArgumentException> { api.ideaRuntime("../settings") }
        val download = api.ideaRuntime("oil-paint")

        assertEquals("${config.resourceBase}/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.zip", download.url)
        assertEquals("res.xiangban.xyz", server.requests.single().url.host)
        assertEquals("1.1.3", download.version)
        assertEquals("game", download.kind)
        assertEquals(3408L, download.size)
        assertNull(server.requests.single().headers["Authorization"])
    }

    @Test
    fun discoveryFeedPreservesTheServerOrderAndPagination() = runTest {
        val server = FakeServer()
        server.on("/api/discover/feed", body = """
            {"entries":[
              {"type":"pack","pack":{"id":7,"kind":"game","title":"作品包","created_at":"2026-12-04T08:00:00Z"}},
              {"type":"featured","item":{"id":"gallery","kind":"gallery","title":"展厅","description":"预览","cover":"/gallery.webp","author":"A","date":"2026-12-03","href":"/ideas?tab=gallery"}},
              {"type":"scheme","scheme":{"id":2,"title":"桌面方案","author":{"uid":"author","nickname":"作者"},"created_at":"2026-12-02T08:00:00Z"}},
              {"type":"topic","topic":{"id":3,"title":"帖子","category":{"id":1,"slug":"create-game","name":"游戏"},"author":{"uid":"author","nickname":"作者"}}}
            ],"has_more":true}
        """.trimIndent())
        val api = ForumApi(server.client, CommunityConfig()) { null }
        val feed = api.discoveryFeed(2)

        assertEquals("2", server.requests.single().url.parameters["page"])
        assertEquals(listOf("pack:7", "featured:gallery", "scheme:2", "topic:3"), feed.entries.map { it.key })
        assertEquals("2026-12-04T08:00:00Z", (feed.entries.first() as IdeaFeedEntry.Work).pack.createdAt)
        assertTrue(feed.hasMore)
    }
}
