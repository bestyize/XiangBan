package xyz.xiangban.xiaoban.common.community

import io.ktor.http.content.TextContent
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class CommunityFeedAlignmentTest {
    @Test fun `discussion filters keep the same category and tag when paging`() = runTest {
        val server = FakeServer()
        server.on("/api/topics", body = """{"items":[],"page":1,"page_size":1,"total":2}""")
        server.on({ it.url.encodedPath == "/api/topics" && it.url.parameters["page"] == "2" },
            body = """{"items":[],"page":2,"page_size":1,"total":2}""")
        val api = ForumApi(server.client, CommunityConfig()) { "session-token" }
        val controller = DiscussController(api, this, category = ForumDiscussionFeed, tag = "桌面小鱼缸", home = false, activeOnly = true)

        controller.select("featured")
        assertNull(controller.state.first { !it.loading }.error)
        assertEquals("true", server.requests.last().url.parameters["featured"])
        assertEquals("latest", server.requests.last().url.parameters["sort"])

        controller.select("following")
        assertNull(controller.state.first { !it.loading }.error)
        controller.loadMore()
        assertEquals(2, controller.state.first { !it.loading }.loadedPage)
        val request = server.requests.last()
        assertEquals("/api/topics", request.url.encodedPath)
        assertEquals("latest", request.url.parameters["sort"])
        assertEquals("2", request.url.parameters["page"])
        assertEquals("true", request.url.parameters["following"])
        assertEquals("Bearer session-token", request.headers["Authorization"])
        assertEquals("discuss,design,learn,casual-chat,casual-help,site", request.url.parameters["category"])
        assertEquals("桌面小鱼缸", request.url.parameters["tag"])
        assertEquals("true", request.url.parameters["active_only"])
        assertNull(request.url.parameters["home"])
        assertNull(request.url.parameters["featured"])
    }

    @Test fun `posting directly to discussion omits category id`() = runTest {
        val server = FakeServer()
        server.on("/api/topics", body = """{"id":42}""")
        val api = ForumApi(server.client, CommunityConfig()) { "session-token" }
        assertEquals(42L, api.createTopic(section = DiscussRootSlug, title = "一个讨论话题", body = "这是一段足够长的正文内容"))
        val payload = (server.requests.last().body as TextContent).text
        assertTrue(payload.contains(""""section":"discuss""""))
        assertFalse(payload.contains("category_id"))
    }

    @Test fun `category metadata preserves posting restrictions`() {
        val modern = CommunityJson.decodeFromString<Category>(
            """{"id":7,"slug":"resource-help","name":"许愿池","section":"resources","status":"archived","posting_enabled":false}""",
        )
        assertEquals("resources", modern.section)
        assertEquals("archived", modern.status)
        assertFalse(modern.postingEnabled)

        val legacy = CommunityJson.decodeFromString<Category>("""{"id":7,"slug":"resource-help","name":"许愿池"}""")
        assertNull(legacy.section)
        assertEquals("active", legacy.status)
        assertTrue(legacy.postingEnabled)
    }

    @Test fun `discussion order uses the official boards and keeps the root out of subtabs`() {
        assertEquals(
            listOf("design" to "设计", "learn" to "教程", "casual-chat" to "闲聊", "casual-help" to "互助", "site" to "站务"),
            ForumDiscussionTabs,
        )
        val discuss = Category(1, slug = DiscussRootSlug, name = "广场", section = "discuss")
        val design = Category(2, parentId = 1, slug = "design", name = "设计", section = "discuss", minPostLevel = 1)
        val wish = Category(3, slug = WishBoardSlug, name = "许愿池", section = "resources", postingEnabled = false)
        val site = Category(4, slug = "site", name = "站务", section = "site", adminOnly = true)
        val catalog = ForumCategories(listOf(discuss, design, wish, site))

        assertTrue(catalog.canPost(discuss, 0))
        assertFalse(catalog.canPost(design, 0))
        assertTrue(catalog.canPost(design, 1))
        assertFalse(catalog.canPost(wish, 3))
        assertFalse(catalog.canPost(site, 2))
        assertTrue(catalog.canPost(site, 3))
    }

    @Test fun `discovery keeps active work boards and filters old defaults`() {
        val game = Category(1, slug = "create-game", name = "游戏", section = "ideas")
        val ideasDefault = Category(2, slug = "ideas-uncategorized", name = "默认", section = "ideas")
        val legacyDefault = Category(3, slug = "other-default", name = "默认", section = "ideas", kind = "uncategorized")
        val archived = Category(4, slug = "create-wallpaper", name = "壁纸", section = "ideas", status = "archived")
        val catalog = ForumCategories(listOf(game, ideasDefault, legacyDefault, archived))

        assertEquals(listOf(game), catalog.boardsIn(ForumSection.Ideas))
        assertNull(catalog.find(ideasDefault.slug))
        assertNull(catalog.find(legacyDefault.slug))
        assertFalse(catalog.canPost(archived, 3))
    }
}
