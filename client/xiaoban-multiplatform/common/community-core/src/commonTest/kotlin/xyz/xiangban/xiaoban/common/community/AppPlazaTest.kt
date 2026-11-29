package xyz.xiangban.xiaoban.common.community

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlin.test.*

class AppPlazaTest {
    @Test fun `desktop shortcuts keep public and workspace identities distinct`() {
        val local = MobileGame("my-game", "本机版", "")
        val live = Pack(42, "game", slug = local.id, title = "社区版", versions = listOf(PackVersion(1,
            manifest = Json.parseToJsonElement("""{"runtimeProtocol":2}""").jsonObject)))
        val publicShortcut = AppShortcut("community", "42", live.title, slug = local.id)
        val localShortcut = AppShortcut("local", local.id, local.name)
        assertEquals(publicShortcut, live.desktopShortcut(local))
        assertEquals(publicShortcut, live.copy(versions = emptyList()).desktopShortcut(null))
        for (status in listOf("removed", "pending", "rejected")) {
            val privateWork = live.copy(status = status)
            assertEquals(localShortcut, privateWork.desktopShortcut(local))
            assertNull(privateWork.desktopShortcut(null))
            assertNull(privateWork.desktopShortcut(local.copy(id = "other-game")))
            assertNull(privateWork.desktopShortcut(local.copy(kind = "app")))
        }
        val legacy = live.copy(versions = listOf(PackVersion(1)))
        assertNull(legacy.desktopShortcut(null))
        assertEquals(localShortcut, legacy.desktopShortcut(local))
        assertNull(live.copy(kind = "wallpaper").desktopShortcut(local))
    }

    @Test fun `favorites survive restart and isolate local and public identities`() {
        val local = AppShortcut("local", "my-game", "我的作品")
        val public = AppShortcut("community", "42", "万磁搜", slug = "wancisou")
        val items = AppFavorites.toggle(AppFavorites.toggle(emptyList(), local), public)
        assertEquals(listOf(public, local), AppFavorites.decode(AppFavorites.encode(items)))
        assertEquals(listOf(local), AppFavorites.toggle(items, public.copy(title = "新名字")))
        assertEquals(emptyList(), AppFavorites.decode("broken"))
        assertEquals(emptyList(), AppFavorites.decode("""[{"source":"local","id":"../bad","title":"bad"}]"""))
        assertFails { AppFavorites.toggle(items, AppShortcut("community", "-1", "bad")) }
    }

    @Test fun `recent shortcuts retain host order and omit deleted local games`() {
        val local = AppShortcut("local", "my-game", "我的游戏")
        val official = AppShortcut("builtin", "ink-blade", "水墨剑客")
        assertEquals(listOf(official, local, AppShortcut("community", "12", "社区游戏")), recentAppShortcuts(
            listOf("deleted", "ink-blade", "my-game", "ink-blade"), listOf(local, official),
            listOf(RecentCommunityGame(12, 2, "社区游戏"), RecentCommunityGame(12, 1, "旧名字")),
        ))
        assertEquals(12, recentAppShortcuts(emptyList(), emptyList(), (1L..20).map { RecentCommunityGame(it, 1, "游戏 $it") }).size)
    }

    @Test fun `pack views are distinct from applications and may be missing on older servers`() {
        val old = Json.decodeFromString<Pack>("""{"id":42,"kind":"app","title":"万磁搜","apply_count":18,"reply_count":3}""")
        val counted = Json.decodeFromString<Pack>("""{"id":42,"kind":"app","title":"万磁搜","view_count":12300,"apply_count":18,"reply_count":3}""")
        assertNull(old.viewCount)
        assertEquals(12300L, counted.viewCount)
        assertEquals(18L, counted.applyCount)
        assertEquals(3, counted.replyCount)
    }

    @Test fun `builtin tools are kept apart from games and carry their own mark`() {
        assertTrue(BuiltinMobileGames.isTool("mbti"))
        assertFalse(BuiltinMobileGames.isTool("ink-blade"))
        assertEquals("格", BuiltinMobileGames.glyph("mbti"))
        assertNull(BuiltinMobileGames.glyph("ink-blade"))
        assertEquals("测评", BuiltinMobileGames.genre("mbti"))
        assertTrue("mbti" in BuiltinMobileGames.ids)
        assertTrue(AppShortcut("builtin", "mbti", "MBTI 性格测评").valid)
    }

    @Test fun `orientation reads only the currently published version and remix preserves source`() {
        val pack = Pack(1, "game", title = "原作", version = 2, versions = listOf(PackVersion(1,
            manifest = Json.parseToJsonElement("""{"orientation":"landscape"}""").jsonObject)))
        assertNull(appOrientation(pack))
        assertEquals("landscape", appOrientation(pack.copy(version = 1)))
        val prompt = appRemixPrompt("原作", "原简介", "换个主题")
        listOf("原作", "原简介", "换个主题", "方案让我确认").forEach { assertTrue(it in prompt) }
        assertTrue("kind=game" in prompt)
        assertTrue("kind=app" in appRemixPrompt("原作", "原简介", "加个功能", kind = "app"))
    }
}
